/**
 * DUELIST movement: one continuous procedural clip driven by Locomotion state, plus the dash
 * and air-dash keys. Idle, run start, run, turn-around, stop skid, pivot skid, jump take-off,
 * rise, apex, fall, fast fall, double-jump somersault and landing are all blends of a few
 * held poses weighted by smoothed physics, so no state change ever snaps.
 *
 * Silhouette at speed: the Duelist runs low with the blade trailing flat behind (sword arm
 * back, katana pointing at whoever is chasing), leans hard into acceleration, braces the lead
 * leg to stop, and tucks into a ball at the apex. Every one of those poses reads at 64 px.
 */
import { ClipCtx, ClipDef, Key, Pose, Vec, lerpPose, rotate } from '../rig/core';
import { LocoState, LocoTuning, locoFromVelocity, smooth } from '../rig/locomotion';

const F = (n: number) => n / 60;
const ANKLE = -7;
const HIP = -98;
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
const lerp = (a: number, b: number, u: number) => a + (b - a) * u;

/** Physics this movement set is animated for (px/s at scale 1). The game should use the same numbers. */
export const DUELIST_MOVE_TUNING: LocoTuning = {
  runSpeed: 360,
  stride: [12, 34],
  stance: [0.56, 0.36],
  jumpV: 960,
};

/** Same held guard as duelist.ts GUARD (kept in sync by hand; duplicated to avoid a circular import). */
export const MOVE_GUARD: Pose = {
  root: { x: -2, y: 12 },
  local: {
    pelvis: 2, torso: -9, head: 8,
    arm_f_upper: 22, arm_f_lower: 40, hand_f: -8,
    arm_b_upper: 35, arm_b_lower: 78, hand_b: 10,
  },
  world: { katana: -26, foot_f: 0, foot_b: 0 },
  ik: { leg_f: { x: 24, y: ANKLE }, leg_b: { x: -22, y: ANKLE } },
};

function G(o: Pose): Pose {
  const g = MOVE_GUARD;
  return { root: { ...g.root, ...o.root }, local: { ...g.local, ...o.local }, world: { ...g.world, ...o.world }, ik: { ...g.ik, ...o.ik }, yaw: { ...o.yaw } };
}

/** Add offsets to a pose (angles and root), in place. */
function nudge(p: Pose, d: { root?: { x?: number; y?: number }; local?: Record<string, number>; world?: Record<string, number> }, w = 1) {
  if (w === 0) return p;
  if (d.root) {
    p.root = { ...p.root };
    if (d.root.x) p.root.x = (p.root.x ?? 0) + d.root.x * w;
    if (d.root.y) p.root.y = (p.root.y ?? 0) + d.root.y * w;
  }
  for (const [k, v] of Object.entries(d.local ?? {})) p.local![k] = (p.local![k] ?? 0) + v * w;
  for (const [k, v] of Object.entries(d.world ?? {})) p.world![k] = (p.world![k] ?? 0) + v * w;
  return p;
}

// ------------------------------------------------------------------ ground

const CARRY_ARM = ['arm_f_upper', 'arm_f_lower', 'hand_f'];
/** While the blade travels between guard and the run carry it turns edge-on to the camera,
 *  so it sweeps round at the hip instead of dragging its tip through the floor. */
function carryYaw(p: Pose, c: number) {
  const y = 72 * Math.sin(Math.PI * c);
  if (y > 0.5) p.yaw = { ...p.yaw, katana: y, blade: y };
}
/** Sword arm in the full-speed run (matches runPose at speed 1). */
const RUN_CARRY: Record<string, number> = { arm_f_upper: -46, arm_f_lower: 22, hand_f: 0, katana: -172 };

/** One foot along the stride. p in 0..1: planted for `sf` of the cycle (moving back at ground speed), then swings. */
function stridefoot(p: number, A: number, sf: number, lift: number) {
  if (p < sf) {
    const s = p / sf;
    // flat through the plant, rolls onto the toe for push-off
    return { x: A - 2 * A * s, y: ANKLE, rot: -28 * smooth((s - 0.55) / 0.45) };
  }
  const s = (p - sf) / (1 - sf);
  const e = 0.5 - 0.5 * Math.cos(Math.PI * s);
  // heel kicks up behind first, then the knee drives the foot forward; toe lifts before contact
  const y = ANKLE - lift * Math.sin(Math.PI * Math.pow(s, 0.8));
  const rot = -28 + 44 * smooth(s / 0.75) - 16 * smooth((s - 0.8) / 0.2);
  return { x: -A + 2 * A * e, y, rot };
}

/** Full-speed run: low, leaning hard, blade trailing flat behind. */
function runPose(L: LocoState): Pose {
  const u = clamp(L.speed, 0, 1);
  const sf = L.stance;
  const A = L.stride;
  const lift = lerp(10, 36, u);
  const f = stridefoot(L.phase, A, sf, lift);
  const b = stridefoot((L.phase + 0.5) % 1, A, sf, lift);
  // body is lowest at mid-plant, highest in the flight between steps (two steps per cycle)
  const bob = Math.cos(4 * Math.PI * (L.phase - sf / 2));
  // the free arm drives opposite the near leg; it's the only swinging limb, so the run reads as one rhythm
  const pump = Math.sin(2 * Math.PI * (L.phase - sf * 0.5));
  return {
    root: { x: lerp(2, 8, u), y: lerp(12, 16, u) + lerp(1, 3.5, u) * bob },
    local: {
      pelvis: lerp(-4, -12, u), torso: lerp(-14, -24, u), head: lerp(14, 28, u),
      arm_f_upper: lerp(-24, -46, u), arm_f_lower: lerp(34, 22, u), hand_f: 0,
      arm_b_upper: lerp(30, 0, u) + lerp(14, 46, u) * pump, arm_b_lower: lerp(70, 88, u), hand_b: 0,
    },
    world: { katana: lerp(-120, -172, u), foot_f: f.rot, foot_b: b.rot },
    ik: { leg_f: { x: f.x + 6, y: f.y }, leg_b: { x: b.x + 6, y: b.y } },
    yaw: {},
  };
}

/** Stop skid: lead leg braced far forward, hips dropped back, blade swinging round into guard. */
const BRAKE = G({
  root: { x: -8, y: 26 },
  local: { pelvis: 6, torso: 4, head: -2, arm_f_upper: 30, arm_f_lower: 46, arm_b_upper: -40, arm_b_lower: 60 },
  world: { katana: -70, foot_f: 16, foot_b: -6 },
  ik: { leg_f: { x: 48, y: ANKLE - 2 }, leg_b: { x: -14, y: ANKLE } },
});

/** Pivot skid: already facing the new way, still sliding back; low, leaning into the new direction, trailing foot digging in. */
const PIVOT = G({
  root: { x: 6, y: 30 },
  local: { pelvis: -14, torso: -26, head: 30, arm_f_upper: -50, arm_f_lower: 30, arm_b_upper: 70, arm_b_lower: 50 },
  world: { katana: -160, foot_f: 0, foot_b: 18 },
  ik: { leg_f: { x: 18, y: ANKLE }, leg_b: { x: -50, y: ANKLE - 2 } },
});

/** Jump-squat / landing crouch target. */
const CROUCH = G({
  root: { x: 0, y: 34 },
  local: { pelvis: -6, torso: -20, head: 20, arm_f_upper: 36, arm_f_lower: 30, arm_b_upper: 20, arm_b_lower: 70 },
  world: { katana: -40 },
  ik: { leg_f: { x: 26, y: ANKLE }, leg_b: { x: -24, y: ANKLE } },
});

function groundPose(L: LocoState): Pose {
  // idle -> run: weight by speed, so run start and stop are one continuous change
  const w = smooth(L.speed * 1.8);
  const run = runPose(L);
  let p = w > 0 ? lerpPose(MOVE_GUARD, run, w) : clonePose(MOVE_GUARD);
  // sword arm follows the slower carry channel: the blade is drawn back into the run carry
  // over ~10 frames instead of whipping round with the first step
  const c = smooth(L.carry);
  for (const k of CARRY_ARM) p.local![k] = lerp(MOVE_GUARD.local![k], run.local![k], c);
  p.world!.katana = lerp(MOVE_GUARD.world!.katana, run.world!.katana, c);
  carryYaw(p, c);
  // run-start lean: chest drives forward ahead of the hips while accelerating
  nudge(p, { root: { y: 5, x: 4 }, local: { pelvis: -8, torso: -12, head: 12 } }, L.accel);
  if (L.brake > 0.001) p = lerpPose(p, BRAKE, smooth(L.brake));
  if (L.pivot > 0.001) p = lerpPose(p, PIVOT, smooth(L.pivot));
  if (L.squat > 0.001) p = lerpPose(p, CROUCH, L.squat);
  // landing absorb: drop the hips (feet stay planted, so the knees bend), chest folds over
  if (L.land > 0.001) nudge(p, { root: { y: 22 }, local: { torso: -12, head: 10, arm_f_upper: 10, arm_b_upper: -10 }, world: { katana: -10 } }, L.land);
  return p;
}

// ------------------------------------------------------------------ air

const AIR_RISE: Pose = { // knee driven up, trailing leg long, blade low and ready
  root: { x: 0, y: 0 },
  local: { pelvis: -4, torso: -12, head: 12, arm_f_upper: -30, arm_f_lower: 40, hand_f: 0, arm_b_upper: 80, arm_b_lower: 40, hand_b: 0 },
  world: { katana: -36, foot_f: 20, foot_b: -34 },
  ik: { leg_f: { x: 26, y: HIP + 46 }, leg_b: { x: -16, y: HIP + 84 } },
  yaw: {},
};
const AIR_APEX: Pose = { // compact tuck: the hang time reads as a ball, blade held forward clear of the legs
  root: { x: 0, y: -4 },
  local: { pelvis: -8, torso: -20, head: 20, arm_f_upper: -6, arm_f_lower: 70, hand_f: 0, arm_b_upper: 60, arm_b_lower: 90, hand_b: 0 },
  world: { katana: -30, foot_f: 10, foot_b: -10 },
  ik: { leg_f: { x: 24, y: HIP + 44 }, leg_b: { x: 4, y: HIP + 50 } },
  yaw: {},
};
const AIR_FALL: Pose = { // legs reach for the floor, blade comes forward into a ready line
  root: { x: 0, y: 0 },
  local: { pelvis: 0, torso: -6, head: 8, arm_f_upper: 40, arm_f_lower: 30, hand_f: -6, arm_b_upper: -36, arm_b_lower: 40, hand_b: 0 },
  world: { katana: -40, foot_f: 6, foot_b: -10 },
  ik: { leg_f: { x: 16, y: HIP + 82 }, leg_b: { x: -16, y: HIP + 80 } },
  yaw: {},
};
const AIR_DIVE: Pose = { // fast fall: streamlined, legs together, blade pointing down at the floor
  root: { x: 0, y: 0 },
  local: { pelvis: 2, torso: 0, head: 4, arm_f_upper: 18, arm_f_lower: 10, hand_f: 0, arm_b_upper: 150, arm_b_lower: 20, hand_b: 0 },
  world: { katana: -96, foot_f: -30, foot_b: -36 },
  ik: { leg_f: { x: 8, y: HIP + 90 }, leg_b: { x: -4, y: HIP + 90 } },
  yaw: {},
};
const AIR_PUSH: Pose = { // take-off: legs still extending from the push, toes pointed, chest up
  root: { x: 0, y: 0 },
  local: { pelvis: -6, torso: -10, head: 10, arm_f_upper: -40, arm_f_lower: 30, hand_f: 0, arm_b_upper: 120, arm_b_lower: 30, hand_b: 0 },
  world: { katana: -40, foot_f: -40, foot_b: -50 },
  ik: { leg_f: { x: 10, y: HIP + 90 }, leg_b: { x: -10, y: HIP + 90 } },
  yaw: {},
};

/** Rotate a pose rigidly about the pelvis (somersault), keeping IK targets attached to the body. */
function spin(p: Pose, deg: number): Pose {
  if (!deg) return p;
  const cx = p.root?.x ?? 0;
  const cy = -100 + (p.root?.y ?? 0);
  const ik: Pose['ik'] = {};
  for (const [n, t] of Object.entries(p.ik ?? {})) {
    if (t.bone || t.x === undefined || t.y === undefined) { ik[n] = t; continue; }
    const r: Vec = rotate([t.x - cx, t.y - cy], deg);
    ik[n] = { ...t, x: cx + r[0], y: cy + r[1] };
  }
  const world: Record<string, number> = {};
  for (const [k, v] of Object.entries(p.world ?? {})) world[k] = v + deg;
  return { ...p, local: { ...p.local, pelvis: (p.local?.pelvis ?? 0) + deg }, world, ik };
}

function airPose(L: LocoState): Pose {
  const k = L.rise;
  let p = k >= 0 ? lerpPose(AIR_APEX, AIR_RISE, smooth((k - 0.12) / 0.6)) : lerpPose(AIR_APEX, AIR_FALL, smooth((-k - 0.12) / 0.55));
  if (L.takeoff > 0.001) p = lerpPose(p, AIR_PUSH, L.takeoff);
  if (L.fastFall > 0.001) p = lerpPose(p, AIR_DIVE, L.fastFall);
  // drift: lean into the direction of travel, legs trail behind it
  const d = L.drift;
  nudge(p, { local: { torso: -8, head: 6 } }, d);
  if (p.ik?.leg_f?.x !== undefined) p.ik.leg_f = { ...p.ik.leg_f, x: p.ik.leg_f.x! - 8 * d };
  if (p.ik?.leg_b?.x !== undefined) p.ik.leg_b = { ...p.ik.leg_b, x: p.ik.leg_b.x! - 10 * d };
  // running jump: the sword arm stays in the run carry until the drift slows
  const c = smooth(L.carry);
  if (c > 0.001) {
    for (const k of CARRY_ARM) p.local![k] = lerp(p.local![k], RUN_CARRY[k], c);
    p.world!.katana = lerp(p.world!.katana, RUN_CARRY.katana, c);
    carryYaw(p, c);
  }
  if (L.flip > 0) {
    // double jump: forward somersault, fully tucked through the middle, opening out to land the rotation
    const u = L.flip;
    const tuck = Math.sin(Math.PI * Math.min(1, u * 1.15));
    p = lerpPose(p, AIR_APEX, tuck);
    const a = 1 - Math.pow(1 - u, 2.2); // explosive start, decelerates into the finish
    p = spin(p, -360 * a);
  }
  return p;
}

function clonePose(p: Pose): Pose {
  return { root: { ...p.root }, local: { ...p.local }, world: { ...p.world }, ik: { ...p.ik }, yaw: { ...p.yaw } };
}

/** The whole movement set as one pose function. */
export function locoPose(_t: number, ctx: ClipCtx & { loco?: LocoState }): Pose {
  const L = ctx.loco ?? locoFromVelocity(ctx.vx, ctx.vy, DUELIST_MOVE_TUNING, _t);
  const air = smooth(L.air);
  let p: Pose;
  if (air <= 0.001) p = groundPose(L);
  else if (air >= 0.999) p = airPose(L);
  else p = lerpPose(groundPose(L), airPose(L), air);

  // turn-around: the body mirror is instant (input never waits); the blade starts the frame still
  // pointing the old way and sweeps round edge-on in ~8 frames, which reads as the pivot.
  if (L.turn > 0.001) {
    const y = 180 * L.turn + (p.yaw?.katana ?? 0) * (1 - L.turn);
    p.yaw = { ...p.yaw, katana: y, blade: y };
  }
  return p;
}

// ------------------------------------------------------------------ dash

/** Ground dash lunge: hips dropped, chest flat over the lead knee, blade held flat behind (iaido carry). */
export const DASH_POSE = G({
  root: { x: 8, y: 30 },
  local: { pelvis: -14, torso: -32, head: 34, arm_f_upper: -58, arm_f_lower: 24, hand_f: 0, arm_b_upper: 64, arm_b_lower: 56 },
  world: { katana: -176, foot_f: 4, foot_b: -38 },
  ik: { leg_f: { x: 46, y: ANKLE }, leg_b: { x: -46, y: ANKLE - 6 } },
});
const DASH_HOLD = G({ ...DASH_POSE, root: { x: 10, y: 32 }, local: { ...DASH_POSE.local, torso: -34, head: 35 } });
/** Dash exit: rises toward the run so the hand-off to movement is a continuation, not a reset. */
const DASH_EXIT = G({
  root: { x: 6, y: 20 },
  local: { pelvis: -10, torso: -22, head: 24, arm_f_upper: -44, arm_f_lower: 24, hand_f: 0, arm_b_upper: 40, arm_b_lower: 70 },
  world: { katana: -168, foot_f: 0, foot_b: -20 },
  ik: { leg_f: { x: 30, y: ANKLE }, leg_b: { x: -30, y: ANKLE } },
});

/** 14 frames. No anticipation: the first frame is already moving (input is never delayed). */
export const DASH_KEYS: Key[] = [
  { t: 0, still: true, pose: MOVE_GUARD },
  { t: F(3), pose: G({ ...DASH_POSE, local: { ...DASH_POSE.local, arm_f_upper: -20, arm_f_lower: 30 }, world: { ...DASH_POSE.world, katana: -90 }, yaw: { katana: 70, blade: 70 } }) },
  { t: F(10), still: true, pose: DASH_HOLD },
  { t: F(14), still: true, pose: DASH_EXIT },
];

/** Air dash: body stretched flat along the dash line, legs trailing, blade flat behind. */
const AIRDASH_POSE: Pose = {
  root: { x: 0, y: -16 },
  local: { pelvis: -62, torso: -18, head: 66, arm_f_upper: -62, arm_f_lower: 16, hand_f: 0, arm_b_upper: 100, arm_b_lower: 30, hand_b: 0 },
  world: { katana: -178, foot_f: -70, foot_b: -76 },
  ik: { leg_f: { x: -30, y: HIP + 66 }, leg_b: { x: -48, y: HIP + 58 } },
  yaw: {},
};
export const AIRDASH_KEYS: Key[] = [
  { t: 0, still: true, pose: AIR_APEX },
  { t: F(3), pose: { ...AIRDASH_POSE, local: { ...AIRDASH_POSE.local, arm_f_upper: -30 }, world: { ...AIRDASH_POSE.world, katana: -100 }, yaw: { katana: 70, blade: 70 } } },
  { t: F(10), still: true, pose: { ...AIRDASH_POSE, local: { ...AIRDASH_POSE.local, pelvis: -64 } } },
  // exit keeps the blade carried back: the dash momentum is still there, and Locomotion's carry takes over
  { t: F(14), still: true, pose: { ...AIR_APEX, local: { ...AIR_APEX.local, ...RUN_CARRY }, world: { ...AIR_APEX.world, katana: RUN_CARRY.katana } } },
];

const LOCO = (blendIn: number): ClipDef => ({ duration: 1, loop: true, pose: locoPose, blendIn });

/**
 * Movement clips. `move` is the one to play for all free movement; `idle`, `run`, `jump` and
 * `land` are aliases of it (same pose function) so older code that switches between them never
 * crossfades between different poses. blendIn only matters coming out of an attack.
 */
export const DUELIST_MOVE_CLIPS: Record<string, ClipDef> = {
  move: LOCO(0.12),
  idle: LOCO(0.12),
  run: LOCO(0.12),
  jump: LOCO(0.1),
  land: LOCO(0.06),
  airDash: { duration: F(14), loop: false, keys: AIRDASH_KEYS, routes: { light: 'jumpLight', heavy: 'jumpHeavy' },
    events: { ComboWindowOpen: 0, ComboCancel: F(4), ComboWindowClose: F(14) } },
};

/** Ground/air dash physics the poses are timed for (frames at 60 fps, px/s at scale 1). */
export const DUELIST_DASH = { frames: 11, speed: 800, airFrames: 11, airSpeed: 690, cooldown: F(20) };
