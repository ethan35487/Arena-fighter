// Virtual-time network model: one Room, several clients with Predictors, latency + jitter + server stalls.
// With `remote`, client 1 also draws everyone else 60 times a second two ways, the old extrapolated view and the
// interpolated one (src/client/interp.ts), and scores both against the path the server really took.
import { Room, Member } from '../server/room';
import { Predictor } from '../src/client/predict';
import { RenderSmoother, SNAP_DIST } from '../src/client/smooth';
import { RemoteInterp } from '../src/client/interp';
import { applyPatch } from '../src/shared/delta';
import { B } from '../src/shared/input';
import type { GameState } from '../src/shared/sim';
import { emptyLoadout } from '../src/shared/progression';

export interface NetOpts { oneWay: number; jitter: number; stallEvery?: number; stallMs?: number; seconds: number; players: number; seed?: number; remote?: boolean; attacks?: boolean }

/** How one way of drawing remote fighters scored. */
export interface RemoteScore {
  /** Visible pops per second per remote fighter: a drawn step more than POP_PX off the server's step. */
  popsPerSec: number;
  /** Biggest pop (px). */
  worstPop: number;
  /** Average distance (px) from where the server really had them at the frame being drawn. */
  avgErr: number;
  /** How far ahead (+) or behind (-) of the server's current frame they are drawn (ms). */
  leadMs: number;
  /** Average delay (ms) from the server starting a remote attack to it first showing on screen. */
  attackSeenMs: number;
  /** Average windup frames already gone when that attack first shows (frames the player never sees). */
  windupSkipped: number;
}
/** A drawn step this far (px) from the real one reads as a pop. */
export const POP_PX = 4;

export function runNet(o: NetOpts) {
  let seed = o.seed ?? 1;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const delay = () => o.oneWay + (o.jitter ? -Math.log(1 - rnd()) * o.jitter : 0);
  let now = 0;
  const q: { at: number; fn: () => void }[] = [];
  const at = (t: number, fn: () => void) => q.push({ at: t, fn });
  const room = new Room('TEST');
  type Sample = { wall: number; srv: number; repr: number; pos: Map<number, { x: number; y: number; atk: boolean; mf: number }> };
  const truth = new Map<number, Map<number, { x: number; y: number; atk: boolean }>>();
  const srvWall = new Map<number, number>();
  const smoother = new RenderSmoother();
  const interp = new RemoteInterp();
  const views: Record<'old' | 'interp', Sample[]> = { old: [], interp: [] };
  let nextRender = 5, lastRender = 0;
  const clients = Array.from({ length: o.players }, (_, i) => {
    const c: any = { id: i + 1, pred: new Predictor(i + 1), base: null as GameState | null, upLast: 0, downLast: 0, corr: 0, corrPx: 0, worst: 0, btn: 0, next: 0, ticks: 0 };
    const ws: any = { readyState: 1, send: (s: string) => { const a = Math.max(c.downLast, now + delay()); c.downLast = a; at(a, () => onMsg(c, JSON.parse(s))); } };
    room.add({ id: c.id, name: 'P' + c.id, arch: 'duelist', tapJump: true, bot: false, loadout: emptyLoadout(), ws, queue: [], lastBtn: 0, ack: 0, brain: { last: 0, cooldown: 0 } } as Member);
    return c;
  });
  function onMsg(c: any, m: any) {
    if (m.t === 'start') { c.base = m.state; c.pred.reset(m.state); }
    if (m.t !== 'snap') return;
    if (m.state) c.base = m.state; else if (c.base && c.base.frame === m.base) c.base = applyPatch(c.base, m.d); else return;
    c.pred.onSnapshot(structuredClone(c.base), m.ack);
    if (c.id === 1 && o.remote) interp.push(c.base, now);
  }
  function render(c: any) {
    const s = c.pred.state as GameState | null;
    if (!s) return;
    const alpha = Math.min(1, (now - (c.ticks - 1) * STEP) / STEP);
    const old = smoother.view(s, alpha);
    smoother.decay((now - lastRender) / 1000);
    interp.advance(now);
    const neu = interp.apply(smoother.view(s, alpha), 1, (now - lastRender) / 1000);
    lastRender = now;
    const srv = room.state!.frame;
    const grab = (v: GameState) => new Map(v.players.filter((p) => p.id !== 1).map((p) => [p.id, { x: p.x, y: p.y, atk: p.mode === 'attack', mf: p.moveFrame }]));
    views.old.push({ wall: now, srv, repr: s.frame - 1 + alpha, pos: grab(old) });
    if (interp.renderFrame !== null) views.interp.push({ wall: now, srv, repr: interp.renderFrame, pos: grab(neu) });
  }
  // loadouts: fill with the default (Room.start sanitises)
  room.start();
  const STEP = 1000 / 60;
  let serverAcc = 0, serverLast = 0, stallUntil = -1, nextStall = o.stallEvery ?? Infinity;
  const end = o.seconds * 1000;
  for (now = 0; now < end; now += 1) {
    q.sort((a, b) => a.at - b.at);
    while (q.length && q[0].at <= now) q.shift()!.fn();
    // server: 4 ms interval, accumulator, optional stalls (CPU throttling)
    if (now % 4 === 0) {
      if (now >= nextStall) { stallUntil = now + (o.stallMs ?? 0); nextStall += o.stallEvery!; }
      if (now >= stallUntil) {
        serverAcc += now - serverLast; serverLast = now;
        if (serverAcc > 2000) serverAcc = STEP;
        while (serverAcc >= STEP) {
          serverAcc -= STEP; room.tick();
          if (o.remote) {
            truth.set(room.state!.frame, new Map(room.state!.players.map((p) => [p.id, { x: p.x, y: p.y, atk: p.mode === 'attack' }])));
            srvWall.set(room.state!.frame, now);
          }
        }
      }
    }
    // clients: 60 Hz ticks with a random button walk
    for (const c of clients) {
      if (now < c.ticks * STEP) continue;
      c.ticks++;
      if (c.ticks >= c.next) { const opts = [0, B.LEFT, B.RIGHT, B.RIGHT | B.JUMP, B.LEFT | B.JUMP, ...(o.attacks ? [B.LIGHT, B.RIGHT | B.LIGHT, B.HEAVY] : [])]; c.btn = opts[Math.floor(rnd() * opts.length)]; c.next = c.ticks + 10 + Math.floor(rnd() * 30); }
      const inp = c.pred.tick(c.btn);
      const cr = c.pred.corrections?.get(c.id);
      if (cr) { const d = Math.hypot(cr.dx, cr.dy); if (d > 0.5 && d < 120) { c.corr++; c.corrPx += d; c.worst = Math.max(c.worst, d); } }
      if (inp) { const a = Math.max(c.upLast, now + delay()); c.upLast = a; const s = inp.s, b = inp.b; at(a, () => room.input(c.id, s, b)); }
      if (c.id === 1 && o.remote && c.pred.state) smoother.onTick(c.pred.state, c.pred.corrections ?? undefined);
    }
    if (o.remote && now >= nextRender) { nextRender += STEP; render(clients[0]); }
  }
  const secs = o.seconds;
  const ms = room.members;
  const score = (smp: Sample[]): RemoteScore => scoreView(smp, truth, srvWall, o.players - 1, secs);
  const remote = o.remote ? { old: score(views.old), interp: score(views.interp), delay: interp.delay } : null;
  return { remote, worst: Math.max(...clients.map((c) => c.worst)), dropped: ms.reduce((a, m) => a + (m.dropped ?? 0), 0), starved: ms.reduce((a, m) => a + (m.starved ?? 0), 0), corrPerSec: clients.reduce((a, c) => a + c.corr, 0) / clients.length / secs, avgPx: clients.reduce((a, c) => a + c.corrPx, 0) / Math.max(1, clients.reduce((a, c) => a + c.corr, 0)) };
}

type Truth = Map<number, Map<number, { x: number; y: number; atk: boolean }>>;
function scoreView(smp: { wall: number; srv: number; repr: number; pos: Map<number, { x: number; y: number; atk: boolean; mf: number }> }[], truth: Truth, srvWall: Map<number, number>, remotes: number, secs: number): RemoteScore {
  const at = (f: number, id: number) => {
    const a = truth.get(Math.floor(f))?.get(id), b = truth.get(Math.ceil(f))?.get(id);
    if (!a || !b) return null;
    const t = f - Math.floor(f);
    return Math.hypot(b.x - a.x, b.y - a.y) > SNAP_DIST ? a : { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
  };
  let pops = 0, worst = 0, err = 0, n = 0, lead = 0;
  for (let i = 1; i < smp.length; i++) {
    const s0 = smp[i - 1], s1 = smp[i];
    lead += (s1.repr - s1.srv) * (1000 / 60);
    for (const [id, d1] of s1.pos) {
      const d0 = s0.pos.get(id), t0 = at(s0.repr, id), t1 = at(s1.repr, id);
      if (!d0 || !t0 || !t1) continue;
      err += Math.hypot(d1.x - t1.x, d1.y - t1.y); n++;
      if (teleported(truth, id, s0.repr, s1.repr)) continue; // a respawn: snapping is right
      const off = Math.hypot(d1.x - d0.x - (t1.x - t0.x), d1.y - d0.y - (t1.y - t0.y));
      if (off > POP_PX) { pops++; worst = Math.max(worst, off); }
    }
  }
  // remote attack starts on the server, and when each first shows
  let seen = 0, skipped = 0, attacks = 0;
  const frames = [...truth.keys()].sort((a, b) => a - b);
  for (let id = 2; id <= remotes + 1; id++) {
    for (let k = 1; k < frames.length; k++) {
      if (!truth.get(frames[k])!.get(id)?.atk || truth.get(frames[k - 1])!.get(id)?.atk) continue;
      const wall = srvWall.get(frames[k])!;
      // the first time it starts on screen (not the tail of the swing before, still being drawn)
      const j = smp.findIndex((s, m) => m > 0 && s.wall >= wall && s.pos.get(id)?.atk && !smp[m - 1].pos.get(id)?.atk);
      const first = smp[j];
      if (!first || first.wall - wall > 500) continue;
      seen += first.wall - wall; skipped += Math.max(0, first.pos.get(id)!.mf); attacks++;
    }
  }
  return { popsPerSec: pops / remotes / secs, worstPop: worst, avgErr: err / Math.max(1, n), leadMs: lead / Math.max(1, smp.length - 1), attackSeenMs: seen / Math.max(1, attacks), windupSkipped: skipped / Math.max(1, attacks) };
}

/** Did the server move this fighter more than SNAP_DIST in one frame between f0 and f1 (give or take a stall)? */
function teleported(truth: Truth, id: number, f0: number, f1: number) {
  for (let f = Math.floor(f0) - 20; f < Math.ceil(f1) + 20; f++) {
    const a = truth.get(f)?.get(id), b = truth.get(f + 1)?.get(id);
    if (a && b && Math.hypot(b.x - a.x, b.y - a.y) > SNAP_DIST) return true;
  }
  return false;
}
