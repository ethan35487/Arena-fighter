// Virtual-time network model: one Room, several clients with Predictors, latency + jitter + server stalls.
import { Room, Member } from '../server/room';
import { Predictor } from '../src/client/predict';
import { applyPatch } from '../src/shared/delta';
import { B } from '../src/shared/input';
import type { GameState } from '../src/shared/sim';
import { emptyLoadout } from '../src/shared/progression';

export interface NetOpts { oneWay: number; jitter: number; stallEvery?: number; stallMs?: number; seconds: number; players: number; seed?: number }

export function runNet(o: NetOpts) {
  let seed = o.seed ?? 1;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const delay = () => o.oneWay + (o.jitter ? -Math.log(1 - rnd()) * o.jitter : 0);
  let now = 0;
  const q: { at: number; fn: () => void }[] = [];
  const at = (t: number, fn: () => void) => q.push({ at: t, fn });
  const room = new Room('TEST');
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
        while (serverAcc >= STEP) { serverAcc -= STEP; room.tick(); }
      }
    }
    // clients: 60 Hz ticks with a random button walk
    for (const c of clients) {
      if (now < c.ticks * STEP) continue;
      c.ticks++;
      if (c.ticks >= c.next) { const opts = [0, B.LEFT, B.RIGHT, B.RIGHT | B.JUMP, B.LEFT | B.JUMP]; c.btn = opts[Math.floor(rnd() * opts.length)]; c.next = c.ticks + 10 + Math.floor(rnd() * 30); }
      const inp = c.pred.tick(c.btn);
      const cr = c.pred.corrections?.get(c.id);
      if (cr) { const d = Math.hypot(cr.dx, cr.dy); if (d > 0.5 && d < 120) { c.corr++; c.corrPx += d; c.worst = Math.max(c.worst, d); } }
      if (inp) { const a = Math.max(c.upLast, now + delay()); c.upLast = a; const s = inp.s, b = inp.b; at(a, () => room.input(c.id, s, b)); }
    }
  }
  const secs = o.seconds;
  const ms = room.members;
  return { worst: Math.max(...clients.map((c) => c.worst)), dropped: ms.reduce((a, m) => a + (m.dropped ?? 0), 0), starved: ms.reduce((a, m) => a + (m.starved ?? 0), 0), corrPerSec: clients.reduce((a, c) => a + c.corr, 0) / clients.length / secs, avgPx: clients.reduce((a, c) => a + c.corrPx, 0) / Math.max(1, clients.reduce((a, c) => a + c.corr, 0)) };
}
