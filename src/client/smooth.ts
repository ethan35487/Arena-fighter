// Render smoothing. The sim runs at a fixed 60 Hz and snapshots re-base prediction 30 times a second, so raw
// positions move in tick-sized steps and jump whenever a snapshot corrects someone. The camera framed those raw
// positions, so every correction shook the whole view. Two fixes, both visual only (the sim is untouched):
// 1. Interpolate each fighter between the last two ticks by how far we are into the next one (fix-your-timestep).
// 2. When a snapshot moves a fighter, absorb the jump into an offset that fades out over ~0.1 s.
//    Big jumps (respawn, KO) snap: easing those would draw a fighter sliding across the stage.
import type { GameState } from '../shared/sim';

/** Corrections larger than this (px) are real teleports: snap instead of easing. */
export const SNAP_DIST = 120;
/** Correction offset time constant (s). */
export const TAU_CORRECT = 0.05;

interface Track { px: number; py: number; cx: number; cy: number; ox: number; oy: number }

export class RenderSmoother {
  private tracks = new Map<number, Track>();

  /** Call after every sim tick. `corr` = per-player snapshot correction (new - old at the same tick), if any. */
  onTick(s: GameState, corr?: Map<number, { dx: number; dy: number }>) {
    const seen = new Set<number>();
    for (const p of s.players) {
      seen.add(p.id);
      const t = this.tracks.get(p.id);
      if (!t) {
        this.tracks.set(p.id, { px: p.x, py: p.y, cx: p.x, cy: p.y, ox: 0, oy: 0 });
        continue;
      }
      const c = corr?.get(p.id);
      let px = t.cx, py = t.cy;
      if (c && (c.dx || c.dy)) {
        if (Math.hypot(c.dx, c.dy) > SNAP_DIST) {
          t.ox = t.oy = 0;
          px = p.x; py = p.y;
        } else {
          // shift the old sample onto the corrected path and hide the jump behind the fading offset
          px += c.dx; py += c.dy;
          t.ox -= c.dx; t.oy -= c.dy;
        }
      }
      // any other single-tick jump this big is a respawn or teleport: don't interpolate across it
      if (Math.hypot(p.x - px, p.y - py) > SNAP_DIST) { px = p.x; py = p.y; t.ox = t.oy = 0; }
      t.px = px; t.py = py; t.cx = p.x; t.cy = p.y;
    }
    for (const id of this.tracks.keys()) if (!seen.has(id)) this.tracks.delete(id);
  }

  /** Fade correction offsets. dt in seconds, once per render frame. */
  decay(dt: number) {
    const k = Math.exp(-dt / TAU_CORRECT);
    for (const t of this.tracks.values()) {
      t.ox *= k; t.oy *= k;
      if (Math.abs(t.ox) < 0.05) t.ox = 0;
      if (Math.abs(t.oy) < 0.05) t.oy = 0;
    }
  }

  /** Where to draw player `id` this frame. alpha = fraction of the way into the next tick (0..1). */
  pos(id: number, x: number, y: number, alpha: number) {
    const t = this.tracks.get(id);
    if (!t || t.cx !== x || t.cy !== y) return { x, y }; // state changed under us: draw it as is
    const a = Math.max(0, Math.min(1, alpha));
    return { x: t.px + (t.cx - t.px) * a + t.ox, y: t.py + (t.cy - t.py) * a + t.oy };
  }

  /** A shallow copy of the state with every fighter at its smoothed position (for drawing and the camera). */
  view(s: GameState, alpha: number): GameState {
    return { ...s, players: s.players.map((p) => ({ ...p, ...this.pos(p.id, p.x, p.y, alpha) })) };
  }

  reset() {
    this.tracks.clear();
  }
}
