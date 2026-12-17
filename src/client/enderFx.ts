// Combo ender confirm (client only, never touches the sim): when a string ender's job lands (the hit event carries
// `ender`), a hard-light burst shaped like the job plays on top of the normal hit spark, so you can tell a finisher
// landed and which one. The sim adds the matching confirm freeze (ENDER_FREEZE in enders.ts).
//
// Rules this file keeps:
// - Each job has one shape that points the way the foe goes: launcher a rising column, floor splat a shockwave
//   along the floor (or a downward streak when it catches them in the air), side switch an arc over the attacker's head, crowd clear twin streaks out both sides, safe push
//   and guard crush a forward streak (crush adds guard shards), kill moves a glitch burst with a screen flash.
// - Effects are in the attacker's trim; white only for the guard-shard danger colour, like a guard break.
// - Never bigger than a fighter is tall (~77 px) except the columns and streaks, which are thin. Camera kicks are
//   directional, never random, and only for enders you are part of (render.ts decides that).
import type Phaser from 'phaser';
import type { EnderKind } from '../shared/enders';
import { PLAYER_H } from '../shared/stage';

/** One effect to spawn (render.ts adds it to its effect list). Sizes in world px, life in frames. */
export interface FxSpec {
  kind: 'beam' | 'floorwave' | 'arc' | 'ring' | 'shards' | 'glitch';
  x: number;
  y: number;
  color: number;
  /** Beam length, wave half-width, arc radius or ring/shard/glitch size (px). */
  size: number;
  life: number;
  /** Beam: direction (radians, screen space). Arc: the side the foe started on (1 right, -1 left). */
  dir?: number;
}

export interface EnderPlan {
  fx: FxSpec[];
  /** Directional camera kick (screen px at the peak), for enders you are part of. */
  kick: { dx: number; dy: number; px: number };
  /** Short white screen flash (kill moves), for enders you are part of. */
  flash: boolean;
}

interface Body {
  x: number;
  /** Feet, world px. */
  y: number;
  facing: number;
  /** px/frame, + down. A floor splat that caught them in the air is heading down at the hit. */
  vy?: number;
}

const WHITE = 0xffffff;
/** Chest height above the feet, px: where streaks and arcs sit. */
const CHEST = PLAYER_H * 0.55;
/** Beam lengths, px. The launcher column rises a little past a launched foe's peak; streaks are about two bodies. */
const RISE_LEN = 120;
const STREAK_LEN = 80;
const CROWD_LEN = 95;
/** Floor-splat shockwave half-width, px (wider than a fighter, so it reads as "into the floor"). */
const SPLAT_WIDTH = 80;
/** Side-switch arc: radius at least this (px), else the distance to the foe plus ARC_PAD. */
const ARC_MIN = 36;
const ARC_PAD = 12;
/** Lifetimes, frames. Long enough to outlast the confirm freeze and show the foe's direction. */
const LIFE_SHORT = 14;
const LIFE_LONG = 20;
/** Ring, shard and glitch sizes, px: a small ring marks the contact, kill moves get the biggest burst. */
const RING_HIT = 24;
const RING_KILL = 40;
const RING_BLOCKED = 30;
const SHARDS_CRUSH = 40;
const SHARDS_SPLAT = 34;
const GLITCH_KILL = 44;
/** Splat shards start a little above the floor so they don't sink into it, px. */
const SHARD_LIFT = 6;
/** Crowd clear streaks sit at this share of chest height (the sweep is low). */
const HIP_SHARE = 0.6;
/** Beam half-width at birth, px (it thins to BEAM_MIN as it fades); the side-switch chevron's arm length, px. */
const BEAM_W = 7;
const BEAM_MIN = 1;
const CHEVRON = 9;
/** Floor-splat cracks: how many, and their height range, px. */
const CRACKS = 6;
const CRACK_MIN = 6;
const CRACK_SPREAD = 10;
/** Camera kick sizes for enders, screen px. */
const KICK_SMALL = 4;
const KICK_MEDIUM = 8;

/** What to draw for an ender that landed at (x, y), by attacker `att` on foe `vic`. */
export function enderPlan(kind: EnderKind, x: number, y: number, att: Body, vic: Body, trim: number): EnderPlan {
  const fwd = att.facing >= 0 ? 0 : Math.PI;
  switch (kind) {
    case 'space':
      return {
        fx: [{ kind: 'beam', x, y, color: trim, size: STREAK_LEN, life: LIFE_SHORT, dir: fwd }, { kind: 'ring', x, y, color: trim, size: RING_HIT, life: LIFE_SHORT }],
        kick: { dx: att.facing, dy: 0, px: KICK_SMALL },
        flash: false,
      };
    case 'guardCrush':
      return {
        fx: [{ kind: 'beam', x, y, color: trim, size: STREAK_LEN, life: LIFE_SHORT, dir: fwd }, { kind: 'shards', x, y, color: trim, size: SHARDS_CRUSH, life: LIFE_LONG }],
        kick: { dx: att.facing, dy: 0, px: KICK_MEDIUM },
        flash: false,
      };
    case 'launcher':
      return {
        fx: [{ kind: 'beam', x: vic.x, y: vic.y, color: trim, size: RISE_LEN, life: LIFE_LONG, dir: -Math.PI / 2 }, { kind: 'ring', x, y, color: trim, size: RING_HIT, life: LIFE_SHORT }],
        kick: { dx: 0, dy: -1, px: KICK_MEDIUM },
        flash: false,
      };
    case 'splat':
      if ((vic.vy ?? 0) > 0) {
        // caught in the air: a streak drives them down; the floor bounce plays its own thud when they land
        return {
          fx: [{ kind: 'beam', x: vic.x, y: vic.y - CHEST, color: trim, size: RISE_LEN, life: LIFE_LONG, dir: Math.PI / 2 }, { kind: 'shards', x, y, color: trim, size: SHARDS_SPLAT, life: LIFE_SHORT }],
          kick: { dx: 0, dy: 1, px: KICK_MEDIUM },
          flash: false,
        };
      }
      return {
        fx: [{ kind: 'floorwave', x: vic.x, y: vic.y, color: trim, size: SPLAT_WIDTH, life: LIFE_LONG }, { kind: 'shards', x: vic.x, y: vic.y - SHARD_LIFT, color: trim, size: SHARDS_SPLAT, life: LIFE_SHORT }],
        kick: { dx: 0, dy: 1, px: KICK_MEDIUM },
        flash: false,
      };
    case 'switch':
      return {
        fx: [{ kind: 'arc', x: att.x, y: att.y - CHEST, color: trim, size: Math.max(ARC_MIN, Math.abs(vic.x - att.x) + ARC_PAD), life: LIFE_LONG, dir: vic.x >= att.x ? 1 : -1 }],
        kick: { dx: -att.facing, dy: 0, px: KICK_SMALL },
        flash: false,
      };
    case 'crowd': {
      const cy = att.y - CHEST * HIP_SHARE;
      return {
        fx: [
          { kind: 'beam', x: att.x, y: cy, color: trim, size: CROWD_LEN, life: LIFE_SHORT, dir: 0 },
          { kind: 'beam', x: att.x, y: cy, color: trim, size: CROWD_LEN, life: LIFE_SHORT, dir: Math.PI },
        ],
        kick: { dx: 0, dy: 1, px: KICK_SMALL },
        flash: false,
      };
    }
    case 'kill':
      return {
        fx: [{ kind: 'glitch', x, y, color: trim, size: GLITCH_KILL, life: LIFE_LONG }, { kind: 'ring', x, y, color: trim, size: RING_KILL, life: LIFE_LONG }],
        kick: { dx: vic.x - att.x || att.facing, dy: vic.y - att.y, px: KICK_MEDIUM },
        flash: true,
      };
  }
}

/** A blocked guard crush ender: white guard shards (the danger colour, as on a guard break) and a ring in the blocker's trim. */
export function crushBlockPlan(x: number, y: number, att: Body, blockerTrim: number): EnderPlan {
  return {
    fx: [{ kind: 'shards', x, y, color: WHITE, size: SHARDS_CRUSH, life: LIFE_LONG }, { kind: 'ring', x, y, color: blockerTrim, size: RING_BLOCKED, life: LIFE_SHORT }],
    kick: { dx: att.facing, dy: 0, px: KICK_SMALL },
    flash: false,
  };
}

/** The fields of a live effect that the ender shapes read (render.ts's Fx). */
interface LiveFx {
  kind: string;
  x: number;
  y: number;
  t: number;
  life: number;
  color: number;
  size: number;
  seed: number;
  dir?: number;
}

/** Ease-out cubic: snaps out, settles. */
const out3 = (k: number) => 1 - (1 - k) ** 3;

/** Draws the ender-only shapes. Returns false for any other kind. */
export function drawEnderFx(g: Phaser.GameObjects.Graphics, f: LiveFx): boolean {
  const k = f.t / f.life;
  const fade = 1 - k * k;
  switch (f.kind) {
    case 'beam': {
      // hard-light streak: shoots out along dir in a few frames, a bright core over a soft glow, tapering to a point
      const len = f.size * out3(Math.min(1, k * 2.5));
      const dx = Math.cos(f.dir ?? 0), dy = Math.sin(f.dir ?? 0);
      const nx = -dy, ny = dx;
      const w = BEAM_W * (1 - k) + BEAM_MIN;
      const tx = f.x + dx * len, ty = f.y + dy * len;
      const quad = (q: number): Phaser.Types.Math.Vector2Like[] => [
        { x: f.x + nx * w * q, y: f.y + ny * w * q },
        { x: tx, y: ty },
        { x: f.x - nx * w * q, y: f.y - ny * w * q },
      ];
      g.fillStyle(f.color, 0.3 * fade).fillPoints(quad(2), true);
      g.fillStyle(f.color, fade).fillPoints(quad(0.6), true);
      return true;
    }
    case 'floorwave': {
      // shockwave along the floor: a flat ellipse racing out both ways, with short cracks standing up off the floor
      const r = f.size * out3(k);
      g.lineStyle(8 * (1 - k), f.color, 0.25 * fade).strokeEllipse(f.x, f.y, r * 2, r * 0.32);
      g.lineStyle(3 * (1 - k) + 1, f.color, fade).strokeEllipse(f.x, f.y, r * 2, r * 0.22);
      let s = f.seed;
      const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
      g.lineStyle(2, f.color, fade);
      for (let i = 0; i < CRACKS; i++) {
        const cx = f.x + (rnd() * 2 - 1) * r;
        const h = (CRACK_MIN + rnd() * CRACK_SPREAD) * (1 - k);
        g.lineBetween(cx, f.y, cx + (cx - f.x) * 0.08, f.y - h);
      }
      return true;
    }
    case 'arc': {
      // side switch: the foe's path drawn as an arc over the attacker's head, from their side to the other, with a
      // chevron at its head so the direction reads at a glance
      const side = f.dir ?? 1;
      const a0 = side > 0 ? 0 : Math.PI;
      const sweep = side > 0 ? -Math.PI : Math.PI;
      const a1 = a0 + sweep * out3(Math.min(1, k * 2));
      const ccw = sweep < 0;
      g.lineStyle(8 * (1 - k) + 2, f.color, 0.25 * fade).beginPath().arc(f.x, f.y, f.size, a0, a1, ccw).strokePath();
      g.lineStyle(3, f.color, fade).beginPath().arc(f.x, f.y, f.size, a0, a1, ccw).strokePath();
      const hx = f.x + Math.cos(a1) * f.size, hy = f.y + Math.sin(a1) * f.size;
      const tan = a1 + (ccw ? -Math.PI / 2 : Math.PI / 2); // travel direction at the head
      const back = (o: number) => [hx - Math.cos(tan + o) * CHEVRON, hy - Math.sin(tan + o) * CHEVRON];
      const [lx, ly] = back(0.6), [rx, ry] = back(-0.6);
      g.lineBetween(hx, hy, lx, ly);
      g.lineBetween(hx, hy, rx, ry);
      return true;
    }
    default:
      return false;
  }
}
