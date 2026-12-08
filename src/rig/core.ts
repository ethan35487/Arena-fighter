/**
 * Hard-Light rig core: framework-agnostic skeleton, IK, keyframes and playback.
 *
 * CONVENTIONS (shared by every fighter, see RIG_CONVENTION.md)
 * - Rig space: origin (0,0) = ground contact point between the feet. +x = forward
 *   (fighter faces right), +y = down (screen space). ~1 unit = 1 px at scale 1.
 * - Angles are degrees. POSITIVE = counter-clockwise on screen while facing right:
 *   a hanging limb swings FORWARD, an upright part (torso/head) leans BACK.
 * - A bone's `pivot` is its joint position relative to its parent's pivot, in the
 *   parent's local space at rest. Part artwork is drawn in the bone's local space
 *   with the pivot at (0,0); limbs hang along +y, the torso/head point along -y,
 *   weapons point along +x.
 * - Bone ids: `<limb>_<side>_<segment>`, side `f` = near/front (towards camera),
 *   `b` = far/back. e.g. arm_f_upper, leg_b_lower, foot_f, hand_b.
 */

export type Vec = [number, number];

export interface Palette {
  /** Main armour colour (dark core chassis). */
  chassis: string;
  /** Lighter shade of chassis for plates/highlights. */
  chassisHi: string;
  /** Darker shade of chassis for joints, gaps, outlines. */
  chassisLo: string;
  /** The ONE neon trim colour (energy seams). */
  trim: string;
  /** Darker shade of trim (cloth: sash/wrap). */
  trimLo: string;
  /** Bright core: active blade, hitboxes, projectiles. */
  core: string;
}

export interface PartMarkup {
  /** SVG markup for the armour body. May use {chassis} {chassisHi} {chassisLo} {trim} {trimLo} {core} tokens. */
  base: string;
  /** SVG markup for glowing energy seams (rendered with the neon glow filter). */
  seam?: string;
}

export interface PartDef extends PartMarkup {
  /** Local-space bounds [x, y, w, h] around the pivot, used to rasterise textures. */
  box: [number, number, number, number];
  /** Alternate look while the weapon is "hot" (attacking). */
  hot?: PartMarkup;
}

export interface BoneDef {
  id: string;
  parent: string | null;
  pivot: Vec;
  /** Draw order (higher = in front). Only bones with a part are drawn. */
  z?: number;
  /** Key into RigDef.parts. */
  part?: string;
  /** Angle used when a pose does not set this bone. */
  rest?: number;
  /** 'b' bones get the darker far-side palette. */
  side?: 'f' | 'b';
}

export interface IKChainDef {
  upper: string;
  lower: string;
  /** Bone whose pivot is the chain's tip (wrist/ankle). */
  end: string;
  /** +1 = middle joint bends forward (knees), -1 = backward (elbows). */
  bend: 1 | -1;
}

export interface HitboxDef {
  bone: string;
  poly: Vec[];
}

export interface RigDef {
  name: string;
  palette: Palette;
  /** Topologically ordered: parents before children, IK target bones before the chains that aim at them. */
  bones: BoneDef[];
  parts: Record<string, PartDef>;
  ik: Record<string, IKChainDef>;
  hitboxes: Record<string, HitboxDef>;
  /** Body hurtbox in rig space, facing right. */
  hurtbox: { x: number; y: number; w: number; h: number };
  /** Local points on the weapon bone used for smear trails: [base, tip]. */
  trail?: { bone: string; base: Vec; tip: Vec };
}

export interface IKTarget {
  /** World (rig-space) target... */
  x?: number;
  y?: number;
  /** ...or a point on another, already-solved bone. */
  bone?: string;
  offset?: Vec;
  /** 0..1 blend between FK angles and IK result (default 1). */
  w?: number;
}

export interface Pose {
  /** Body offset (pelvis drop, lunges). The rig origin itself stays on the ground. */
  root?: { x?: number; y?: number; rot?: number };
  /** Angles relative to the parent bone. */
  local?: Record<string, number>;
  /** Absolute angles (e.g. keep feet flat, aim the blade). Overrides local and IK. */
  world?: Record<string, number>;
  ik?: Record<string, IKTarget>;
  /**
   * Horizontal scale of a bone's own art, hitboxes and trail points (not its children).
   * Fakes depth in 2D: 0.5 = blade angled toward/away from camera, negative = blade turned
   * to point the other way (wrist roll). Animating through 0 reads as a horizontal sweep.
   */
  scale?: Record<string, number>;
  /**
   * Turn of a bone's art around the vertical axis, degrees (0 = side-on, 90 = pointing at the
   * camera, 180 = turned to point backwards). Rendered as scaleX = cos(yaw), so animating yaw
   * sweeps a blade horizontally around the body at constant angular speed.
   */
  yaw?: Record<string, number>;
  /** Draw-order overrides (e.g. sword arm passes behind the body). Switches at segment midpoints. */
  z?: Record<string, number>;
}

export interface Xf {
  x: number;
  y: number;
  rot: number;
  /** Own horizontal scale (see Pose.scale). */
  sx?: number;
}

export interface Solved {
  root: Xf;
  local: Record<string, number>;
  world: Record<string, Xf>;
  scale: Record<string, number>;
  yaw: Record<string, number>;
  z: Record<string, number>;
}

const D2R = Math.PI / 180;

/** Rotate v counter-clockwise on screen (y-down) by deg. */
export function rotate(v: Vec, deg: number): Vec {
  const t = deg * D2R;
  const c = Math.cos(t);
  const s = Math.sin(t);
  return [v[0] * c + v[1] * s, -v[0] * s + v[1] * c];
}

/** Local point on a bone -> rig space. */
export function toWorld(xf: Xf, p: Vec): Vec {
  const r = rotate([p[0] * (xf.sx ?? 1), p[1]], xf.rot);
  return [xf.x + r[0], xf.y + r[1]];
}

/** Angle (our convention) of a direction vector: 0 = pointing down (+y). */
function dirAngle(dx: number, dy: number): number {
  return Math.atan2(dx, dy) / D2R;
}

function len(v: Vec) {
  return Math.hypot(v[0], v[1]);
}

/** Resolve a pose into local angles + world transforms (FK with IK chains). */
export function solve(rig: RigDef, pose: Pose): Solved {
  const root: Xf = { x: pose.root?.x ?? 0, y: pose.root?.y ?? 0, rot: pose.root?.rot ?? 0 };
  const local: Record<string, number> = {};
  const world: Record<string, Xf> = {};
  const pendingLower: Record<string, number> = {};
  const byId = boneIndex(rig);

  for (const b of rig.bones) {
    if (!b.parent) {
      world[b.id] = { ...root };
      local[b.id] = root.rot;
      continue;
    }
    const p = world[b.parent];
    const o = rotate(b.pivot, p.rot);
    const x = p.x + o[0];
    const y = p.y + o[1];
    let a = pose.local?.[b.id] ?? b.rest ?? 0;

    // IK chain rooted at this bone?
    for (const [name, chain] of Object.entries(rig.ik)) {
      if (chain.upper !== b.id) continue;
      const tgt = pose.ik?.[name];
      if (!tgt) continue;
      const w = tgt.w ?? 1;
      if (w <= 0) continue;
      let tx: number, ty: number;
      if (tgt.bone) {
        const tb = world[tgt.bone];
        if (!tb) throw new Error(`IK target bone ${tgt.bone} not solved before ${b.id}`);
        [tx, ty] = toWorld(tb, tgt.offset ?? [0, 0]);
      } else {
        tx = tgt.x ?? x;
        ty = tgt.y ?? y;
      }
      const l1 = len(byId[chain.lower].pivot);
      const l2 = len(byId[chain.end].pivot);
      const dx = tx - x;
      const dy = ty - y;
      const D = Math.min(Math.max(Math.hypot(dx, dy), Math.abs(l1 - l2) + 0.01), l1 + l2 - 0.01);
      const base = dirAngle(dx, dy);
      const A = Math.acos((l1 * l1 + D * D - l2 * l2) / (2 * l1 * D)) / D2R;
      const B = Math.acos((l2 * l2 + D * D - l1 * l1) / (2 * l2 * D)) / D2R;
      const upperW = base + chain.bend * A;
      const lowerW = base - chain.bend * B;
      const fkLower = pose.local?.[chain.lower] ?? byId[chain.lower].rest ?? 0;
      const ikUpper = upperW - p.rot;
      const ikLower = lowerW - upperW;
      a = a + (ikUpper - a) * w;
      pendingLower[chain.lower] = fkLower + (ikLower - fkLower) * w;
    }
    if (pendingLower[b.id] !== undefined) a = pendingLower[b.id];
    if (pose.world?.[b.id] !== undefined) a = pose.world[b.id] - p.rot;

    local[b.id] = a;
    world[b.id] = { x, y, rot: p.rot + a, sx: ownScale(pose.scale, pose.yaw, b.id) };
  }
  const scale: Record<string, number> = {};
  for (const b of new Set([...Object.keys(pose.scale ?? {}), ...Object.keys(pose.yaw ?? {})])) scale[b] = ownScale(pose.scale, pose.yaw, b);
  return { root, local, world, scale, yaw: { ...(pose.yaw ?? {}) }, z: { ...(pose.z ?? {}) } };
}

function ownScale(scale: Record<string, number> | undefined, yaw: Record<string, number> | undefined, id: string) {
  return (scale?.[id] ?? 1) * Math.cos((yaw?.[id] ?? 0) * D2R);
}

/** Forward kinematics from local angles only (used after blending). */
export function fk(rig: RigDef, root: Xf, local: Record<string, number>, scale: Record<string, number> = {}): Record<string, Xf> {
  const world: Record<string, Xf> = {};
  for (const b of rig.bones) {
    if (!b.parent) {
      world[b.id] = { ...root };
      continue;
    }
    const p = world[b.parent];
    const o = rotate(b.pivot, p.rot);
    world[b.id] = { x: p.x + o[0], y: p.y + o[1], rot: p.rot + (local[b.id] ?? b.rest ?? 0), sx: scale[b.id] ?? 1 };
  }
  return world;
}

const indexCache = new WeakMap<RigDef, Record<string, BoneDef>>();
export function boneIndex(rig: RigDef): Record<string, BoneDef> {
  let idx = indexCache.get(rig);
  if (!idx) {
    idx = Object.fromEntries(rig.bones.map((b) => [b.id, b]));
    indexCache.set(rig, idx);
  }
  return idx;
}

export function hitboxWorld(rig: RigDef, world: Record<string, Xf>, id: string): Vec[] {
  const hb = rig.hitboxes[id];
  return hb.poly.map((p) => toWorld(world[hb.bone], p));
}

// ---------------------------------------------------------------- easing + keys

export type Ease = (u: number) => number;
export const ease = {
  linear: (u: number) => u,
  inQuad: (u: number) => u * u,
  outQuad: (u: number) => 1 - (1 - u) * (1 - u),
  outCubic: (u: number) => 1 - Math.pow(1 - u, 3),
  inCubic: (u: number) => u * u * u,
  inOut: (u: number) => (u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2),
  outBack: (u: number) => 1 + 2.2 * Math.pow(u - 1, 3) + 1.2 * Math.pow(u - 1, 2),
};

const lerp = (a: number, b: number, u: number) => a + (b - a) * u;

function lerpRec(a: Record<string, number> | undefined, b: Record<string, number> | undefined, u: number) {
  if (!a && !b) return undefined;
  const out: Record<string, number> = {};
  const keys = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})]);
  for (const k of keys) {
    const av = a?.[k];
    const bv = b?.[k];
    out[k] = av === undefined ? bv! : bv === undefined ? av : lerp(av, bv, u);
  }
  return out;
}

/** Blend two poses. Keys present in only one pose are held; IK missing on one side fades via weight. */
export function lerpPose(a: Pose, b: Pose, u: number): Pose {
  const ik: Record<string, IKTarget> = {};
  const names = new Set([...Object.keys(a.ik ?? {}), ...Object.keys(b.ik ?? {})]);
  for (const n of names) {
    const ta = a.ik?.[n];
    const tb = b.ik?.[n];
    const A = ta ?? { ...tb!, w: 0 };
    const B = tb ?? { ...ta!, w: 0 };
    const off: Vec | undefined = A.offset || B.offset
      ? [lerp(A.offset?.[0] ?? 0, B.offset?.[0] ?? 0, u), lerp(A.offset?.[1] ?? 0, B.offset?.[1] ?? 0, u)]
      : undefined;
    ik[n] = {
      bone: u < 0.5 ? A.bone : B.bone,
      x: A.x !== undefined && B.x !== undefined ? lerp(A.x, B.x, u) : B.x ?? A.x,
      y: A.y !== undefined && B.y !== undefined ? lerp(A.y, B.y, u) : B.y ?? A.y,
      offset: off,
      w: lerp(A.w ?? 1, B.w ?? 1, u),
    };
  }
  return {
    root: {
      x: lerp(a.root?.x ?? 0, b.root?.x ?? 0, u),
      y: lerp(a.root?.y ?? 0, b.root?.y ?? 0, u),
      rot: lerp(a.root?.rot ?? 0, b.root?.rot ?? 0, u),
    },
    local: lerpRec(a.local, b.local, u),
    world: lerpRec(a.world, b.world, u),
    scale: lerpRec(a.scale, b.scale, u),
    yaw: lerpRec(a.yaw, b.yaw, u),
    z: u < 0.5 ? a.z : b.z,
    ik,
  };
}

export interface Key {
  t: number;
  pose: Pose;
  /** Velocity is zero at this key (anticipation peak, end of follow-through, settled guard). */
  still?: boolean;
  /** Key 0 only: per-channel velocity (units/s) carried in from the previous move, so chains don't stop. */
  vel?: Record<string, number>;
}

type Flat = Record<string, number>;

function flatten(p: Pose): { f: Flat; bones: Record<string, string | undefined> } {
  const f: Flat = {};
  const bones: Record<string, string | undefined> = {};
  if (p.root) for (const k of ['x', 'y', 'rot'] as const) if (p.root[k] !== undefined) f[`root.${k}`] = p.root[k]!;
  for (const [k, v] of Object.entries(p.local ?? {})) f[`l.${k}`] = v;
  for (const [k, v] of Object.entries(p.world ?? {})) f[`w.${k}`] = v;
  for (const [k, v] of Object.entries(p.scale ?? {})) f[`s.${k}`] = v;
  for (const [k, v] of Object.entries(p.yaw ?? {})) f[`yw.${k}`] = v;
  for (const [n, t] of Object.entries(p.ik ?? {})) {
    bones[n] = t.bone;
    f[`ik.${n}.w`] = t.w ?? 1;
    if (t.x !== undefined) f[`ik.${n}.x`] = t.x;
    if (t.y !== undefined) f[`ik.${n}.y`] = t.y;
    if (t.offset) {
      f[`ik.${n}.ox`] = t.offset[0];
      f[`ik.${n}.oy`] = t.offset[1];
    }
  }
  return { f, bones };
}

function unflatten(f: Flat, bones: Record<string, string | undefined>): Pose {
  const p: Pose = { root: {}, local: {}, world: {}, scale: {}, yaw: {}, ik: {} };
  for (const [k, v] of Object.entries(f)) {
    const [a, b, c] = k.split('.');
    if (a === 'root') (p.root as Record<string, number>)[b] = v;
    else if (a === 'l') p.local![b] = v;
    else if (a === 'w') p.world![b] = v;
    else if (a === 's') p.scale![b] = v;
    else if (a === 'yw') p.yaw![b] = v;
    else if (a === 'ik') {
      const t = (p.ik![b] ??= { bone: bones[b] });
      if (c === 'ox' || c === 'oy') {
        t.offset ??= [0, 0];
        t.offset[c === 'ox' ? 0 : 1] = v;
      } else (t as Record<string, number>)[c] = v;
    }
  }
  return p;
}

/**
 * Keyframed pose track with smooth cubic (Hermite) interpolation on every channel.
 * Tangents are monotone (no overshoot, no wobble): zero at `still` keys, at the ends and at
 * local extremes, otherwise they carry speed through the key, so a strike flows from
 * anticipation through contact into follow-through without stopping at each key.
 */
/** Polish options for keyed(): `creep` turns dead-still holds into moving holds. */
export interface KeyedOpts { creep?: boolean }
/** Moving hold: a hold keeps travelling this fraction of the move that led into it (capped), easing to rest. */
const CREEP = 0.07;
const CREEP_CAP = 8;
/** Joint overlap leads, seconds: hips move first, then torso, head and upper arm; the blade is exact. */
const OVERLAP = { hips: 3 / 60, torso: 2 / 60, head: 1 / 60 };
const OVERLAP_CAP = { deg: 7, px: 5 };

export function keyed(keys: Key[], opts: KeyedOpts = {}): (t: number) => Pose {
  const flats = keys.map((k) => flatten(k.pose));
  const channels = new Set(flats.flatMap((x) => Object.keys(x.f)));
  const bones: Record<string, string | undefined> = {};
  for (const x of flats) Object.assign(bones, Object.fromEntries(Object.entries(x.bones).filter(([, v]) => v)));
  const T = keys.map((k) => k.t);
  const n = keys.length;
  const vals: Record<string, number[]> = {};
  const tans: Record<string, number[]> = {};

  for (const ch of channels) {
    // fill gaps: IK weight fades from 0, everything else holds the nearest defined value
    const v: (number | undefined)[] = flats.map((x) => x.f[ch]);
    const isW = ch.endsWith('.w') && ch.startsWith('ik.');
    const isS = ch.startsWith('s.');
    for (let i = 0; i < n; i++) {
      if (v[i] !== undefined) continue;
      if (isW) { v[i] = 0; continue; }
      if (isS) { v[i] = 1; continue; }
      if (ch.startsWith('yw.')) { v[i] = 0; continue; }
      let j = 1;
      while (v[i - j] === undefined && v[i + j] === undefined && j < n) j++;
      v[i] = v[i - j] ?? v[i + j];
    }
    const p = v as number[];
    const m: number[] = new Array(n).fill(0);
    // Moving holds: a still -> still pair with the same value is a dead freeze, which reads robotic.
    // Let the hold carry on a little in the direction of the move into it (coil deeper in an
    // anticipation, settle further in a follow-through), arriving still. Weights, scale and yaw stay exact.
    const creepPlan: [number, number][] = [];
    if (opts.creep && !isW && !isS && !ch.startsWith('yw.')) {
      for (let i = 2; i < n; i++) {
        if (!keys[i - 1].still || !keys[i].still || Math.abs(p[i] - p[i - 1]) > 1e-6) continue;
        const c = Math.max(-CREEP_CAP, Math.min(CREEP_CAP, (p[i - 1] - p[i - 2]) * CREEP));
        if (Math.abs(c) < 1e-3) continue;
        p[i] += c;
        creepPlan.push([i - 1, c]);
      }
    }
    for (let i = 1; i < n - 1; i++) {
      if (keys[i].still) continue;
      const d0 = (p[i] - p[i - 1]) / (T[i] - T[i - 1]);
      const d1 = (p[i + 1] - p[i]) / (T[i + 1] - T[i]);
      if (d0 * d1 <= 0) continue; // local extreme: settle, don't overshoot
      const cr = (p[i + 1] - p[i - 1]) / (T[i + 1] - T[i - 1]);
      const lim = 3 * Math.min(Math.abs(d0), Math.abs(d1));
      m[i] = Math.sign(cr) * Math.min(Math.abs(cr), lim);
    }
    // carried-in momentum on key 0: keep it when it heads the same way, damp it when it fights the move
    const v0 = keys[0].vel?.[ch];
    if (v0 !== undefined && n > 1) {
      const d = (p[1] - p[0]) / (T[1] - T[0]);
      m[0] = v0 * d >= 0 ? Math.sign(v0) * Math.min(Math.abs(v0), 3 * Math.abs(d)) : Math.sign(v0) * Math.min(Math.abs(v0) * 0.35, Math.abs(d));
    }
    // decelerate INTO the hold without a full stop: the hold starts at creep speed and eases to rest
    for (const [i, c] of creepPlan) m[i] = (1.5 * c) / (T[i + 1] - T[i]);
    vals[ch] = p;
    tans[ch] = m;
  }

  return (t: number) => {
    let i = 1;
    if (t <= T[0]) i = 1;
    else if (t >= T[n - 1]) i = n - 1;
    else while (i < n - 1 && t > T[i]) i++;
    const t0 = T[i - 1];
    const h = T[i] - t0 || 1;
    const u = Math.max(0, Math.min(1, (t - t0) / h));
    const u2 = u * u;
    const u3 = u2 * u;
    const h00 = 2 * u3 - 3 * u2 + 1;
    const h10 = u3 - 2 * u2 + u;
    const h01 = -2 * u3 + 3 * u2;
    const h11 = u3 - u2;
    const out: Flat = {};
    for (const ch of channels) {
      const p = vals[ch];
      const m = tans[ch];
      out[ch] = h00 * p[i - 1] + h10 * h * m[i - 1] + h01 * p[i] + h11 * h * m[i];
    }
    const pose = unflatten(out, bones);
    pose.z = u < 0.5 ? keys[i - 1].pose.z : keys[i].pose.z;
    return pose;
  };
}


// ---------------------------------------------------------------- clips + player

export interface ClipCtx {
  /** Horizontal speed in px/s (positive = forward). */
  vx: number;
  /** Vertical speed in px/s (negative = rising). */
  vy: number;
  /** Standing on a surface: the weapon can't pass below the feet (rig y = 0). */
  floor?: boolean;
}

/** What a hit does to the defender (consumed by game code). */
export interface HitProps {
  /** Knockback speed, px/s at scale 1. */
  kb: number;
  /** Upward launch speed, px/s. */
  up?: number;
  /** Hit-stop on contact, seconds. */
  stop: number;
  /** Defender hit-stun, seconds. */
  stun: number;
  /** Breaks a held guard. */
  breaksGuard?: boolean;
  /** Guard meter damage (light ~1, heavy ~3). */
  guardDmg?: number;
}

export interface ClipDef {
  duration: number;
  loop: boolean;
  /** Procedural pose (loops, velocity-driven poses). */
  pose?: (t: number, ctx: ClipCtx) => Pose;
  /**
   * Keyframed clip. Key 0 is REPLACED by the pose the fighter is in when the clip starts,
   * so combos and cancels flow on from wherever the last move left the body (no snapping).
   */
  keys?: Key[];
  /** Named event markers in seconds (WindupEnd, ComboWindowOpen, ComboCancel, ComboWindowClose, ParryStart...).
   *  HitboxStart, HitboxEnd and RecoverEnd are added automatically. */
  events?: Record<string, number>;
  /** Combo/branch routes: which clip a buffered input leads to, taken at the ComboCancel event. */
  routes?: { light?: string; heavy?: string };
  /** Seconds into this clip to start from when it is entered by a combo link (trims the windup; keep the hold). */
  linkStart?: number;
  /** Root motion: travel `dist` rig units forward over `window` (eased). Negative = backwards. */
  move?: { window: [number, number]; dist: number };
  hit?: HitProps;
  /** Crossfade time into this clip (s). */
  blendIn?: number;
  /** Seconds window [start, end) where the weapon renders hot + smear trail. */
  hot?: [number, number];
  /** Active hitbox window. */
  hitbox?: { id: string; window: [number, number] };
}

export interface FrameState {
  clip: string;
  time: number;
  finished: boolean;
  root: Xf;
  local: Record<string, number>;
  world: Record<string, Xf>;
  hot: boolean;
  /** World polygon of the active hitbox, or null. */
  hitbox: Vec[] | null;
  hitboxId: string | null;
  /** True only on the first frame a hitbox becomes active (use to arm hit detection). */
  hitboxStarted: boolean;
  /** Recent [base, tip, age] samples for the smear ribbon, newest first. */
  trail: { base: Vec; tip: Vec; age: number }[];
  /** Event markers crossed this frame. */
  events: string[];
  /** Own-art horizontal scale per bone (depth / wrist-roll fake). */
  scale: Record<string, number>;
  /** Yaw per bone (degrees). */
  yaw: Record<string, number>;
  /** Draw-order overrides active this frame. */
  z: Record<string, number>;
  /** Root motion this frame, rig units (positive = forward). */
  moveDelta: number;
  /** The weapon tip met the floor this frame and was held on it (for scrape sparks). */
  floorContact?: boolean;
}

const wrap180 = (a: number) => ((((a + 180) % 360) + 360) % 360) - 180;

/** All event markers of a clip, including the automatic ones, in seconds. */
export function clipEvents(c: ClipDef): Record<string, number> {
  const e: Record<string, number> = { ...(c.events ?? {}) };
  if (c.hitbox) {
    e.HitboxStart = c.hitbox.window[0];
    e.HitboxEnd = c.hitbox.window[1];
  }
  e.RecoverEnd = c.duration;
  return e;
}

export class RigPlayer {
  clip = '';
  time = 0;
  speed = 1;
  /**
   * Motion polish (on by default): joint overlap on keyed clips (hips lead, torso, then the upper arm;
   * forearm, hand and blade stay exactly on the clip's timing, so hitboxes and frame data don't move),
   * moving holds instead of dead freezes, and swing-driven cloth. Takes effect from the next play().
   */
  polish = true;
  private from: Record<string, number> | null = null;
  private fromScale: Record<string, number> = {};
  private fromYaw: Record<string, number> = {};
  private prev: { local: Record<string, number>; world: Record<string, Xf>; root: Xf; yaw: Record<string, number>; dt: number } | null = null;
  private fromRoot: Xf | null = null;
  private blendT = 0;
  private blendDur = 0.08;
  private last: FrameState | null = null;
  private sash = { a: 0, v: 0, init: false };
  private trail: FrameState['trail'] = [];
  private wasActive = false;
  private prevT = 0;
  private track: ((t: number) => Pose) | null = null;
  private firstFrame = true;
  private startAt = 0;

  constructor(public rig: RigDef, public clips: Record<string, ClipDef>, start = 'idle') {
    this.play(start);
  }

  /** `startAt` seconds skips the start of a keyed clip (used for combo links); the body still flows from its current pose. */
  play(name: string, restart = false, startAt = 0) {
    if (!this.clips[name]) throw new Error(`Unknown clip ${name}`);
    if (name === this.clip && !restart) return;
    if (this.last) {
      this.from = { ...this.last.local };
      this.fromRoot = { ...this.last.root };
      this.fromScale = { ...this.last.scale };
      this.fromYaw = { ...this.last.yaw };
      this.blendT = 0;
      this.blendDur = this.clips[name].blendIn ?? 0.08;
    }
    this.clip = name;
    this.time = startAt;
    this.prevT = startAt;
    this.startAt = startAt;
    this.wasActive = false;
    this.firstFrame = true;
    const c = this.clips[name];
    this.track = null;
    if (c.keys) {
      const entry = this.entryPose(c.keys);
      const rest = c.keys.slice(1).filter((k) => k.t > startAt + 1e-6);
      this.track = keyed(entry ? [{ t: startAt, pose: entry.pose, vel: entry.vel }, ...rest] : c.keys, { creep: this.polish });
      this.trackPolish = this.polish;
      if (entry) this.from = null; // the track itself starts from the current pose
    }
  }

  /** The current pose as a key, with angles unwrapped to sit near the clip's first target. */
  private entryPose(keys: Key[]): { pose: Pose; vel: Record<string, number> } | null {
    if (!this.last) return null;
    const ref = keys[1]?.pose ?? keys[0].pose;
    const near = (a: number, r: number | undefined) => (r === undefined ? a : r + wrap180(a - r));
    const local: Record<string, number> = {};
    for (const [b, a] of Object.entries(this.last.local)) local[b] = near(a, ref.local?.[b]);
    const world: Record<string, number> = {};
    for (const k of keys)
      for (const b of Object.keys(k.pose.world ?? {})) {
        if (world[b] !== undefined) continue;
        world[b] = near(this.last.world[b].rot, ref.world?.[b] ?? k.pose.world![b]);
      }
    const yaw: Record<string, number> = {};
    for (const k of keys) for (const b of Object.keys(k.pose.yaw ?? {})) yaw[b] = this.last.yaw[b] ?? 0;
    for (const [b, v] of Object.entries(this.last.yaw)) yaw[b] = near(v, ref.yaw?.[b]);

    // momentum: per-channel velocity over the last frame, in the same channel names keyed() uses
    const vel: Record<string, number> = {};
    const pv = this.prev;
    if (pv && pv.dt > 0) {
      const d = (a: number, b: number) => wrap180(a - b) / pv.dt;
      for (const b of Object.keys(local)) if (pv.local[b] !== undefined) vel[`l.${b}`] = d(this.last.local[b], pv.local[b]);
      for (const b of Object.keys(world)) if (pv.world[b]) vel[`w.${b}`] = d(this.last.world[b].rot, pv.world[b].rot);
      for (const b of Object.keys(yaw)) vel[`yw.${b}`] = ((this.last.yaw[b] ?? 0) - (pv.yaw[b] ?? 0)) / pv.dt;
      vel['root.x'] = (this.last.root.x - pv.root.x) / pv.dt;
      vel['root.y'] = (this.last.root.y - pv.root.y) / pv.dt;
    }
    return { pose: { root: { ...this.last.root }, local, world, yaw, z: { ...this.last.z } }, vel };
  }

  /** Optional game-side layer applied to every pose before solving (e.g. stepping legs under a moving attack). */
  layer?: (pose: Pose, clip: string, t: number) => Pose;
  private trackPolish = false;
  private elbow: 1 | -1 = -1;
  private poseAt(c: ClipDef, t: number, ctx: ClipCtx): Pose {
    if (!this.track) return c.pose!(t, ctx);
    const base = this.track(t);
    if (!this.trackPolish) return base;
    // Joint overlap: the body leads the blade. Sample each group a little ahead in time; the lead
    // ramps in from the clip start and out at its end, so nothing pops.
    const t0 = this.startAt;
    const end = c.duration;
    const at = (L: number) => Math.min(end, t + L * Math.max(0, Math.min(1, (t - t0) / (2 * L), (end - t) / (2 * L))));
    const hips = this.track(at(OVERLAP.hips));
    const chest = this.track(at(OVERLAP.torso));
    const head = this.track(at(OVERLAP.head));
    const out: Pose = { ...base, local: { ...base.local }, world: { ...base.world }, ik: { ...base.ik } };
    // the lead is a soft-capped offset from the exact pose: it shows in the slow phases (coil, settle)
    // and saturates in the fast strike, so the body never drifts far from the clip
    // ...and it tightens to 10% around the active frames, so contact happens almost exactly where the clip puts it
    const ss = (x: number) => { const u = Math.max(0, Math.min(1, x)); return u * u * (3 - 2 * u); };
    const hb = c.hitbox?.window;
    const k = hb ? 1 - 0.9 * Math.min(ss((t - (hb[0] - 4 / 60)) / (4 / 60)), 1 - ss((t - hb[1]) / (4 / 60))) : 1;
    const soft = (exact: number, led: number, cap0: number) => { const cap = cap0 * k; return exact + cap * Math.tanh((led - exact) / cap); };
    const br = base.root ?? {};
    const hr = hips.root ?? {};
    out.root = { ...br, x: soft(br.x ?? 0, hr.x ?? 0, OVERLAP_CAP.px), y: soft(br.y ?? 0, hr.y ?? 0, OVERLAP_CAP.px), rot: soft(br.rot ?? 0, hr.rot ?? 0, OVERLAP_CAP.deg) };
    const take = (src: Pose, id: string, cap: number) => {
      const e = base.local?.[id];
      const l = src.local?.[id];
      if (e !== undefined && l !== undefined) out.local![id] = soft(e, e + wrap180(l - e), cap);
    };
    take(hips, 'pelvis', OVERLAP_CAP.deg);
    take(chest, 'torso', OVERLAP_CAP.deg);
    take(head, 'head', OVERLAP_CAP.deg);
    for (const leg of ['leg_f', 'leg_b']) {
      const e = base.ik?.[leg];
      const l = hips.ik?.[leg];
      if (e && l && e.x !== undefined && l.x !== undefined && e.y !== undefined && l.y !== undefined)
        out.ik![leg] = { ...e, x: soft(e.x, l.x, OVERLAP_CAP.px), y: soft(e.y, l.y, OVERLAP_CAP.px) };
    }
    this.pinSwordArm(base, out);
    return out;
  }

  /**
   * Keep the sword hand exactly where the un-overlapped clip puts it: the body leads, the shoulder moves,
   * and the front arm re-solves (2-bone IK, same elbow side) to the original wrist. So the blade, its
   * hitbox and the two-handed grip are untouched by the overlap.
   */
  private pinSwordArm(base: Pose, out: Pose) {
    const r = this.rig;
    const up = r.bones.find((b) => b.id === 'arm_f_upper');
    const lo = r.bones.find((b) => b.id === 'arm_f_lower');
    const hd = r.bones.find((b) => b.id === 'hand_f');
    if (!up?.parent || !lo || !hd) return;
    const sb = solve(r, base);
    const sp = solve(r, out);
    const W = sb.world.hand_f;
    const S = sp.world.arm_f_upper;
    const parentRot = sp.world[up.parent].rot;
    const l1 = len(lo.pivot);
    const l2 = len(hd.pivot);
    const dx = W.x - S.x;
    const dy = W.y - S.y;
    const D = Math.min(Math.max(Math.hypot(dx, dy), Math.abs(l1 - l2) + 0.01), l1 + l2 - 0.01);
    // elbow side follows the clip, with hysteresis: a near-straight arm keeps the side it had, so it never flips
    const bl = wrap180(sb.local.arm_f_lower ?? 0);
    if (Math.abs(bl) > 12) this.elbow = bl > 0 ? -1 : 1;
    const bend = this.elbow;
    const dir = dirAngle(dx, dy);
    const A = Math.acos(Math.max(-1, Math.min(1, (l1 * l1 + D * D - l2 * l2) / (2 * l1 * D)))) / D2R;
    const B = Math.acos(Math.max(-1, Math.min(1, (l2 * l2 + D * D - l1 * l1) / (2 * l2 * D)))) / D2R;
    const upperW = dir + bend * A;
    const lowerW = dir - bend * B;
    // a near-straight arm can't absorb a moved shoulder without snapping the elbow, so the pin fades out
    // there (the blade then rides the capped lead, a few px) and is full once the elbow is clearly bent
    const pin = Math.max(0, Math.min(1, (Math.abs(bl) - 6) / 18));
    const mix = (fk: number, ik: number) => fk + wrap180(ik - fk) * pin * pin * (3 - 2 * pin);
    out.local!.arm_f_upper = mix(sb.local.arm_f_upper, upperW - parentRot);
    out.local!.arm_f_lower = mix(sb.local.arm_f_lower, lowerW - upperW);
    out.local!.hand_f = mix(sb.local.hand_f, W.rot - lowerW); // hand keeps its world angle
    if (out.ik?.arm_f) delete out.ik.arm_f;
  }


  /**
   * Floor contact: a blade can't cut through the ground. If the weapon tip would sink below the feet,
   * the weapon turns about the hands just far enough that the tip rests on the floor (it rides along it
   * instead), so every chop, sweep and follow-through bottoms out on the ground like a real blade.
   */
  private floorClamp(root: Xf, local: Record<string, number>, scale: Record<string, number>, world: Record<string, Xf>) {
    const tb = this.rig.trail;
    const W = tb && this.rig.bones.find((b) => b.id === 'katana');
    if (!tb || !W) return { local, world, contact: false };
    const tipY = (w: Record<string, Xf>) => toWorld(w[tb.bone], tb.tip)[1];
    const y0 = tipY(world);
    const FL = -3; // the blade's edge has width: keep the tip line just above the floor
    if (y0 <= FL) return { local, world, contact: y0 > FL - 2 };
    const at = (d: number) => fk(this.rig, root, { ...local, katana: (local.katana ?? 0) + d }, scale);
    const dir = tipY(at(4)) < y0 ? 1 : -1; // turn the way that lifts the tip
    let lo = 0, hi = 0;
    for (let d = 10; d <= 120; d += 10) { if (tipY(at(dir * d)) <= FL) { hi = d; break; } lo = d; }
    if (!hi) return { local, world, contact: true }; // hands are on the floor: nothing to do
    for (let i = 0; i < 10; i++) { const m = (lo + hi) / 2; if (tipY(at(dir * m)) > FL) lo = m; else hi = m; }
    const nl = { ...local, katana: (local.katana ?? 0) + dir * hi };
    return { local: nl, world: fk(this.rig, root, nl, scale), contact: true };
  }

  update(dt: number, ctx: ClipCtx = { vx: 0, vy: 0 }): FrameState {
    const c = this.clips[this.clip];
    const sdt = dt * this.speed;
    this.time += sdt;
    let t = this.time;
    let finished = false;
    if (c.loop) t = t % c.duration;
    else if (t >= c.duration) {
      t = c.duration;
      finished = true;
    }

    const raw = this.poseAt(c, t, ctx);
    const s = solve(this.rig, this.layer ? this.layer(raw, this.clip, t) : raw);
    let scale = s.scale;
    let yaw = s.yaw;
    let local = s.local;
    let root = s.root;
    if (this.from && this.blendT < this.blendDur) {
      this.blendT += sdt;
      const u = ease.outQuad(Math.min(1, this.blendT / this.blendDur)); // fastest where poses still match: no pop
      const from = this.from;
      local = Object.fromEntries(Object.entries(s.local).map(([k, v]) => [k, lerp(from[k] === undefined ? v : v + wrap180(from[k] - v), v, u)]));
      const fr = this.fromRoot!;
      root = { x: lerp(fr.x, s.root.x, u), y: lerp(fr.y, s.root.y, u), rot: lerp(fr.rot, s.root.rot, u) };
      const fy = this.fromYaw;
      const ny: Record<string, number> = {};
      for (const k of new Set([...Object.keys(fy), ...Object.keys(yaw)])) ny[k] = lerp(fy[k] ?? 0, yaw[k] ?? 0, u);
      yaw = ny;
      const ns: Record<string, number> = {};
      for (const k of Object.keys(yaw)) ns[k] = Math.cos(yaw[k] * D2R);
      scale = ns;
    }

    // Secondary motion: cloth tail trails body movement on a critically damped spring
    // (follows, settles, never oscillates).
    let world = fk(this.rig, root, local, scale);
    const tail = this.rig.bones.find((b) => b.id === 'sash_tail');
    if (tail && tail.parent && sdt > 0) {
      const prevX = this.last ? this.last.world[tail.parent].x : world[tail.parent].x;
      const bodyV = (world[tail.parent].x - prevX) / sdt + ctx.vx;
      // polish: a fast hip turn flicks the tail the other way (drag), and the spring brings it home
      const hipW = this.polish && this.last ? wrap180(world[tail.parent].rot - this.last.world[tail.parent].rot) / sdt : 0;
      const whip = Math.max(-20, Math.min(20, -hipW * 0.04));
      const target = Math.max(-60, Math.min(35, -bodyV * 0.1 + whip + (ctx.vy < 0 ? -18 : ctx.vy > 0 ? 22 : 0)));
      const sp = this.sash;
      if (!sp.init) { sp.a = target; sp.init = true; }
      const k = 110;
      sp.v += ((target - sp.a) * k - sp.v * 2 * Math.sqrt(k)) * sdt;
      sp.a += sp.v * sdt;
    }
    if (tail && tail.parent) {
      local = { ...local, sash_tail: this.sash.a - world[tail.parent].rot };
      world = fk(this.rig, root, local, scale);
    }

    let floorContact = false;
    if (ctx.floor) {
      const f = this.floorClamp(root, local, scale, world);
      local = f.local;
      world = f.world;
      floorContact = f.contact;
    }

    const inHot = (x: number) => !!c.hot && x >= c.hot[0] && x < c.hot[1];
    const hot = inHot(t);
    const hbActive = !!c.hitbox && t >= c.hitbox.window[0] && t < c.hitbox.window[1];
    const hitbox = hbActive ? hitboxWorld(this.rig, world, c.hitbox!.id) : null;
    const hitboxStarted = hbActive && !this.wasActive;
    this.wasActive = hbActive;

    // Smear: sub-sample the clip between frames so fast arcs stay smooth, not faceted.
    for (const q of this.trail) q.age += sdt;
    this.trail = this.trail.filter((q) => q.age < TRAIL_LIFE);
    if (this.rig.trail && sdt > 0 && (hot || inHot(this.prevT))) {
      const tb = this.rig.trail;
      const S = 6;
      for (let k = 1; k <= S; k++) {
        const tk = this.prevT + ((t - this.prevT) * k) / S;
        if (!inHot(tk)) continue;
        const ss = solve(this.rig, this.poseAt(c, tk, ctx));
        const xf = (ctx.floor ? this.floorClamp(ss.root, ss.local, ss.scale, ss.world).world : ss.world)[tb.bone];
        this.trail.unshift({ base: toWorld(xf, tb.base), tip: toWorld(xf, tb.tip), age: ((S - k) / S) * sdt });
      }
      if (this.trail.length > 40) this.trail.length = 40;
    }
    // event markers crossed since last frame
    const events: string[] = [];
    for (const [name, at] of Object.entries(clipEvents(c))) {
      if ((this.firstFrame && at >= this.startAt && at <= t) || (at > this.prevT && at <= t)) events.push(name);
    }
    let moveDelta = 0;
    if (c.move) {
      const [a, b] = c.move.window;
      const d = (x: number) => {
        const u = Math.max(0, Math.min(1, (x - a) / (b - a)));
        return c.move!.dist * u * u * (3 - 2 * u);
      };
      moveDelta = this.firstFrame ? d(t) - d(this.startAt) : d(t) - d(this.prevT);
    }
    this.firstFrame = false;
    this.prevT = t;

    if (sdt > 0 && this.last) this.prev = { local: this.last.local, world: this.last.world, root: this.last.root, yaw: this.last.yaw, dt: sdt };
    this.last = {
      clip: this.clip,
      time: t,
      finished,
      root,
      local,
      world,
      hot,
      hitbox,
      hitboxId: hbActive ? c.hitbox!.id : null,
      hitboxStarted,
      trail: this.trail,
      events,
      moveDelta,
      floorContact,
      scale,
      yaw,
      z: s.z,
    };
    return this.last;
  }
}

/** Seconds a smear sample lives. */
export const TRAIL_LIFE = 0.075;


// ---------------------------------------------------------------- palette helpers

function hexToRgb(h: string): [number, number, number] {
  const n = parseInt(h.replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function rgbToHex([r, g, b]: [number, number, number]) {
  return '#' + [r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
}
export function mix(a: string, b: string, u: number) {
  const A = hexToRgb(a);
  const B = hexToRgb(b);
  return rgbToHex([lerp(A[0], B[0], u), lerp(A[1], B[1], u), lerp(A[2], B[2], u)]);
}

/** Far-side limbs: same hues, pushed darker so the near side reads first. */
export function farPalette(p: Palette): Palette {
  return {
    chassis: mix(p.chassis, '#000000', 0.32),
    chassisHi: mix(p.chassisHi, '#000000', 0.3),
    chassisLo: mix(p.chassisLo, '#000000', 0.3),
    trim: mix(p.trim, p.chassisLo, 0.35),
    trimLo: mix(p.trimLo, '#000000', 0.3),
    core: p.core,
  };
}

export function paint(markup: string, p: Palette): string {
  return markup.replace(/\{(chassisHi|chassisLo|chassis|trimLo|trim|core)\}/g, (_, k: keyof Palette) => p[k]);
}

/** SVG filter for neon seams. Use url(#<id>). */
export function glowFilter(id: string, blur = 2.2): string {
  return `<filter id="${id}" x="-50%" y="-50%" width="200%" height="200%" color-interpolation-filters="sRGB">` +
    `<feGaussianBlur in="SourceGraphic" stdDeviation="${blur}" result="b1"/>` +
    `<feGaussianBlur in="SourceGraphic" stdDeviation="${blur * 2.6}" result="b2"/>` +
    `<feMerge><feMergeNode in="b2"/><feMergeNode in="b1"/><feMergeNode in="SourceGraphic"/></feMerge></filter>`;
}

/** Full SVG markup for one part (used for textures and the DOM renderer). */
export function partMarkup(rig: RigDef, bone: BoneDef, hot: boolean, glowId: string): string {
  const part = rig.parts[bone.part!];
  const pal = bone.side === 'b' ? farPalette(rig.palette) : rig.palette;
  const m = hot && part.hot ? part.hot : part;
  return paint(m.base, pal) + (m.seam ? `<g filter="url(#${glowId})">${paint(m.seam, pal)}</g>` : '');
}
