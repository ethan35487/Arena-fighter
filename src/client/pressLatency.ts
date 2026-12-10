// F3 overlay: press-to-motion delay for your own fighter, measured in the browser. From the key event's timestamp
// to the first rendered frame where your fighter reacts to that key: A/D when it turns or starts moving that way,
// any other key when it enters a new action (a swing, guard, dash, jump squat). Only presses made while you are free
// to act count (a press queued during your own swing waits on purpose), and getting hit cancels the measurement.
// It can't see the display's own lag (compositor and monitor), so the real figure is a frame or so higher.
import type { Action } from '../shared/input';
import type { Mode, Player } from '../shared/sim';

/** Samples kept for the median. */
const SAMPLES = 10;
/** A press with no reaction after this long (ms) did nothing (dash on cooldown, a double jump): not a sample. */
const GIVE_UP_MS = 500;
/** Speed gain toward the pressed side that counts as starting to move (px/frame). */
const MOVE_EPS = 0.05;
/** States you are put in by others: a press can't be what caused them. */
const REACTIONS: ReadonlySet<Mode> = new Set<Mode>(['hitstun', 'shieldstun', 'stunned', 'clash', 'shieldbreak', 'dead', 'out']);

const free = (p: Player) => p.mode === 'idle' || p.mode === 'air';

interface Pending { t: number; dir: number; facing: number; vx: number }

export class PressLatency {
  private last: Player | null = null;
  private pending: Pending | null = null;
  private samples: number[] = [];

  /** A bound key went down at t (ms). */
  press(action: Action, t: number) {
    const p = this.last;
    if (this.pending || !p || !free(p)) return;
    const dir = action === 'RIGHT' ? 1 : action === 'LEFT' ? -1 : 0;
    this.pending = { t, dir, facing: p.facing, vx: p.vx };
  }

  /** Called on every render frame of an online match with your fighter as it is about to be drawn. */
  frame(me: Player | undefined, now: number) {
    const pend = this.pending;
    if (pend && me) {
      if (REACTIONS.has(me.mode) || now - pend.t > GIVE_UP_MS) this.pending = null;
      else if (this.reacted(pend, me)) {
        this.samples.push(now - pend.t);
        if (this.samples.length > SAMPLES) this.samples.shift();
        this.pending = null;
      }
    }
    if (!me) this.pending = null;
    this.last = me ?? null;
  }

  private reacted(pend: Pending, me: Player): boolean {
    if (pend.dir) return me.facing !== pend.facing || (me.vx - pend.vx) * pend.dir > MOVE_EPS || !free(me);
    return !free(me);
  }

  /** Median of the recent samples (ms), or -1 before the first. */
  median(): number {
    if (!this.samples.length) return -1;
    const a = [...this.samples].sort((x, y) => x - y);
    return a[Math.floor(a.length / 2)];
  }

  /** A new match: start over, so Training or an old room never shows up in the reading. */
  reset() {
    this.last = null;
    this.pending = null;
    this.samples = [];
  }
}
