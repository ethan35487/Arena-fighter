// Snapshot interpolation for everyone but you. Your fighter is predicted (predict.ts) and drawn ahead of the server;
// other fighters used to be extrapolated too, so every time they changed input the guess snapped back. Now they are
// drawn a little in the past, between the two server snapshots around a render clock, along the path the server took.
// Visual only: the predictor still simulates everyone for your own fighter, and the sim state is never touched.
// Rules: keep the delay as small as the connection allows (one snapshot interval plus measured jitter); teleports
// snap; if snapshots stop arriving, coast a few frames on velocity, then hold, and ease out the pop when data returns.
import type { GameEvent, GameState, Player } from '../shared/sim';
import { SNAP_DIST, TAU_CORRECT } from './smooth';

const STEP_MS = 1000 / 60;
/** Least delay (frames): one snapshot interval, since the server sends every 2 ticks. */
export const INTERP_MIN = 2;
/** Most delay (frames, ~133 ms): past this, foes lag too far behind to fight. */
export const INTERP_MAX = 8;
/** Snapshot arrivals the clock and jitter estimates look back over (~2 s at 30 Hz). */
export const JITTER_WINDOW = 60;
/** Share of arrivals the buffer must cover; later ones coast on velocity. */
export const JITTER_COVER = 0.9;
/** Frames to coast on velocity when no newer snapshot is in yet; after that, hold. */
export const MAX_COAST = 4;
/** Most the render clock speeds up or slows down to reach its target (share of real time). */
export const CLOCK_SLEW = 0.08;
/** Clock speed change per frame of error, before the CLOCK_SLEW cap. */
const CLOCK_GAIN = 0.05;
/** Render clock this many frames off its target jumps instead of slewing (match start, long stalls). */
export const CLOCK_JUMP = 12;
/** Snapshots kept behind the render clock. */
const KEEP_BEHIND = 2;
/** Counters that tick once a frame (up or down) and drive animation; advanced at 60 Hz between snapshots. */
const COUNTERS = ['moveFrame', 'timer'] as const;

interface Snap { frame: number; players: Player[] }
interface Track { x: number; y: number; coast: boolean; ox: number; oy: number }

/** Player ids an event is about. Events about nobody (sudden death, match end) return []. */
export function eventIds(e: GameEvent): number[] {
  const ids: number[] = [];
  for (const k of ['a', 'v', 'id', 'killer', 'victim'] as const) {
    const id = (e as Record<string, unknown>)[k];
    if (typeof id === 'number') ids.push(id);
  }
  return ids;
}

export class RemoteInterp {
  private snaps: Snap[] = [];
  /** Recent arrival offsets: snapshot frame minus arrival time in frames. */
  private offsets: number[] = [];
  /** Render clock, in (fractional) server frames; null until the first snapshot. */
  private clock: number | null = null;
  private lastNow = 0;
  private tracks = new Map<number, Track>();
  private queued: { frame: number; ev: GameEvent[] }[] = [];
  /** Current target delay behind the newest snapshot line (frames), for the F3 overlay and tests. */
  delay = INTERP_MIN;

  /** A snapshot arrived at `now` (ms). The players are copied: the caller patches its state in place. */
  push(s: GameState, now: number) {
    const last = this.snaps[this.snaps.length - 1];
    if (last && s.frame <= last.frame) {
      if (s.frame < last.frame - CLOCK_JUMP) this.reset(); // a new match restarted the frame count
      else return;
    }
    this.snaps.push({ frame: s.frame, players: structuredClone(s.players) });
    this.offsets.push(s.frame - now / STEP_MS);
    if (this.offsets.length > JITTER_WINDOW) this.offsets.shift();
    const lead = Math.max(...this.offsets);
    const spread = this.offsets.map((o) => lead - o).sort((a, b) => a - b);
    const jitter = spread[Math.min(spread.length - 1, Math.floor(spread.length * JITTER_COVER))];
    this.delay = Math.min(INTERP_MAX, INTERP_MIN + jitter);
  }

  /** Events about other fighters wait here until the render clock reaches the snapshot they came in. */
  queue(ev: GameEvent[], frame: number) {
    if (ev.length) this.queued.push({ frame, ev });
  }

  /** Queued events the render clock has reached (all of them before the clock starts). */
  due(): GameEvent[] {
    const out: GameEvent[] = [];
    // an event happened somewhere in the snapshot's 2-frame window: release it at the window's middle
    while (this.queued.length && (this.clock === null || this.clock >= this.queued[0].frame - 1)) out.push(...this.queued.shift()!.ev);
    return out;
  }

  /** The render clock (server frame being drawn for other fighters), or null before the first snapshot. */
  get renderFrame() {
    return this.clock;
  }

  /** Move the render clock to `now` (ms). Call once per render frame, before apply(). */
  advance(now: number) {
    if (!this.offsets.length) return;
    const target = now / STEP_MS + Math.max(...this.offsets) - this.delay;
    if (this.clock === null || Math.abs(target - this.clock) > CLOCK_JUMP) this.clock = target;
    else {
      const dt = (now - this.lastNow) / STEP_MS;
      this.clock += dt;
      const nudge = Math.max(-CLOCK_SLEW, Math.min(CLOCK_SLEW, (target - this.clock) * CLOCK_GAIN));
      this.clock += dt * nudge;
    }
    this.lastNow = now;
    const keepFrom = this.clock - KEEP_BEHIND;
    while (this.snaps.length > 2 && this.snaps[1].frame <= keepFrom) this.snaps.shift();
  }

  /** `view` with every fighter except `myId` replaced by its interpolated self. dt in seconds (for pop easing). */
  apply(view: GameState, myId: number, dt: number): GameState {
    if (this.clock === null || !this.snaps.length) return view;
    const r = this.clock;
    let i = this.snaps.length - 1;
    while (i > 0 && this.snaps[i].frame > r) i--;
    const a = this.snaps[i];
    const b = this.snaps[i + 1];
    const k = Math.exp(-dt / TAU_CORRECT);
    const players = view.players.map((p) => {
      if (p.id === myId) return p;
      const pa = a.players.find((q) => q.id === p.id);
      if (!pa) return p;
      const pb = b?.players.find((q) => q.id === p.id);
      const out = pb && a.frame <= r ? between(pa, pb, a.frame, b.frame, r) : coast(pa, Math.max(0, r - a.frame));
      // frame stamps are compared with the view's (predicted) frame: keep "frames since" what it is at the clock
      out.shieldPressFrame += view.frame - Math.floor(r);
      return this.ease(out, !pb, k);
    });
    for (const id of this.tracks.keys()) if (!players.some((p) => p.id === id)) this.tracks.delete(id);
    return { ...view, players };
  }

  /** Hide the pop when coasting ends and real data takes over: fade the gap out like a snapshot correction. */
  private ease(p: Player, coasting: boolean, k: number): Player {
    const t = this.tracks.get(p.id);
    if (!t) {
      this.tracks.set(p.id, { x: p.x, y: p.y, coast: coasting, ox: 0, oy: 0 });
      return p;
    }
    t.ox *= k; t.oy *= k;
    if (t.coast && !coasting) {
      const dx = t.x - p.x, dy = t.y - p.y;
      if (Math.hypot(dx, dy) < SNAP_DIST) { t.ox += dx; t.oy += dy; }
    }
    if (Math.hypot(t.ox, t.oy) < 0.05) t.ox = t.oy = 0;
    t.coast = coasting;
    p.x += t.ox; p.y += t.oy;
    t.x = p.x; t.y = p.y;
    return p;
  }

  reset() {
    this.snaps = [];
    this.offsets = [];
    this.clock = null;
    this.tracks.clear();
    this.queued = [];
    this.delay = INTERP_MIN;
  }
}

/** Fighter at fractional frame r between snapshots a (frame fa <= r) and b (frame fb > r). */
function between(a: Player, b: Player, fa: number, fb: number, r: number): Player {
  const t = (r - fa) / (fb - fa);
  // a jump this big between two snapshots is a teleport (respawn): hold the old spot, then snap, never slide
  const jump = Math.hypot(b.x - a.x, b.y - a.y) > SNAP_DIST;
  const out: Player = { ...a, x: jump ? a.x : a.x + (b.x - a.x) * t, y: jump ? a.y : a.y + (b.y - a.y) * t };
  // discrete state (mode, move, facing) stays a's until b's frame; counters that ran normally tick at 60 Hz.
  // Anything else (a new move, hit-stop holding the counter) shows when b's frame is reached.
  if (a.mode === b.mode && a.move === b.move) {
    const n = Math.floor(r) - fa;
    for (const c of COUNTERS) {
      const d = (b[c] - a[c]) / (fb - fa);
      if (d === 1 || d === -1) out[c] = a[c] + d * n;
    }
  }
  return out;
}

/** No newer snapshot yet: carry on at the last known velocity for up to MAX_COAST frames, then hold. */
function coast(p: Player, frames: number): Player {
  const n = p.hitstop > 0 || p.mode === 'dead' || p.mode === 'out' ? 0 : Math.min(MAX_COAST, frames);
  return { ...p, x: p.x + p.vx * n, y: p.y + p.vy * n };
}
