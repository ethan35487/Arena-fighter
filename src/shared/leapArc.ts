// Leaping slash arc (Ethan, 10 Dec: "add a drop to it", "more like a semicircle", "in the air it needs to continue
// on from the point in air"). The Duelist's air heavy no longer re-hops from wherever it is pressed. It keeps the
// fighter's current motion and bends it into one smooth arc, up and over and down, that touches the floor as the
// cut finishes, so the blade comes down onto a standing target instead of swinging over their head.
// Shared sim code: deterministic, plain data only.

import type { Player } from './sim';
import { PLAYER_H } from './stage';
import type { Platform } from './stage';

/** Gravity bounds for the arc, px/frame^2 (normal gravity is 0.75). Below the floor: a small lift instead. */
export const LEAP_G_MIN = 0.45;
export const LEAP_G_MAX = 1.1;
/** Fastest rise the arc starts with, px/frame (560 px/s, the old hop): jump + K together tucks into the arc instead
 *  of flying over the target's head. */
export const LEAP_RISE_MAX = -9.33;
/** Fastest fall during the arc, px/frame (normal fall cap 17, fast fall 26). */
export const LEAP_MAX_FALL = 22;
/** Live frames still to come when the feet touch down (the cut finishes on the floor, through a standing target). */
export const LEAP_LAND_EARLY = 4;
/** Earliest touchdown, in frames after the hitbox comes out: falling in close, the cut starts in the air. */
export const LEAP_LAND_MIN = 2;

/** Forward carry, px/frame: toward a target in front, aimed to land LEAP_AIM_GAP px short of them (where the blade
 *  comes down), but never below LEAP_FWD_MIN or LEAP_CARRY_KEEP of the speed already carried; LEAP_FWD with nobody
 *  in front. Never more than the air speed the player has. */
export const LEAP_FWD = 5;
export const LEAP_FWD_MIN = 1.5;
export const LEAP_CARRY_KEEP = 0.6;
export const LEAP_AIM_GAP = 60;
/** px in front within which the leap aims at a fighter. */
export const LEAP_AIM_RANGE = 280;

/** Forward speed (px/frame) that lands `frames` from now LEAP_AIM_GAP px short of a target `ahead` px in front
 *  (no target: undefined). `carried` is the forward speed now; `maxSpeed` caps an aim that would speed up. */
export function leapCarry(ahead: number | undefined, frames: number, carried: number, maxSpeed: number): number {
  if (ahead === undefined) return Math.max(carried, LEAP_FWD);
  const aim = Math.min(maxSpeed, (ahead - LEAP_AIM_GAP) / Math.max(1, frames));
  return Math.max(LEAP_FWD_MIN, carried * LEAP_CARRY_KEEP, aim);
}

/** y of the highest platform top at or below feet height y that spans x (undefined: nothing to land on). */
export function floorBelow(platforms: readonly Platform[], x: number, y: number): number | undefined {
  let best: number | undefined;
  for (const pl of platforms) {
    if (x < pl.x1 || x > pl.x2 || pl.y < y - 0.01) continue;
    if (best === undefined || pl.y < best) best = pl.y;
  }
  return best;
}

/** Who a leap from p lands on: `focus` if in front, in range and standing near `floorY`, else the closest such fighter. */
export function leapTarget(p: Player, focus: Player | null, players: readonly Player[], floorY: number): Player | null {
  const ahead = (q: Player) => (q.x - p.x) * p.facing;
  const ok = (q: Player | null): q is Player => !!q && q !== p && q.mode !== 'dead' && q.mode !== 'out'
    && ahead(q) > 0 && ahead(q) <= LEAP_AIM_RANGE && Math.abs(q.y - floorY) < PLAYER_H;
  if (ok(focus)) return focus;
  let best: Player | null = null;
  for (const q of players) if (ok(q) && (!best || ahead(q) < ahead(best))) best = q;
  return best;
}

export interface LeapArc {
  /** Vertical speed to start the arc with, px/frame (y down). The current speed unless a lift is needed. */
  vy: number;
  /** Gravity for the arc, px/frame^2. */
  g: number;
}

/**
 * The arc from height `drop` px above the floor (y down: the floor is `drop` px below the feet) with vertical speed
 * `vy`. The feet reach the floor `frames` frames from now; if even LEAP_G_MIN lands sooner (already falling, near
 * the floor), anywhere down to `minFrames` is fine as it is (the cut is already coming down and finishes on the
 * floor). The current speed is kept (a fast rise is capped at LEAP_RISE_MAX) and gravity bent to fit. Only a touchdown
 * before `minFrames` gets a small lift. Pressed high up, gravity is capped and the drop runs long.
 */
export function leapArc(drop: number, vy: number, frames: number, minFrames: number): LeapArc {
  const fit = (t: number) => (2 * (drop - v * t)) / (t * t);
  const t = Math.max(1, frames);
  const tMin = Math.max(1, Math.min(minFrames, t));
  const v = Math.max(vy, LEAP_RISE_MAX);
  const g = fit(t);
  if (g >= LEAP_G_MIN) return { vy: v, g: Math.min(g, LEAP_G_MAX) };
  if (fit(tMin) >= LEAP_G_MIN) return { vy: v, g: LEAP_G_MIN };
  return { vy: Math.min(v, (drop - 0.5 * LEAP_G_MIN * tMin * tMin) / tMin), g: LEAP_G_MIN };
}
