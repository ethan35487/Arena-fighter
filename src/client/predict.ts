// Client-side prediction. The server is the authority; we keep its latest snapshot
// and re-simulate our own unacknowledged inputs on top of it every time one arrives.
// Other players are assumed to keep holding the buttons they held in the snapshot.
import { cloneState, step, GameState } from '../shared/sim';

export class Predictor {
  server: GameState | null = null;
  state: GameState | null = null;
  private ack = 0;
  private seq = 0;
  private pending: { s: number; b: number }[] = [];
  private dirty = false;
  /** Set by tick() when a snapshot moved fighters: new - old position at the same tick (for render smoothing). */
  corrections: Map<number, { dx: number; dy: number }> | null = null;

  constructor(public myId: number) {}

  reset(state: GameState) {
    this.server = state;
    this.state = cloneState(state);
    this.pending = [];
    this.ack = this.seq;
    this.dirty = false;
  }

  onSnapshot(state: GameState, ack: number) {
    this.server = state;
    this.ack = ack;
    this.pending = this.pending.filter((i) => i.s > ack);
    this.dirty = true;
  }

  get playing() {
    return !!this.server?.players.some((p) => p.id === this.myId && !p.eliminated);
  }

  /** Called once per local 60 Hz tick with the current keyboard mask. Returns the input to send. */
  tick(b: number): { s: number; b: number } | null {
    if (!this.server) return null;
    if (!this.server.players.some((p) => p.id === this.myId)) {
      // Spectating: just show the server state.
      this.state = this.server;
      return null;
    }
    const input = { s: ++this.seq, b };
    this.pending.push(input);
    if (this.pending.length > 120) this.pending.shift();
    this.corrections = null;
    if (this.dirty || !this.state) {
      const old = this.state;
      this.state = cloneState(this.server);
      // replay up to the tick `old` was at, measure the correction, then take this tick's step
      for (let k = 0; k < this.pending.length - 1; k++) this.advance(this.pending[k].b);
      if (old) {
        this.corrections = new Map();
        for (const p of this.state.players) {
          const o = old.players.find((q) => q.id === p.id);
          if (o) this.corrections.set(p.id, { dx: p.x - o.x, dy: p.y - o.y });
        }
      }
      this.advance(b);
      this.dirty = false;
    } else {
      this.advance(b);
    }
    return input;
  }

  private advance(b: number) {
    const s = this.state!;
    if (s.phase === 'ended') return;
    const inputs: Record<number, number> = {};
    for (const p of s.players) inputs[p.id] = p.id === this.myId ? b : p.btn;
    step(s, inputs);
  }
}
