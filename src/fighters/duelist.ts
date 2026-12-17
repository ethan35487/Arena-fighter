/**
 * DUELIST: cyber-ninja swordsman. Archetype: mid-range, fast, precise.
 * Palette: slate chassis / hot pink-red neon / white core.
 */
import { ClipDef, ClipCtx, Key, Pose, RigDef, keyed, lerpPose } from '../rig/core';
import { DUELIST_MOVE_CLIPS, DASH_KEYS } from './duelistMovement';

// ------------------------------------------------------------------ palette
export const DUELIST_PALETTE = {
  chassis: '#2F3B4D', // slate blue-grey armour
  chassisHi: '#4A5970', // plate highlights (shade of chassis)
  chassisLo: '#19202B', // joints, gaps, visor glass (shade of chassis)
  trim: '#FF2E63', // hot pink-red neon
  trimLo: '#6E1530', // sash + gi wrap cloth (shade of trim)
  core: '#FFFFFF', // active blade, hitboxes
};

// ------------------------------------------------------------------ markup helpers
const body = (d: string, fill = '{chassis}') =>
  `<path d="${d}" fill="${fill}" stroke="{chassisLo}" stroke-width="1.2" stroke-linejoin="round"/>`;
const line = (d: string, color = '{chassisLo}', w = 1.2) =>
  `<path d="${d}" fill="none" stroke="${color}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
/** Neon seams and blade lines are drawn this much heavier than the first pass so the trim reads on a small screen
 *  (visibility pass, 10 Dec). Shapes and bone positions are untouched, so hitboxes and frame data don't move. */
const SEAM_BOLD = 1.5;
const seam = (d: string, w = 2) =>
  `<path d="${d}" fill="none" stroke="{trim}" stroke-width="${w * SEAM_BOLD}" stroke-linecap="round" stroke-linejoin="round"/>`;

// ------------------------------------------------------------------ parts (local space, pivot at 0,0)
const parts: RigDef['parts'] = {
  helmet: {
    box: [-16, -42, 36, 44],
    base:
      body('M -4.5 1 L 4.5 1 L 4 -9 L -4 -9 Z', '{chassisLo}') + // neck
      body('M -14 -20 Q -15 -39 2 -39 Q 18.5 -39 18 -22 Q 18 -11 11 -6 L -7 -6 Q -14 -10 -14 -20 Z') + // dome
      body('M 5 -30 Q 17 -31 18 -21 Q 17.5 -13 10.5 -9.5 L 6.5 -17 Z', '{chassisLo}') + // visor glass
      line('M -9 -32 Q -1 -37.5 8 -35.5', '{chassisHi}', 1.6) + // gloss
      line('M -12 -15 L 3 -13', '{chassisLo}', 1),
    seam: seam('M 5 -30 Q 17 -31 18 -21 Q 17.5 -13 10.5 -9.5') + seam('M 10.5 -9.5 L 4 1', 1.6),
  },
  torso: {
    box: [-20, -60, 40, 64],
    base:
      body('M -12 2 L 12 2 L 16 -30 Q 17 -49 9 -57 L -10 -57 Q -18 -47 -16.5 -26 Z') + // gi body
      body('M 3 -51 Q 16.5 -47 15.5 -30 L 5 -27 Z', '{chassisHi}') + // chest plate
      body('M -10 -57 Q -2 -50 6 -36 Q 10 -20 10 2 L 5 2 Q 4 -22 -1 -38 Q -6 -49 -14 -52 Z', '{trimLo}') + // wrap
      line('M -14 -14 L 12 -16') +
      line('M -15 -26 L 14 -28'),
    seam: seam('M -10 -57 Q -2 -50 6 -36 Q 10 -20 10 2') + seam('M 1 -57 Q 12 -48 15 -32', 1.6),
  },
  pelvis: {
    box: [-18, -12, 36, 26],
    base:
      body('M -14 -4 L 14 -4 L 16 10 L -16 10 Z') + // trouser top
      body('M -14.5 -10 L 14.5 -10 L 15.5 -1 L -15.5 -1 Z', '{trimLo}') + // sash band
      body('M 9 -9 L 16 -11 L 17 -2 L 10 -1 Z', '{trimLo}'), // knot
    seam: seam('M -15.5 -1 L 15.5 -1', 1.4),
  },
  sash: {
    box: [-6, -2, 20, 36],
    base:
      body('M -2.5 0 L 2.5 0 L 4.5 30 L -0.5 31 Z', '{trimLo}') +
      body('M 1 0 L 5.5 0 L 10 24 L 5.5 25 Z', '{trimLo}'),
  },
  scabbard: {
    box: [-62, -7, 72, 14],
    base: body('M 6 -3.4 L -54 -3.4 Q -58 0 -54 3.4 L 6 3.4 Z', '{chassisHi}') + line('M 2 -3.4 L 2 3.4 M -20 -3.4 L -20 3.4', '{chassisLo}', 1.4),
    seam: seam('M -48 -3.4 L -54 -3.4 Q -58 0 -54 3.4 L -48 3.4', 1.6),
  },
  thigh: {
    box: [-21, -8, 42, 62],
    base:
      body('M -12.5 -5 Q -19 20 -13 41 L -9 50 L 9 50 L 15 35 Q 19.5 12 12.5 -5 Z') + // baggy trouser plate
      body('M 4 4 Q 13 16 11 36 L 4 38 Q 7 20 0 8 Z', '{chassisHi}') + // front panel
      line('M -12 23 L 14 20') +
      line('M -12 36 L 12 35'),
    seam: seam('M 6.5 5 Q 14.5 20 11 38'),
  },
  shin: {
    box: [-14, -14, 28, 62],
    base:
      body('M -7 0 Q -11 14 -7.5 30 L -5.5 44 L 6 44 L 7.5 20 L 8 0 Z') + // greave
      body('M 2 6 L 8 6 L 6.5 34 L 2.5 34 Z', '{chassisHi}') +
      body('M -9 -1 A 10 10 0 1 1 11 -1 A 10 10 0 1 1 -9 -1 Z') + // knee guard
      body('M -3 -1 A 4 4 0 1 1 5 -1 A 4 4 0 1 1 -3 -1 Z', '{chassisLo}'),
    seam:
      seam('M 4 -10 A 10 10 0 0 1 9 7') + // knee ring (front half)
      seam('M 7 12 L 5.5 34') +
      seam('M -6.5 38 L 6 38', 1.6),
  },
  foot: {
    box: [-11, -6, 32, 18],
    base:
      body('M -7 -2 L 5 -2 Q 13 0 17 3.5 L 18 6 L -8 6 Z') +
      line('M 4 1 L 9 5') +
      `<rect x="-8.5" y="5.5" width="27" height="3" rx="1.2" fill="{chassisLo}"/>`,
    seam: `<rect x="-8.5" y="6.2" width="27" height="${2.2 * SEAM_BOLD}" rx="1.6" fill="{trim}"/>`, // glowing sole
  },
  upperArm: {
    box: [-14, -14, 28, 52],
    base:
      body('M -5.5 4 L 5.5 4 L 5 34 L -5 34 Z') +
      body('M -10.5 -6 Q 0 -13 10.5 -4 Q 11.5 6 6 11 L -8 11 Q -12.5 4 -10.5 -6 Z', '{chassisHi}') + // pauldron
      line('M -6 22 L 5.5 22'),
    seam: seam('M -8 11 L 6 11 Q 11.5 6 10.5 -4', 1.8),
  },
  forearm: {
    box: [-10, -8, 20, 44],
    base:
      body('M -4.5 -5 A 5 5 0 1 1 5.5 -1 L 6 22 L 4 31 L -4 31 L -6 22 L -5.5 -1 Z') +
      body('M -5 -4 A 4.6 4.6 0 1 1 4.5 -4 A 4.6 4.6 0 1 1 -5 -4 Z', '{chassisLo}'), // elbow joint
    seam: seam('M 5 6 L 5.2 22', 1.8) + seam('M -4.5 27 L 4.6 27', 1.5),
  },
  hand: {
    box: [-9, -4, 18, 18],
    base: body('M -5 -1 L 5 -1 L 6.5 8 Q 3 11.5 -4 10.5 L -6 6 Z', '{chassisHi}') + line('M -3 4 L 5 4'),
  },
  katana: {
    box: [-20, -9, 36, 18],
    base:
      body('M -16 -2.6 L 10 -2.6 L 10 2.6 L -16 2.6 Z', '{chassisLo}') + // grip
      line('M -12 -2.6 L -9 2.6 M -7 -2.6 L -4 2.6 M -2 -2.6 L 1 2.6 M 3 -2.6 L 6 2.6', '{trimLo}', 1.2) + // wrap
      body('M 10 -6.5 L 13.5 -6.5 L 13.5 6.5 L 10 6.5 Z', '{chassisHi}'), // tsuba
    seam: seam('M -17 -2.4 L -17 2.4', 1.6) + seam('M 13.5 -6.5 L 13.5 6.5', 1.4),
  },
  blade: {
    box: [8, -9, 104, 18],
    base: body('M 13.5 -2.4 L 92 -3 Q 101 -2.2 105 1.6 L 13.5 1.8 Z', '{chassisHi}'),
    seam: seam('M 14 1.8 L 105 1.6', 1.3),
    hot: {
      base: `<path d="M 13.5 -2.6 L 92 -3.2 Q 101 -2.4 105.5 1.7 L 13.5 2 Z" fill="{core}"/>`,
      seam:
        `<path d="M 13.5 -2.6 L 92 -3.2 Q 101 -2.4 105.5 1.7 L 13.5 2 Z" fill="none" stroke="{trim}" stroke-width="${2.2 * SEAM_BOLD}" stroke-linejoin="round"/>` +
        `<path d="M 15 0 L 100 -0.4" stroke="{core}" stroke-width="${2 * SEAM_BOLD}" stroke-linecap="round"/>`,
    },
  },
};

// ------------------------------------------------------------------ skeleton
// Rest heights: hip y=-98, knee -50, ankle -7, shoulder -152, neck -160 (top of helmet ~ -199).
export const DUELIST_RIG: RigDef = {
  name: 'duelist',
  palette: DUELIST_PALETTE,
  bones: [
    { id: 'root', parent: null, pivot: [0, 0] },
    { id: 'pelvis', parent: 'root', pivot: [0, -100], part: 'pelvis', z: 40 },
    { id: 'leg_b_upper', parent: 'pelvis', pivot: [-3, 2], part: 'thigh', z: 20, side: 'b' },
    { id: 'leg_b_lower', parent: 'leg_b_upper', pivot: [0, 48], part: 'shin', z: 21, side: 'b' },
    { id: 'foot_b', parent: 'leg_b_lower', pivot: [0, 43], part: 'foot', z: 22, side: 'b' },
    { id: 'leg_f_upper', parent: 'pelvis', pivot: [3, 2], part: 'thigh', z: 70 },
    { id: 'leg_f_lower', parent: 'leg_f_upper', pivot: [0, 48], part: 'shin', z: 71 },
    { id: 'foot_f', parent: 'leg_f_lower', pivot: [0, 43], part: 'foot', z: 72 },
    { id: 'sash_tail', parent: 'pelvis', pivot: [13, -3], part: 'sash', z: 75 },
    { id: 'torso', parent: 'pelvis', pivot: [0, -4], part: 'torso', z: 50 },
    { id: 'head', parent: 'torso', pivot: [4, -56], part: 'helmet', z: 60 },
    { id: 'arm_f_upper', parent: 'torso', pivot: [2, -48], part: 'upperArm', z: 84 },
    { id: 'arm_f_lower', parent: 'arm_f_upper', pivot: [0, 34], part: 'forearm', z: 85 },
    { id: 'hand_f', parent: 'arm_f_lower', pivot: [0, 31], part: 'hand', z: 88 },
    { id: 'katana', parent: 'hand_f', pivot: [0, 5], part: 'katana', z: 82 },
    { id: 'blade', parent: 'katana', pivot: [0, 0], part: 'blade', z: 81 },
    { id: 'arm_b_upper', parent: 'torso', pivot: [-3, -48], part: 'upperArm', z: 10, side: 'b' },
    { id: 'arm_b_lower', parent: 'arm_b_upper', pivot: [0, 34], part: 'forearm', z: 11, side: 'b' },
    { id: 'hand_b', parent: 'arm_b_lower', pivot: [0, 31], part: 'hand', z: 12, side: 'b' },
  ],
  parts,
  ik: {
    leg_f: { upper: 'leg_f_upper', lower: 'leg_f_lower', end: 'foot_f', bend: 1 },
    leg_b: { upper: 'leg_b_upper', lower: 'leg_b_lower', end: 'foot_b', bend: 1 },
    arm_b: { upper: 'arm_b_upper', lower: 'arm_b_lower', end: 'hand_b', bend: -1 },
  },
  hitboxes: {
    blade: { bone: 'blade', poly: [[12, -7], [110, -7], [110, 7], [12, 7]] },
    pommel: { bone: 'katana', poly: [[-30, -9], [-6, -9], [-6, 9], [-30, 9]] }, // H→L pommel strike
  },
  hurtbox: { x: -18, y: -196, w: 38, h: 196 },
  trail: { bone: 'blade', base: [24, 0], tip: [105, 0] },
};

// ------------------------------------------------------------------ clips
// Animation rule: every motion has a reason. No idle sway, no random jitter.
// Attacks = anticipation (still) -> strike (accelerates through contact) -> follow-through (still) -> recovery.
const ANKLE = -7; // ankle height above ground when the foot is flat

/** Low guard (gedan): katana low and forward, weight centred. Held still. */
const GUARD: Pose = {
  root: { x: -2, y: 12 },
  local: {
    pelvis: 2, torso: -9, head: 8,
    arm_f_upper: 22, arm_f_lower: 40, hand_f: -8,
    arm_b_upper: 35, arm_b_lower: 78, hand_b: 10,
  },
  world: { katana: -26, foot_f: 0, foot_b: 0 },
  ik: { leg_f: { x: 24, y: ANKLE }, leg_b: { x: -22, y: ANKLE } },
};

/** GUARD with overrides (shallow-merged per section). */
function P(o: Pose): Pose {
  return {
    root: { ...GUARD.root, ...o.root },
    local: { ...GUARD.local, ...o.local },
    world: { ...GUARD.world, ...o.world },
    ik: { ...GUARD.ik, ...o.ik },
    yaw: { katana: 0, blade: 0, ...o.yaw },
    z: o.z,
  };
}

function run(t: number): Pose {
  const p = (2 * Math.PI * t) / 0.56;
  const foot = (ph: number) => {
    const lift = Math.max(0, Math.cos(ph));
    return { x: 6 + 30 * Math.sin(ph), y: ANKLE - 20 * lift * lift, rot: 18 * Math.cos(ph) - 4 };
  };
  const f = foot(p);
  const bk = foot(p + Math.PI);
  return {
    root: { x: 4, y: 10 - 2 * Math.abs(Math.sin(p)) }, // rises only on push-off
    local: {
      pelvis: -6, torso: -18, head: 16,
      arm_f_upper: -30, arm_f_lower: 28, hand_f: 0, // sword arm held back, steady
      arm_b_upper: 32 * Math.sin(p), arm_b_lower: 80, hand_b: 0,
    },
    world: { katana: -166, foot_f: f.rot, foot_b: bk.rot },
    ik: { leg_f: { x: f.x, y: f.y }, leg_b: { x: bk.x, y: bk.y } },
  };
}

/** Airborne pose driven by vertical velocity: tuck while rising, reach for the floor while falling. */
function air(vy: number): Pose {
  const k = Math.max(-1, Math.min(1, -vy / 500)); // +1 rising fast, -1 falling fast
  const u = (k + 1) / 2;
  const s = u * u * (3 - 2 * u); // smoothstep: no sudden flip at the apex
  const hipY = -98;
  const rise: Pose = {
    root: { x: 0, y: -2 },
    local: { pelvis: -4, torso: -14, head: 14, arm_f_upper: -14, arm_f_lower: 64, hand_f: 0, arm_b_upper: 100, arm_b_lower: 40, hand_b: 0 },
    world: { katana: 158, foot_f: 24, foot_b: -30 },
    ik: { leg_f: { x: 24, y: hipY + 44 }, leg_b: { x: -16, y: hipY + 70 } },
  };
  const fall: Pose = {
    root: { x: 0, y: 0 },
    local: { pelvis: 0, torso: -6, head: 8, arm_f_upper: 50, arm_f_lower: 24, hand_f: -6, arm_b_upper: -30, arm_b_lower: 40, hand_b: 0 },
    world: { katana: -30, foot_f: 6, foot_b: -8 },
    ik: { leg_f: { x: 16, y: hipY + 84 }, leg_b: { x: -14, y: hipY + 82 } },
  };
  return lerpPose(fall, rise, s);
}

/** Landing: absorb into a crouch, rise back into guard. */
const land = keyed([
  { t: 0, still: false, pose: P({ root: { y: 22 }, local: { torso: -16, head: 14, arm_f_upper: 34, arm_b_upper: 20 }, ik: { leg_f: { x: 20, y: ANKLE }, leg_b: { x: -20, y: ANKLE } } }) },
  { t: 0.05, still: true, pose: P({ root: { y: 26 }, local: { torso: -18, head: 16, arm_f_upper: 30, arm_b_upper: 18 }, ik: { leg_f: { x: 22, y: ANKLE }, leg_b: { x: -21, y: ANKLE } } }) },
  { t: 0.22, still: true, pose: GUARD },
]);

// ================================================================== MOVESET (60 fps)
// Authored in frames. F(n) = n frames in seconds.
// Beat structure for every attack: entry (current pose) -> WINDUP held still (the telegraph)
// -> strike accelerates through CONTACT -> FOLLOW-THROUGH stops dead -> RECOVERY to guard.
const F = (n: number) => n / 60;
const GRIP = { bone: 'katana', offset: [-11, 0] as [number, number] }; // back hand on the grip
const POMMEL = { bone: 'katana', offset: [-15, 0] as [number, number] };
const IN_GUARD = { leg_f: { x: 24, y: ANKLE }, leg_b: { x: -22, y: ANKLE } };

/** Held block: blade upright in front of the face, two hands, wide base. */
const BLOCK: Pose = P({
  root: { x: -4, y: 16 },
  local: { torso: -4, head: 6, arm_f_upper: 70, arm_f_lower: 75, hand_f: 0 },
  world: { katana: 78 },
  ik: { leg_f: { x: 26, y: ANKLE }, leg_b: { x: -26, y: ANKLE }, arm_b: { ...GRIP } },
});

const AIR = air(0);
/** AIR with overrides. */
function A(o: Pose): Pose {
  return {
    root: { ...AIR.root, ...o.root },
    local: { ...AIR.local, ...o.local },
    world: { ...AIR.world, ...o.world },
    ik: { ...AIR.ik, ...o.ik },
    yaw: { katana: 0, blade: 0, ...o.yaw },
    z: o.z,
  };
}
const HIP = -98;

// ------------------------------------------------------------------ light chain
const YAW = (deg: number) => ({ katana: deg, blade: deg });
/** Sword arm drawn behind the torso (body turned away). */
const BEHIND = { arm_f_upper: 30, arm_f_lower: 31, hand_f: 33, katana: 32, blade: 31.5 };

const L1: Key[] = [ // draw cut: blade drawn from behind the hip, swept forward under the body and out level at the waist
  { t: 0, still: true, pose: GUARD },
  { t: F(6), still: true, pose: P({ root: { x: -5, y: 17 }, local: { pelvis: 2, torso: -4, head: 4, arm_f_upper: -34, arm_f_lower: 18, hand_f: 0, arm_b_upper: 50, arm_b_lower: 70 }, world: { katana: -152 }, ik: { leg_f: { x: 24, y: ANKLE }, leg_b: { x: -24, y: ANKLE } } }) },
  { t: F(8), pose: P({ root: { x: 0, y: 16 }, local: { torso: -10, head: 8, arm_f_upper: 18, arm_f_lower: 70, hand_f: 0, arm_b_upper: 20, arm_b_lower: 60 }, world: { katana: -96 }, ik: { leg_f: { x: 28, y: ANKLE } } }) },
  { t: F(10), pose: P({ root: { x: 6, y: 14 }, local: { torso: -18, head: 14, arm_f_upper: 62, arm_f_lower: 30, hand_f: 0, arm_b_upper: -10, arm_b_lower: 55 }, world: { katana: -36 }, ik: { leg_f: { x: 30, y: ANKLE } } }) },
  { t: F(12.5), still: true, pose: P({ root: { x: 9, y: 13 }, local: { torso: -22, head: 18, arm_f_upper: 84, arm_f_lower: 4, hand_f: 0, arm_b_upper: -34, arm_b_lower: 45 }, world: { katana: 10 }, ik: { leg_f: { x: 31, y: ANKLE } } }) },
  { t: F(24), still: true, pose: GUARD },
];

const L2: Key[] = [ // descending diagonal (kesa): sword rolled over, raised past the front shoulder, cut down through
  { t: 0, still: true, pose: GUARD },
  { t: F(5), still: true, pose: P({ root: { x: 0, y: 11 }, local: { torso: -3, head: 3, arm_f_upper: 122, arm_f_lower: 70, hand_f: 0, arm_b_upper: 55, arm_b_lower: 65 }, world: { katana: -52 }, yaw: YAW(180) }) },
  { t: F(8.5), pose: P({ root: { x: 6, y: 14 }, local: { torso: -22, head: 18, arm_f_upper: 70, arm_f_lower: 10, hand_f: 0, arm_b_upper: 0, arm_b_lower: 50 }, world: { katana: -200 }, yaw: YAW(180), ik: { leg_f: { x: 30, y: ANKLE } } }) },
  { t: F(13), still: true, pose: P({ root: { x: 7, y: 16 }, local: { torso: -26, head: 22, arm_f_upper: 25, arm_f_lower: 0, hand_f: 0, arm_b_upper: -30, arm_b_lower: 40 }, world: { katana: -290 }, yaw: YAW(180), ik: { leg_f: { x: 32, y: ANKLE } } }) },
  { t: F(25), still: true, pose: P({ world: { katana: -386 }, yaw: YAW(0) }) },
];

const L3: Key[] = [ // finisher: stepping thrust; the blade starts angled toward camera and extends to full length
  { t: 0, still: true, pose: GUARD },
  { t: F(8), still: true, pose: P({ root: { x: -6, y: 16 }, local: { torso: -2, head: 4, arm_f_upper: -40, arm_f_lower: 85, hand_f: 0, arm_b_upper: 40, arm_b_lower: 60 }, world: { katana: 4 }, yaw: YAW(40), ik: { leg_f: { x: 22, y: ANKLE }, leg_b: { x: -26, y: ANKLE } } }) },
  { t: F(11), pose: P({ root: { x: 6, y: 18 }, local: { torso: -26, head: 22, arm_f_upper: 86, arm_f_lower: 2, hand_f: 0, arm_b_upper: -30, arm_b_lower: 25 }, world: { katana: 2 }, yaw: YAW(0), ik: { leg_f: { x: 46, y: ANKLE }, leg_b: { x: -24, y: ANKLE } } }) },
  { t: F(15), still: true, pose: P({ root: { x: 8, y: 19 }, local: { torso: -28, head: 24, arm_f_upper: 88, arm_f_lower: 0, hand_f: 0, arm_b_upper: -40, arm_b_lower: 20 }, world: { katana: -2 }, yaw: YAW(0), ik: { leg_f: { x: 48, y: ANKLE }, leg_b: { x: -24, y: ANKLE } } }) },
  { t: F(32), still: true, pose: GUARD },
];

// ------------------------------------------------------------------ heavies
const HEAVY: Key[] = [ // two-handed overhead chop
  { t: 0, still: true, pose: GUARD },
  { t: F(14), pose: P({ root: { x: -6, y: 8 }, local: { pelvis: 4, torso: 1, head: 0, arm_f_upper: 138, arm_f_lower: 52, hand_f: 0 }, world: { katana: 150 }, ik: { leg_f: { x: 20, y: ANKLE }, leg_b: { x: -24, y: ANKLE }, arm_b: { ...GRIP } } }) },
  { t: F(18), still: true, pose: P({ root: { x: -8, y: 7 }, local: { pelvis: 5, torso: 3, head: -2, arm_f_upper: 146, arm_f_lower: 56, hand_f: 0 }, world: { katana: 160 }, ik: { leg_f: { x: 20, y: ANKLE }, leg_b: { x: -24, y: ANKLE }, arm_b: { ...GRIP } } }) },
  { t: F(21.5), pose: P({ root: { x: 4, y: 18 }, local: { pelvis: -4, torso: -22, head: 18, arm_f_upper: 96, arm_f_lower: 8, hand_f: 0 }, world: { katana: 12 }, ik: { leg_f: { x: 44, y: ANKLE }, leg_b: { x: -21, y: ANKLE }, arm_b: { ...GRIP } } }) },
  { t: F(26.5), still: true, pose: P({ root: { x: 7, y: 24 }, local: { pelvis: -7, torso: -32, head: 25, arm_f_upper: 56, arm_f_lower: 0, hand_f: 0 }, world: { katana: -60, foot_b: -4 }, ik: { leg_f: { x: 48, y: ANKLE }, leg_b: { x: -20, y: ANKLE }, arm_b: { ...GRIP } } }) },
  { t: F(43), still: true, pose: GUARD },
];

const L1H: Key[] = [ // rising launcher: deep crouch, blade dragged low behind, explodes upward
  { t: 0, still: true, pose: GUARD },
  // hands lift as the blade swings under, so it passes over the floor instead of through it
  { t: F(5.5), pose: P({ root: { x: -2, y: 16 }, local: { torso: -12, head: 10, arm_f_upper: 40, arm_f_lower: 112, hand_f: 0 }, world: { katana: -94 }, ik: { leg_f: { x: 26, y: ANKLE }, leg_b: { x: -26, y: ANKLE }, arm_b: { ...GRIP } } }) },
  { t: F(11), pose: P({ root: { x: -4, y: 30 }, local: { torso: -20, head: 18, arm_f_upper: -30, arm_f_lower: 20, hand_f: 0 }, world: { katana: -165 }, ik: { leg_f: { x: 26, y: ANKLE }, leg_b: { x: -26, y: ANKLE }, arm_b: { ...GRIP } } }) },
  { t: F(15), still: true, pose: P({ root: { x: -5, y: 32 }, local: { torso: -22, head: 20, arm_f_upper: -34, arm_f_lower: 18, hand_f: 0 }, world: { katana: -170 }, ik: { leg_f: { x: 26, y: ANKLE }, leg_b: { x: -26, y: ANKLE }, arm_b: { ...GRIP } } }) },
  { t: F(18), pose: P({ root: { x: 6, y: 6 }, local: { torso: -10, head: 8, arm_f_upper: 110, arm_f_lower: 10, hand_f: 0 }, world: { katana: 60 }, ik: { leg_f: { x: 30, y: ANKLE }, leg_b: { x: -20, y: ANKLE }, arm_b: { ...GRIP } } }) },
  { t: F(22), still: true, pose: P({ root: { x: 8, y: -2 }, local: { torso: -4, head: 4, arm_f_upper: 165, arm_f_lower: 15, hand_f: 0 }, world: { katana: 100, foot_b: -22 }, ik: { leg_f: { x: 30, y: ANKLE }, leg_b: { x: -18, y: ANKLE - 4 }, arm_b: { ...GRIP } } }) },
  { t: F(40), still: true, pose: GUARD },
];

const L2H: Key[] = [ // wheel cleave: two hands wind the blade level behind the shoulders, then wheel it over the top and stop it level in front
  { t: 0, still: true, pose: GUARD },
  { t: F(12), pose: P({ root: { x: -6, y: 14 }, local: { pelvis: 6, torso: 4, head: -2, arm_f_upper: 196, arm_f_lower: 34, hand_f: 0 }, world: { katana: 176 }, ik: { leg_f: { x: 22, y: ANKLE }, leg_b: { x: -28, y: ANKLE }, arm_b: { ...GRIP } } }) },
  { t: F(17), still: true, pose: P({ root: { x: -9, y: 16 }, local: { pelvis: 8, torso: 6, head: -4, arm_f_upper: 204, arm_f_lower: 34, hand_f: 0 }, world: { katana: 184 }, ik: { leg_f: { x: 22, y: ANKLE }, leg_b: { x: -30, y: ANKLE }, arm_b: { ...GRIP } } }) },
  { t: F(19.5), pose: P({ root: { x: -2, y: 14 }, local: { pelvis: 0, torso: -8, head: 6, arm_f_upper: 168, arm_f_lower: 20, hand_f: 0 }, world: { katana: 104 }, ik: { leg_f: { x: 36, y: ANKLE }, leg_b: { x: -26, y: ANKLE }, arm_b: { ...GRIP } } }) },
  { t: F(22), pose: P({ root: { x: 4, y: 16 }, local: { pelvis: -4, torso: -20, head: 16, arm_f_upper: 120, arm_f_lower: 6, hand_f: 0 }, world: { katana: 36 }, ik: { leg_f: { x: 46, y: ANKLE }, leg_b: { x: -22, y: ANKLE }, arm_b: { ...GRIP } } }) },
  { t: F(26), still: true, pose: P({ root: { x: 6, y: 20 }, local: { pelvis: -6, torso: -28, head: 22, arm_f_upper: 104, arm_f_lower: 0, hand_f: 0 }, world: { katana: -4, foot_b: -6 }, ik: { leg_f: { x: 50, y: ANKLE }, leg_b: { x: -20, y: ANKLE }, arm_b: { ...GRIP } } }) },
  { t: F(44), still: true, pose: GUARD },
];

// ------------------------------------------------------------------ 3-deep combo tree (Ethan, 2026-12-04)
// The order of J (light) and K (heavy), up to three presses, picks the move. Depth-3 moves end the string.
// Tree moves are only ever entered from a link, so key 0 is the previous follow-through and the
// startup is authored as the defender sees it from the cancel (no linkStart). Floors: light inputs
// hit at f11 or later (linked L2 at f9), heavy inputs at f16 or later. L→H and L→L→H lost their
// linkStart for the same reason: a linked heavy must still show a heavy-length tell.

const HL: Key[] = [ // H→L pommel strike: hilt pulled to the chest with the blade turned back, pommel driven straight out at face height
  { t: 0, still: true, pose: GUARD },
  { t: F(8), still: true, pose: P({ root: { x: -3, y: 15 }, local: { torso: -4, head: 4, arm_f_upper: 30, arm_f_lower: 104, hand_f: 0, arm_b_upper: 30, arm_b_lower: 90 }, world: { katana: 8 }, yaw: YAW(180), ik: { leg_f: { x: 22, y: ANKLE }, leg_b: { x: -26, y: ANKLE } } }) },
  { t: F(11), pose: P({ root: { x: 7, y: 15 }, local: { torso: -18, head: 14, arm_f_upper: 98, arm_f_lower: 12, hand_f: 0, arm_b_upper: -24, arm_b_lower: 40 }, world: { katana: 4 }, yaw: YAW(180), ik: { leg_f: { x: 38, y: ANKLE }, leg_b: { x: -24, y: ANKLE } } }) },
  { t: F(15), still: true, pose: P({ root: { x: 9, y: 16 }, local: { torso: -20, head: 16, arm_f_upper: 104, arm_f_lower: 4, hand_f: 0, arm_b_upper: -34, arm_b_lower: 36 }, world: { katana: 2 }, yaw: YAW(180), ik: { leg_f: { x: 40, y: ANKLE }, leg_b: { x: -24, y: ANKLE } } }) },
  { t: F(30), still: true, pose: GUARD },
];

const HLL: Key[] = [ // H→L→L iron ram (guard crush): coil low with the hilt at the rear hip and the blade angled up like a wedge, then lunge and drive it two-handed through their guard at chest height
  { t: 0, still: true, pose: GUARD },
  { t: F(8), still: true, pose: P({ root: { x: -15, y: 26 }, local: { pelvis: 8, torso: 16, head: -12, arm_f_upper: -62, arm_f_lower: 104, hand_f: 0 }, world: { katana: 48 }, ik: { leg_f: { x: 28, y: ANKLE }, leg_b: { x: -38, y: ANKLE }, arm_b: { ...GRIP } } }) },
  { t: F(11), pose: P({ root: { x: 8, y: 20 }, local: { pelvis: -4, torso: -20, head: 16, arm_f_upper: 52, arm_f_lower: 40, hand_f: 0 }, world: { katana: 36 }, ik: { leg_f: { x: 46, y: ANKLE }, leg_b: { x: -34, y: ANKLE }, arm_b: { ...GRIP } } }) },
  { t: F(13), pose: P({ root: { x: 16, y: 21 }, local: { pelvis: -6, torso: -30, head: 24, arm_f_upper: 76, arm_f_lower: 12, hand_f: 0 }, world: { katana: 26 }, ik: { leg_f: { x: 54, y: ANKLE }, leg_b: { x: -42, y: ANKLE }, arm_b: { ...GRIP } } }) },
  { t: F(16), still: true, pose: P({ root: { x: 18, y: 22 }, local: { pelvis: -6, torso: -32, head: 26, arm_f_upper: 80, arm_f_lower: 8, hand_f: 0 }, world: { katana: 24 }, ik: { leg_f: { x: 55, y: ANKLE }, leg_b: { x: -44, y: ANKLE }, arm_b: { ...GRIP } } }) },
  { t: F(30), still: true, pose: GUARD },
];

const HLH: Key[] = [ // H→L→H passing moon-cut: blade raised over the head and let fall behind the shoulder, then one wide one-handed wheel over the top as you slide through
  { t: 0, still: true, pose: GUARD },
  { t: F(5), pose: P({ root: { x: -2, y: 14 }, local: { pelvis: 0, torso: -6, head: 4, arm_f_upper: 128, arm_f_lower: 30, hand_f: 0, arm_b_upper: 60, arm_b_lower: 60 }, world: { katana: 76 }, ik: { leg_f: { x: 26, y: ANKLE }, leg_b: { x: -26, y: ANKLE } } }) },
  { t: F(10), pose: P({ root: { x: -6, y: 22 }, local: { pelvis: -4, torso: -12, head: 10, arm_f_upper: 222, arm_f_lower: 8, hand_f: 0, arm_b_upper: 70, arm_b_lower: 50 }, world: { katana: 160 }, ik: { leg_f: { x: 34, y: ANKLE }, leg_b: { x: -30, y: ANKLE } } }) },
  { t: F(16), still: true, pose: P({ root: { x: -8, y: 24 }, local: { pelvis: -4, torso: -10, head: 8, arm_f_upper: 228, arm_f_lower: 8, hand_f: 0, arm_b_upper: 74, arm_b_lower: 50 }, world: { katana: 164 }, ik: { leg_f: { x: 34, y: ANKLE }, leg_b: { x: -30, y: ANKLE } } }) },
  { t: F(19), pose: P({ root: { x: 10, y: 22 }, local: { pelvis: -6, torso: -28, head: 22, arm_f_upper: 96, arm_f_lower: 0, hand_f: 0, arm_b_upper: -50, arm_b_lower: 20 }, world: { katana: 6 }, ik: { leg_f: { x: 54, y: ANKLE }, leg_b: { x: -22, y: ANKLE } } }) },
  { t: F(23), still: true, pose: P({ root: { x: 12, y: 24 }, local: { pelvis: -7, torso: -32, head: 26, arm_f_upper: 50, arm_f_lower: 0, hand_f: 0, arm_b_upper: -60, arm_b_lower: 20 }, world: { katana: -40, foot_b: -10 }, ik: { leg_f: { x: 58, y: ANKLE }, leg_b: { x: -18, y: ANKLE } } }) },
  { t: F(44), still: true, pose: GUARD },
];

const HH: Key[] = [ // H→H rising crescent: blade sunk low past the front foot, then carried up through the front and over the head
  { t: 0, still: true, pose: GUARD },
  { t: F(12), pose: P({ root: { x: 2, y: 18 }, local: { pelvis: -4, torso: -18, head: 16, arm_f_upper: 84, arm_f_lower: 14, hand_f: 0 }, world: { katana: -58 }, ik: { leg_f: { x: 40, y: ANKLE }, leg_b: { x: -24, y: ANKLE }, arm_b: { ...GRIP } } }) },
  { t: F(18), still: true, pose: P({ root: { x: 0, y: 20 }, local: { pelvis: -4, torso: -20, head: 18, arm_f_upper: 82, arm_f_lower: 12, hand_f: 0 }, world: { katana: -62 }, ik: { leg_f: { x: 40, y: ANKLE }, leg_b: { x: -24, y: ANKLE }, arm_b: { ...GRIP } } }) },
  { t: F(22), pose: P({ root: { x: 2, y: 8 }, local: { pelvis: 0, torso: -4, head: 4, arm_f_upper: 140, arm_f_lower: 10, hand_f: 0 }, world: { katana: 70 }, ik: { leg_f: { x: 36, y: ANKLE }, leg_b: { x: -24, y: ANKLE }, arm_b: { ...GRIP } } }) },
  { t: F(27), still: true, pose: P({ root: { x: -2, y: 4 }, local: { pelvis: 4, torso: 12, head: -6, arm_f_upper: 172, arm_f_lower: 22, hand_f: 0 }, world: { katana: 168, foot_f: 10 }, ik: { leg_f: { x: 30, y: ANKLE }, leg_b: { x: -24, y: ANKLE }, arm_b: { ...GRIP } } }) },
  { t: F(46), still: true, pose: P({ world: { katana: 334 } }) }, // keeps turning: the blade falls behind and swings under into guard
];

const HHL: Key[] = [ // H→H→L reversing cut: keeps the rising crescent's turn going: the blade falls down behind you and wheels under, up the front (hits behind, then in front). Angles run past 360 so the wheel never unwinds
  { t: 0, still: true, pose: GUARD },
  { t: F(9), pose: P({ root: { x: -9, y: 22 }, local: { torso: 14, head: -8, arm_f_upper: 236, arm_f_lower: 10, hand_f: 0 }, world: { katana: 236 }, ik: { leg_f: { x: 24, y: ANKLE }, leg_b: { x: -44, y: ANKLE }, arm_b: { ...GRIP } } }) },
  { t: F(12), still: true, pose: P({ root: { x: -10, y: 24 }, local: { torso: 15, head: -9, arm_f_upper: 240, arm_f_lower: 10, hand_f: 0 }, world: { katana: 244 }, ik: { leg_f: { x: 24, y: ANKLE }, leg_b: { x: -44, y: ANKLE }, arm_b: { ...GRIP } } }) },
  { t: F(14), pose: P({ root: { x: -4, y: 30 }, local: { torso: 6, head: -2, arm_f_upper: 300, arm_f_lower: 14, hand_f: 0 }, world: { katana: 290 }, ik: { leg_f: { x: 30, y: ANKLE }, leg_b: { x: -40, y: ANKLE }, arm_b: { ...GRIP } } }) },
  { t: F(16), pose: P({ root: { x: 4, y: 34 }, local: { torso: -12, head: 12, arm_f_upper: 380, arm_f_lower: 10, hand_f: 0 }, world: { katana: 335 }, ik: { leg_f: { x: 40, y: ANKLE }, leg_b: { x: -38, y: ANKLE }, arm_b: { ...GRIP } } }) },
  { t: F(19), still: true, pose: P({ root: { x: 10, y: 30 }, local: { torso: -24, head: 22, arm_f_upper: 432, arm_f_lower: 6, hand_f: 0 }, world: { katana: 372 }, ik: { leg_f: { x: 46, y: ANKLE }, leg_b: { x: -34, y: ANKLE }, arm_b: { ...GRIP } } }) },
  { t: F(36), still: true, pose: P({ local: { arm_f_upper: 382 }, world: { katana: 334 } }) }, // guard, one full turn on
];

const HHH: Key[] = [ // H→H→H rending leap: blade wound over the shoulder behind the back, hop, chop straight down into the floor
  { t: 0, still: true, pose: GUARD },
  { t: F(13), pose: P({ root: { x: -8, y: 24 }, local: { pelvis: 6, torso: 14, head: -8, arm_f_upper: 176, arm_f_lower: 70, hand_f: 0 }, world: { katana: 204 }, ik: { leg_f: { x: 22, y: ANKLE }, leg_b: { x: -30, y: ANKLE }, arm_b: { ...GRIP } } }) },
  { t: F(20), still: true, pose: P({ root: { x: -10, y: 27 }, local: { pelvis: 6, torso: 16, head: -10, arm_f_upper: 178, arm_f_lower: 74, hand_f: 0 }, world: { katana: 210 }, ik: { leg_f: { x: 22, y: ANKLE }, leg_b: { x: -30, y: ANKLE }, arm_b: { ...GRIP } } }) },
  { t: F(23), pose: P({ root: { x: 2, y: -30 }, local: { pelvis: 0, torso: -6, head: 6, arm_f_upper: 158, arm_f_lower: 24, hand_f: 0 }, world: { katana: 120, foot_f: 20, foot_b: -24 }, ik: { leg_f: { x: 26, y: -50 }, leg_b: { x: -18, y: -36 }, arm_b: { ...GRIP } } }) },
  { t: F(26), pose: P({ root: { x: 10, y: 12 }, local: { pelvis: -6, torso: -30, head: 24, arm_f_upper: 92, arm_f_lower: 4, hand_f: 0 }, world: { katana: 0 }, ik: { leg_f: { x: 48, y: ANKLE }, leg_b: { x: -20, y: ANKLE }, arm_b: { ...GRIP } } }) },
  { t: F(31), still: true, pose: P({ root: { x: 12, y: 24 }, local: { pelvis: -8, torso: -36, head: 28, arm_f_upper: 60, arm_f_lower: 0, hand_f: 0 }, world: { katana: -42, foot_b: -6 }, ik: { leg_f: { x: 52, y: ANKLE }, leg_b: { x: -20, y: ANKLE }, arm_b: { ...GRIP } } }) },
  { t: F(52), still: true, pose: GUARD },
];

const LHL: Key[] = [ // L→H→L sky-piercer: thrust chambered at the rear hip angled upward, hop and drive it up the diagonal
  { t: 0, still: true, pose: GUARD },
  { t: F(8), still: true, pose: P({ root: { x: -6, y: 24 }, local: { torso: -10, head: 10, arm_f_upper: -14, arm_f_lower: 96, hand_f: 0, arm_b_upper: 40, arm_b_lower: 60 }, world: { katana: 38 }, ik: { leg_f: { x: 24, y: ANKLE }, leg_b: { x: -26, y: ANKLE }, arm_b: { ...POMMEL } } }) },
  { t: F(12), pose: P({ root: { x: 6, y: -24 }, local: { torso: -20, head: 18, arm_f_upper: 140, arm_f_lower: 4, hand_f: 0 }, world: { katana: 38, foot_f: 16, foot_b: -20 }, ik: { leg_f: { x: 24, y: -30 }, leg_b: { x: -14, y: -18 }, arm_b: { ...POMMEL } } }) },
  { t: F(16), still: true, pose: P({ root: { x: 8, y: -32 }, local: { torso: -22, head: 20, arm_f_upper: 146, arm_f_lower: 0, hand_f: 0 }, world: { katana: 40, foot_f: 20, foot_b: -24 }, ik: { leg_f: { x: 24, y: -42 }, leg_b: { x: -12, y: -28 }, arm_b: { ...POMMEL } } }) },
  { t: F(24), still: true, pose: P({ root: { x: 6, y: 22 }, local: { torso: -16, head: 14, arm_f_upper: 40, arm_f_lower: 30, hand_f: 0 }, world: { katana: 10 }, ik: { leg_f: { x: 28, y: ANKLE }, leg_b: { x: -26, y: ANKLE } } }) },
  { t: F(36), still: true, pose: GUARD },
];

const LHH: Key[] = [ // L→H→H meteor wheel: rise onto the toes with the blade overhead, then one full forward circle that slams down past the front foot
  { t: 0, still: true, pose: GUARD },
  { t: F(10), pose: P({ root: { x: -4, y: -10 }, local: { pelvis: 4, torso: 6, head: -4, arm_f_upper: 160, arm_f_lower: 40, hand_f: 0 }, world: { katana: 160, foot_f: 20, foot_b: 24 }, ik: { leg_f: { x: 20, y: ANKLE - 12 }, leg_b: { x: -20, y: ANKLE - 10 }, arm_b: { ...GRIP } } }) },
  { t: F(16), still: true, pose: P({ root: { x: -6, y: -14 }, local: { pelvis: 5, torso: 8, head: -6, arm_f_upper: 166, arm_f_lower: 46, hand_f: 0 }, world: { katana: 172, foot_f: 24, foot_b: 28 }, ik: { leg_f: { x: 20, y: ANKLE - 14 }, leg_b: { x: -20, y: ANKLE - 12 }, arm_b: { ...GRIP } } }) },
  { t: F(20), pose: P({ root: { x: 4, y: 12 }, local: { pelvis: -4, torso: -20, head: 16, arm_f_upper: 100, arm_f_lower: 6, hand_f: 0 }, world: { katana: 20 }, ik: { leg_f: { x: 40, y: ANKLE }, leg_b: { x: -22, y: ANKLE }, arm_b: { ...GRIP } } }) },
  { t: F(22.5), pose: P({ root: { x: 5, y: 6 }, local: { pelvis: -6, torso: -26, head: 22, arm_f_upper: 122, arm_f_lower: 0, hand_f: 0 }, world: { katana: -92 }, ik: { leg_f: { x: 44, y: ANKLE }, leg_b: { x: -23, y: ANKLE }, arm_b: { ...GRIP } } }) },
  { t: F(25), still: true, pose: P({ root: { x: 6, y: 28 }, local: { pelvis: -8, torso: -38, head: 30, arm_f_upper: 24, arm_f_lower: 0, hand_f: 0 }, world: { katana: -176 }, ik: { leg_f: { x: 46, y: ANKLE }, leg_b: { x: -24, y: ANKLE }, arm_b: { ...GRIP } } }) },
  { t: F(35), pose: P({ root: { x: 2, y: 16 }, local: { torso: -14, head: 12, arm_f_upper: 96, arm_f_lower: 20, hand_f: 0 }, world: { katana: -96 }, ik: { arm_b: { ...GRIP } } }) }, // lift the hands so the blade clears the floor
  { t: F(46), still: true, pose: GUARD },
];

// ------------------------------------------------------------------ movement attacks
const DASH_POSE = P({ root: { x: 4, y: 22 }, local: { pelvis: -6, torso: -30, head: 24, arm_f_upper: -40, arm_f_lower: 30, hand_f: 0, arm_b_upper: 40, arm_b_lower: 70 }, world: { katana: -170, foot_b: -28 }, ik: { leg_f: { x: 36, y: ANKLE }, leg_b: { x: -30, y: ANKLE - 3 } } });
const DASH: Key[] = [ // legacy: the live dash uses DASH_KEYS from duelistMovement.ts
  { t: 0, still: true, pose: GUARD },
  { t: F(4), still: true, pose: DASH_POSE },
  { t: F(14), still: true, pose: DASH_POSE },
];

const DASH_L: Key[] = [ // passing cut out of the dash: low and fast
  { t: 0, still: true, pose: DASH_POSE },
  { t: F(3), still: true, pose: P({ root: { x: 2, y: 22 }, local: { pelvis: -6, torso: -28, head: 22, arm_f_upper: -45, arm_f_lower: 30, arm_b_upper: 40, arm_b_lower: 70 }, world: { katana: -175 }, ik: { leg_f: { x: 34, y: ANKLE }, leg_b: { x: -28, y: ANKLE } } }) },
  { t: F(6), pose: P({ root: { x: 8, y: 20 }, local: { pelvis: -4, torso: -24, head: 20, arm_f_upper: 80, arm_f_lower: 6, arm_b_upper: -30, arm_b_lower: 40 }, world: { katana: -10 }, ik: { leg_f: { x: 40, y: ANKLE }, leg_b: { x: -26, y: ANKLE } } }) },
  { t: F(10), still: true, pose: P({ root: { x: 10, y: 19 }, local: { pelvis: -4, torso: -22, head: 18, arm_f_upper: 105, arm_f_lower: 12, arm_b_upper: -40, arm_b_lower: 35 }, world: { katana: 25 }, ik: { leg_f: { x: 40, y: ANKLE }, leg_b: { x: -26, y: ANKLE } } }) },
  { t: F(24), still: true, pose: GUARD },
];

const DASH_H: Key[] = [ // run-up uppercut: two quick strides with the blade dragged low behind (tip scraping the floor), plant, then a swift two-handed cut up from under and out along the front diagonal
  { t: 0, still: true, pose: DASH_POSE },
  { t: F(3.5), pose: P({ root: { x: 0, y: 12 }, local: { pelvis: -4, torso: -22, head: 18, arm_f_upper: -30, arm_f_lower: 20, hand_f: 0 }, world: { katana: -126, foot_b: 14 }, ik: { leg_f: { x: -12, y: ANKLE }, leg_b: { x: 26, y: ANKLE - 22 }, arm_b: { ...GRIP } } }) },
  { t: F(7), pose: P({ root: { x: 2, y: 10 }, local: { pelvis: -4, torso: -22, head: 18, arm_f_upper: -32, arm_f_lower: 20, hand_f: 0 }, world: { katana: -125, foot_f: 16 }, ik: { leg_f: { x: 10, y: ANKLE - 24 }, leg_b: { x: 34, y: ANKLE }, arm_b: { ...GRIP } } }) },
  { t: F(10.5), pose: P({ root: { x: -2, y: 26 }, local: { pelvis: -6, torso: -28, head: 24, arm_f_upper: -40, arm_f_lower: 22, hand_f: 0 }, world: { katana: -130, foot_b: -10 }, ik: { leg_f: { x: 46, y: ANKLE }, leg_b: { x: -24, y: ANKLE }, arm_b: { ...GRIP } } }) },
  { t: F(13), still: true, pose: P({ root: { x: -4, y: 28 }, local: { pelvis: -6, torso: -30, head: 26, arm_f_upper: -42, arm_f_lower: 24, hand_f: 0 }, world: { katana: -132, foot_b: -12 }, ik: { leg_f: { x: 46, y: ANKLE }, leg_b: { x: -26, y: ANKLE }, arm_b: { ...GRIP } } }) },
  // the hands rise as the blade passes under, so the tip skims the floor instead of cutting into it
  { t: F(13.5), pose: P({ root: { x: -3, y: 22 }, local: { pelvis: -6, torso: -24, head: 20, arm_f_upper: -34, arm_f_lower: 118, hand_f: 0 }, world: { katana: -124, foot_b: -12 }, ik: { leg_f: { x: 46, y: ANKLE }, leg_b: { x: -26, y: ANKLE }, arm_b: { ...GRIP } } }) },
  { t: F(14), pose: P({ root: { x: -1, y: 18 }, local: { pelvis: -6, torso: -20, head: 16, arm_f_upper: 22, arm_f_lower: 112, hand_f: 0 }, world: { katana: -112, foot_b: -13 }, ik: { leg_f: { x: 46, y: ANKLE }, leg_b: { x: -26, y: ANKLE }, arm_b: { ...GRIP } } }) },
  { t: F(14.75), pose: P({ root: { x: 2, y: 16 }, local: { pelvis: -6, torso: -18, head: 14, arm_f_upper: 44, arm_f_lower: 90, hand_f: 0 }, world: { katana: -92, foot_b: -14 }, ik: { leg_f: { x: 47, y: ANKLE }, leg_b: { x: -26, y: ANKLE }, arm_b: { ...GRIP } } }) },
  { t: F(16), pose: P({ root: { x: 8, y: 12 }, local: { pelvis: -4, torso: -12, head: 10, arm_f_upper: 96, arm_f_lower: 26, hand_f: 0 }, world: { katana: 4, foot_b: -18 }, ik: { leg_f: { x: 48, y: ANKLE }, leg_b: { x: -24, y: ANKLE - 2 }, arm_b: { ...GRIP } } }) },
  { t: F(20), still: true, pose: P({ root: { x: 12, y: -2 }, local: { pelvis: 2, torso: 2, head: 0, arm_f_upper: 140, arm_f_lower: 10, hand_f: 0 }, world: { katana: 48, foot_f: 12, foot_b: -30 }, ik: { leg_f: { x: 40, y: ANKLE - 6 }, leg_b: { x: -14, y: ANKLE - 18 }, arm_b: { ...GRIP } } }) },
  { t: F(40), still: true, pose: GUARD },
];

const JUMP_L: Key[] = [ // quick air slash (overhead): one hand flicks the blade from straight up down the front diagonal
  { t: 0, still: true, pose: AIR },
  { t: F(4), still: true, pose: A({ local: { torso: -2, head: 2, arm_f_upper: 158, arm_f_lower: 30, hand_f: 0 }, world: { katana: 100 } }) },
  { t: F(6), pose: A({ local: { torso: -10, head: 8, arm_f_upper: 128, arm_f_lower: 12, hand_f: 0 }, world: { katana: 56 } }) },
  { t: F(8), pose: A({ local: { torso: -16, head: 14, arm_f_upper: 96, arm_f_lower: 4, hand_f: 0 }, world: { katana: 8 } }) },
  { t: F(10.5), still: true, pose: A({ local: { torso: -20, head: 18, arm_f_upper: 70, arm_f_lower: 2, hand_f: 0 }, world: { katana: -38 } }) },
  { t: F(18), still: true, pose: AIR },
];

// leaping slash (overhead): hop with knees tucked and the blade wound two-handed behind the shoulders,
// then one big wheel over the top and down the front, legs reaching for the floor; the low finish holds until landing
const LEAP_TOP = A({ root: { y: -4 }, local: { pelvis: 6, torso: 6, head: -4, arm_f_upper: 200, arm_f_lower: 36, hand_f: 0 }, world: { katana: 196 }, ik: { leg_f: { x: 18, y: HIP + 46 }, leg_b: { x: -14, y: HIP + 54 }, arm_b: { ...GRIP } } });
const LEAP_LOW = A({ root: { y: 2 }, local: { pelvis: -6, torso: -30, head: 24, arm_f_upper: 44, arm_f_lower: 0, hand_f: 0 }, world: { katana: -76 }, ik: { leg_f: { x: 24, y: HIP + 84 }, leg_b: { x: -16, y: HIP + 80 }, arm_b: { ...GRIP } } });
const JUMP_H: Key[] = [
  { t: 0, still: true, pose: AIR },
  { t: F(12), pose: LEAP_TOP },
  { t: F(16), still: true, pose: A({ ...LEAP_TOP, root: { y: -6 }, local: { ...LEAP_TOP.local, arm_f_upper: 206, torso: 8 }, world: { katana: 204 } }) },
  { t: F(18.5), pose: A({ local: { pelvis: 2, torso: -4, head: 4, arm_f_upper: 178, arm_f_lower: 22, hand_f: 0 }, world: { katana: 128 }, ik: { leg_f: { x: 20, y: HIP + 60 }, leg_b: { x: -14, y: HIP + 64 }, arm_b: { ...GRIP } } }) },
  { t: F(20.5), pose: A({ local: { pelvis: -2, torso: -14, head: 12, arm_f_upper: 128, arm_f_lower: 8, hand_f: 0 }, world: { katana: 48 }, ik: { leg_f: { x: 22, y: HIP + 72 }, leg_b: { x: -15, y: HIP + 72 }, arm_b: { ...GRIP } } }) },
  { t: F(23), pose: A({ local: { pelvis: -5, torso: -24, head: 20, arm_f_upper: 74, arm_f_lower: 2, hand_f: 0 }, world: { katana: -30 }, ik: { leg_f: { x: 24, y: HIP + 80 }, leg_b: { x: -16, y: HIP + 78 }, arm_b: { ...GRIP } } }) },
  { t: F(26), still: true, pose: LEAP_LOW },
  { t: F(60), still: true, pose: LEAP_LOW },
];

const PLUNGE_LAND: Key[] = [ // slash landing: knees absorb, blade stays low in front, rise to guard
  { t: 0, still: true, pose: LEAP_LOW },
  { t: F(4), still: true, pose: P({ root: { x: 4, y: 30 }, local: { torso: -26, head: 22, arm_f_upper: 40, arm_f_lower: 4, hand_f: 0 }, world: { katana: -40 }, ik: { leg_f: { x: 30, y: ANKLE }, leg_b: { x: -26, y: ANKLE }, arm_b: { ...GRIP } } }) },
  { t: F(10), still: true, pose: P({ root: { x: 3, y: 26 }, local: { torso: -22, head: 18, arm_f_upper: 44, arm_f_lower: 6, hand_f: 0 }, world: { katana: -36 }, ik: { leg_f: { x: 30, y: ANKLE }, leg_b: { x: -26, y: ANKLE }, arm_b: { ...GRIP } } }) },
  { t: F(20), still: true, pose: GUARD },
];

// ------------------------------------------------------------------ defence + reactions
const BLOCKSTUN: Key[] = [
  { t: 0, still: true, pose: BLOCK },
  { t: F(3), still: true, pose: P({ ...BLOCK, root: { x: -8, y: 18 }, local: { ...BLOCK.local, torso: 0, arm_f_lower: 90 }, world: { katana: 92 } }) },
  { t: F(12), still: true, pose: BLOCK },
];

const PARRY: Key[] = [ // tap: outward flick of the blade
  { t: 0, still: true, pose: GUARD },
  { t: F(2), pose: P({ root: { x: -2, y: 13 }, local: { torso: -6, arm_f_upper: 55, arm_f_lower: 60, hand_f: 0 }, world: { katana: 55 } }) },
  { t: F(5), still: true, pose: P({ root: { x: -1, y: 14 }, local: { torso: -4, head: 6, arm_f_upper: 78, arm_f_lower: 70, hand_f: 10 }, world: { katana: 88 }, ik: { arm_b: { ...GRIP } } }) },
  { t: F(22), still: true, pose: P({ root: { x: -1, y: 14 }, local: { torso: -4, head: 6, arm_f_upper: 74, arm_f_lower: 66, hand_f: 8 }, world: { katana: 84 }, ik: { arm_b: { ...GRIP } } }) },
  // whiff: the flick finds nothing, the blade overshoots forward and the back hand lets go for balance.
  // Off-balance and open, so a guessed-wrong parry reads at a glance (and is the punish window)
  { t: F(25), still: true, pose: P({ root: { x: 5, y: 17 }, local: { torso: -16, head: 14, arm_f_upper: 96, arm_f_lower: 22, hand_f: 0, arm_b_upper: -34, arm_b_lower: 34 }, world: { katana: 48 }, ik: { leg_f: { x: 30, y: ANKLE }, leg_b: { x: -24, y: ANKLE } } }) },
  { t: F(28), still: true, pose: P({ root: { x: 4, y: 18 }, local: { torso: -14, head: 12, arm_f_upper: 90, arm_f_lower: 24, hand_f: 0, arm_b_upper: -28, arm_b_lower: 36 }, world: { katana: 40 }, ik: { leg_f: { x: 30, y: ANKLE }, leg_b: { x: -24, y: ANKLE } } }) },
  { t: F(30), still: true, pose: GUARD },
];

const DEFLECT: Key[] = [ // parry success (high strike): snap their blade up and away, riposte ready
  { t: 0, still: true, pose: GUARD },
  { t: F(3), still: true, pose: P({ root: { x: 2, y: 12 }, local: { torso: -8, head: 9, arm_f_upper: 104, arm_f_lower: 46, hand_f: 0 }, world: { katana: 126 }, ik: { arm_b: { ...GRIP } } }) },
  { t: F(9), still: true, pose: P({ root: { x: 2, y: 13 }, local: { torso: -7, head: 8, arm_f_upper: 100, arm_f_lower: 48, hand_f: 0 }, world: { katana: 120 }, ik: { arm_b: { ...GRIP } } }) },
  { t: F(18), still: true, pose: GUARD },
];

const DEFLECT_LOW: Key[] = [ // parry success (low strike): beat their blade down into the floor, weight forward
  { t: 0, still: true, pose: GUARD },
  { t: F(3), still: true, pose: P({ root: { x: 4, y: 20 }, local: { torso: -16, head: 14, arm_f_upper: 6, arm_f_lower: 18, hand_f: 0 }, world: { katana: -72 }, ik: { leg_f: { x: 30, y: ANKLE }, leg_b: { x: -22, y: ANKLE }, arm_b: { ...GRIP } } }) },
  { t: F(9), still: true, pose: P({ root: { x: 4, y: 19 }, local: { torso: -14, head: 13, arm_f_upper: 8, arm_f_lower: 20, hand_f: 0 }, world: { katana: -66 }, ik: { leg_f: { x: 30, y: ANKLE }, leg_b: { x: -22, y: ANKLE }, arm_b: { ...GRIP } } }) },
  { t: F(18), still: true, pose: GUARD },
];

const PARRIED: Key[] = [ // attacker's recoil after being parried: blade knocked back, chest open
  { t: 0, still: true, pose: GUARD },
  { t: F(5), still: true, pose: P({ root: { x: -6, y: 10 }, local: { torso: 14, head: -10, arm_f_upper: 150, arm_f_lower: 40, hand_f: 0, arm_b_upper: -50, arm_b_lower: 20 }, world: { katana: 150 }, ik: { leg_f: { x: 16, y: ANKLE }, leg_b: { x: -34, y: ANKLE } } }) },
  { t: F(24), still: true, pose: P({ root: { x: -6, y: 14 }, local: { torso: 10, head: -6, arm_f_upper: 140, arm_f_lower: 40, hand_f: 0, arm_b_upper: -40, arm_b_lower: 24 }, world: { katana: 145 }, ik: { leg_f: { x: 18, y: ANKLE }, leg_b: { x: -32, y: ANKLE } } }) },
  { t: F(42), still: true, pose: GUARD },
];

// Riposte (perfect parry only): the counter carries on from where the deflect left the blade, so each has its own path.
const RIPOSTE: Key[] = [ // from the high deflect: blade already overhead, lunge in and cut steeply down through their open chest
  { t: 0, still: true, pose: GUARD },
  { t: F(5), still: true, pose: P({ root: { x: -4, y: 15 }, local: { torso: 4, head: 2, arm_f_upper: 128, arm_f_lower: 40, hand_f: 0 }, world: { katana: 150 }, ik: { leg_f: { x: 24, y: ANKLE }, leg_b: { x: -28, y: ANKLE }, arm_b: { ...GRIP } } }) },
  { t: F(8), pose: P({ root: { x: 12, y: 22 }, local: { torso: -24, head: 20, arm_f_upper: 96, arm_f_lower: 8, hand_f: 0 }, world: { katana: 52 }, ik: { leg_f: { x: 50, y: ANKLE }, leg_b: { x: -22, y: ANKLE }, arm_b: { ...GRIP } } }) },
  { t: F(11), pose: P({ root: { x: 18, y: 26 }, local: { torso: -32, head: 26, arm_f_upper: 40, arm_f_lower: 0, hand_f: 0 }, world: { katana: -34 }, ik: { leg_f: { x: 58, y: ANKLE }, leg_b: { x: -20, y: ANKLE }, arm_b: { ...GRIP } } }) },
  { t: F(17), still: true, pose: P({ root: { x: 18, y: 27 }, local: { torso: -33, head: 27, arm_f_upper: 30, arm_f_lower: 0, hand_f: 0 }, world: { katana: -52, foot_b: -8 }, ik: { leg_f: { x: 58, y: ANKLE }, leg_b: { x: -20, y: ANKLE }, arm_b: { ...GRIP } } }) },
  { t: F(32), still: true, pose: GUARD },
];

const RIPOSTE_LOW: Key[] = [ // from the low deflect: blade beaten into the floor, step through and rip it up the diagonal
  { t: 0, still: true, pose: GUARD },
  { t: F(5), still: true, pose: P({ root: { x: 0, y: 24 }, local: { torso: -18, head: 16, arm_f_upper: -10, arm_f_lower: 20, hand_f: 0 }, world: { katana: -72 }, ik: { leg_f: { x: 30, y: ANKLE }, leg_b: { x: -24, y: ANKLE }, arm_b: { ...GRIP } } }) },
  { t: F(8), pose: P({ root: { x: 12, y: 20 }, local: { torso: -20, head: 18, arm_f_upper: 50, arm_f_lower: 10, hand_f: 0 }, world: { katana: -18 }, ik: { leg_f: { x: 50, y: ANKLE }, leg_b: { x: -22, y: ANKLE }, arm_b: { ...GRIP } } }) },
  { t: F(11), pose: P({ root: { x: 16, y: 14 }, local: { torso: -8, head: 6, arm_f_upper: 130, arm_f_lower: 4, hand_f: 0 }, world: { katana: 78 }, ik: { leg_f: { x: 56, y: ANKLE }, leg_b: { x: -20, y: ANKLE }, arm_b: { ...GRIP } } }) },
  { t: F(17), still: true, pose: P({ root: { x: 16, y: 13 }, local: { torso: -6, head: 4, arm_f_upper: 140, arm_f_lower: 6, hand_f: 0 }, world: { katana: 96, foot_b: -8 }, ik: { leg_f: { x: 56, y: ANKLE }, leg_b: { x: -20, y: ANKLE }, arm_b: { ...GRIP } } }) },
  { t: F(32), still: true, pose: GUARD },
];

const CLASH: Key[] = [ // blades met mid-swing: both bounce, hands lift, a short step back to neutral
  { t: 0, still: true, pose: GUARD },
  { t: F(3), still: true, pose: P({ root: { x: -8, y: 14 }, local: { torso: 8, head: -6, arm_f_upper: 98, arm_f_lower: 52, hand_f: 0 }, world: { katana: 104 }, ik: { leg_f: { x: 20, y: ANKLE }, leg_b: { x: -32, y: ANKLE }, arm_b: { ...GRIP } } }) },
  { t: F(10), still: true, pose: P({ root: { x: -6, y: 15 }, local: { torso: 4, head: -2, arm_f_upper: 90, arm_f_lower: 56, hand_f: 0 }, world: { katana: 96 }, ik: { arm_b: { ...GRIP } } }) },
  { t: F(18), still: true, pose: GUARD },
];

const GUARD_BREAK: Key[] = [ // guard shattered: blade flung up, then doubled over
  { t: 0, still: true, pose: BLOCK },
  { t: F(5), still: true, pose: P({ root: { x: -8, y: 6 }, local: { torso: 18, head: -14, arm_f_upper: 160, arm_f_lower: 20, hand_f: 0, arm_b_upper: -60, arm_b_lower: 10 }, world: { katana: 135 }, ik: { leg_f: { x: 14, y: ANKLE }, leg_b: { x: -36, y: ANKLE } } }) },
  { t: F(14), still: true, pose: P({ root: { x: -6, y: 28 }, local: { torso: -24, head: 10, arm_f_upper: 30, arm_f_lower: 30, hand_f: 0, arm_b_upper: 20, arm_b_lower: 40 }, world: { katana: -74 }, ik: { leg_f: { x: 20, y: ANKLE }, leg_b: { x: -24, y: ANKLE } } }) },
  { t: F(38), still: true, pose: P({ root: { x: -6, y: 27 }, local: { torso: -22, head: 9, arm_f_upper: 32, arm_f_lower: 30, hand_f: 0, arm_b_upper: 22, arm_b_lower: 40 }, world: { katana: -72 }, ik: { leg_f: { x: 20, y: ANKLE }, leg_b: { x: -24, y: ANKLE } } }) },
  { t: F(54), still: true, pose: GUARD },
];

const HURT: Key[] = [ // flinch
  { t: 0, still: true, pose: GUARD },
  { t: F(3), still: true, pose: P({ root: { x: -4, y: 14 }, local: { torso: 10, head: -8, arm_f_upper: 10, arm_b_upper: 10 }, world: { katana: -40 } }) },
  { t: F(18), still: true, pose: GUARD },
];

const BURST: Key[] = [ // hit-stun cap reached: chest opens, arms fling wide, the ring throws attackers off
  { t: 0, still: true, pose: GUARD },
  { t: F(4), still: true, pose: P({ root: { x: 0, y: 4 }, local: { torso: 8, head: 2, arm_f_upper: 100, arm_f_lower: 8, hand_f: 0, arm_b_upper: -100, arm_b_lower: 12 }, world: { katana: 24 }, ik: { leg_f: { x: 30, y: ANKLE }, leg_b: { x: -30, y: ANKLE } } }) },
  { t: F(12), still: true, pose: P({ root: { x: 0, y: 7 }, local: { torso: 5, head: 3, arm_f_upper: 92, arm_f_lower: 12, hand_f: 0, arm_b_upper: -88, arm_b_lower: 16 }, world: { katana: 14 }, ik: { leg_f: { x: 30, y: ANKLE }, leg_b: { x: -30, y: ANKLE } } }) },
  { t: F(26), still: true, pose: GUARD },
];

// ------------------------------------------------------------------ clip table
const blade = (a: number, b: number) => ({ id: 'blade', window: [F(a), F(b)] as [number, number] });
const hotAround = (a: number, b: number): [number, number] => [F(a), F(b)];

export const DUELIST_CLIPS: Record<string, ClipDef> = {
  // movement (move/idle/run/jump/land/airDash) lives in duelistMovement.ts: one continuous
  // Locomotion-driven clip. The old separate clips are kept below as legacy_* for reference.
  ...DUELIST_MOVE_CLIPS,
  legacy_run: { duration: 0.56, loop: true, pose: run, blendIn: 0.12 },
  legacy_jump: { duration: 0.9, loop: false, blendIn: 0.08, pose: (t: number, ctx: ClipCtx) => air(ctx.vy !== 0 ? ctx.vy : -700 + (t / 0.9) * 1400) },
  legacy_land: { duration: 0.22, loop: false, pose: land, blendIn: 0.04 },
  guard: { duration: 1, loop: true, pose: () => BLOCK, blendIn: F(4) },

  l1: { duration: F(24), loop: false, keys: L1, hot: hotAround(7, 13), hitbox: blade(7, 11), routes: { light: 'l2', heavy: 'l1h' }, linkStart: F(1), move: { window: [F(4), F(11)], dist: 6 },
    events: { WindupEnd: F(6), ComboWindowOpen: F(8), ComboCancel: F(11), ComboWindowClose: F(20) },
    hit: { kb: 160, stop: 0.05, stun: 0.35, guardDmg: 1 } }, // 0.35 s (was 0.3): holds them until L,H's Rising launcher lands
  l2: { duration: F(25), loop: false, keys: L2, hot: hotAround(6, 13), hitbox: blade(7, 11), routes: { light: 'l3', heavy: 'l2h' }, linkStart: F(1), move: { window: [F(5), F(12)], dist: 8 },
    events: { WindupEnd: F(5), ComboWindowOpen: F(8), ComboCancel: F(11.5), ComboWindowClose: F(21) },
    hit: { kb: 180, stop: 0.05, stun: 0.4, guardDmg: 1 } }, // 0.4 s (was 0.3): holds them until L,L,H's Wheel cleave lands
  l3: { duration: F(32), loop: false, keys: L3, hot: hotAround(9, 15), hitbox: blade(9, 14), linkStart: F(1), move: { window: [F(8), F(13)], dist: 16 },
    events: { WindupEnd: F(8), ComboWindowOpen: F(10), ComboCancel: F(13.5), ComboWindowClose: F(26) },
    hit: { kb: 340, stop: 0.08, stun: 0.42, guardDmg: 2 } },

  heavy: { duration: F(43), loop: false, keys: HEAVY, hot: hotAround(19, 27), hitbox: blade(20, 25), routes: { light: 'hl', heavy: 'hh' }, linkStart: F(6), move: { window: [F(18), F(25)], dist: 14 },
    events: { WindupEnd: F(18), ComboWindowOpen: F(21), ComboCancel: F(25), ComboWindowClose: F(36) },
    hit: { kb: 380, stop: 0.11, stun: 0.5, breaksGuard: true, guardDmg: 3 } },
  l1h: { duration: F(40), loop: false, keys: L1H, hot: hotAround(16, 22), hitbox: blade(16, 21), routes: { light: 'lhl', heavy: 'lhh' }, move: { window: [F(15), F(20)], dist: 10 },
    events: { WindupEnd: F(15), ComboWindowOpen: F(17), ComboCancel: F(20.5), ComboWindowClose: F(32) },
    hit: { kb: 120, up: 560, stop: 0.1, stun: 0.6, guardDmg: 3 } },
  l2h: { duration: F(44), loop: false, keys: L2H, hot: hotAround(18, 27), hitbox: blade(19, 25), move: { window: [F(17), F(25)], dist: 18 },
    events: { WindupEnd: F(17), ComboWindowOpen: F(20), ComboCancel: F(24.5), ComboWindowClose: F(38) },
    hit: { kb: 420, stop: 0.12, stun: 0.55, guardDmg: 3 } },

  // 3-deep tree. Depth-2 moves route on; depth-3 moves end the string (no routes).
  hl: { duration: F(30), loop: false, keys: HL, hot: hotAround(10, 15), hitbox: { id: 'pommel', window: [F(11), F(14)] }, routes: { light: 'hll', heavy: 'hlh' }, move: { window: [F(8), F(14)], dist: 10 },
    events: { WindupEnd: F(8), ComboWindowOpen: F(11), ComboCancel: F(14), ComboWindowClose: F(24) },
    hit: { kb: 140, stop: 0.05, stun: 0.4, guardDmg: 2 } }, // 0.4 s (was 0.32): holds them until H,L,H's Passing moon-cut lands
  hh: { duration: F(46), loop: false, keys: HH, hot: hotAround(19, 27), hitbox: blade(20, 26), routes: { light: 'hhl', heavy: 'hhh' }, move: { window: [F(18), F(26)], dist: -6 },
    events: { WindupEnd: F(18), ComboWindowOpen: F(21), ComboCancel: F(26), ComboWindowClose: F(38) },
    hit: { kb: 240, up: 140, stop: 0.09, stun: 0.5, guardDmg: 3 } },
  lhl: { duration: F(36), loop: false, keys: LHL, hot: hotAround(10, 17), hitbox: blade(11, 16), move: { window: [F(8), F(16)], dist: 12 },
    events: { WindupEnd: F(8) },
    hit: { kb: 90, up: 460, stop: 0.07, stun: 0.5, guardDmg: 1 } },
  lhh: { duration: F(46), loop: false, keys: LHH, hot: hotAround(18, 26), hitbox: blade(19, 25), move: { window: [F(16), F(24)], dist: 12 },
    events: { WindupEnd: F(16) },
    hit: { kb: 120, up: -520, stop: 0.12, stun: 0.55, guardDmg: 3 } },
  hll: { duration: F(30), loop: false, keys: HLL, hot: hotAround(10, 16), hitbox: blade(11, 15), move: { window: [F(8), F(15)], dist: 10 },
    events: { WindupEnd: F(8) },
    hit: { kb: 150, up: 105, stop: 0.06, stun: 0.4, guardDmg: 1 } }, // up/kb = tan 35°: a shove, like the sim's angle
  hlh: { duration: F(44), loop: false, keys: HLH, hot: hotAround(17, 24), hitbox: blade(18, 23), move: { window: [F(16), F(23)], dist: 56 },
    events: { WindupEnd: F(16) },
    hit: { kb: 260, stop: 0.1, stun: 0.5, guardDmg: 2 } },
  hhl: { duration: F(36), loop: false, keys: HHL, hot: hotAround(12, 20), hitbox: blade(13, 19), move: { window: [F(10), F(17)], dist: 8 },
    events: { WindupEnd: F(12) },
    hit: { kb: 300, stop: 0.08, stun: 0.42, guardDmg: 2 } },
  hhh: { duration: F(52), loop: false, keys: HHH, hot: hotAround(23, 31), hitbox: blade(24, 30), move: { window: [F(20), F(28)], dist: 30 },
    events: { WindupEnd: F(20) },
    hit: { kb: 480, up: 260, stop: 0.14, stun: 0.6, guardDmg: 4 } },

  dash: { duration: F(14), loop: false, keys: DASH_KEYS, routes: { light: 'dashLight', heavy: 'dashHeavy' },
    events: { ComboWindowOpen: 0, ComboCancel: F(3), ComboWindowClose: F(14) } },
  dashLight: { duration: F(24), loop: false, keys: DASH_L, hot: hotAround(4, 11), hitbox: blade(5, 9), routes: { light: 'l2', heavy: 'l1h' }, move: { window: [F(3), F(9)], dist: 10 },
    events: { WindupEnd: F(3), ComboWindowOpen: F(6), ComboCancel: F(9), ComboWindowClose: F(20) },
    hit: { kb: 200, stop: 0.05, stun: 0.3, guardDmg: 1 } },
  dashHeavy: { duration: F(40), loop: false, keys: DASH_H, hot: hotAround(14, 21), hitbox: blade(14, 20), routes: { light: 'hl', heavy: 'hh' }, move: { window: [F(13), F(19)], dist: 42 },
    events: { WindupEnd: F(13), ComboWindowOpen: F(15), ComboCancel: F(18.5), ComboWindowClose: F(32) },
    hit: { kb: 200, up: 480, stop: 0.12, stun: 0.45, guardDmg: 3 } }, // uppercut: pops them up instead of shoving them away
  jumpLight: { duration: F(18), loop: false, keys: JUMP_L, hot: hotAround(5, 11), hitbox: blade(5, 10),
    events: { WindupEnd: F(4) },
    hit: { kb: 180, stop: 0.05, stun: 0.3, guardDmg: 1 } },
  jumpHeavy: { duration: F(60), loop: false, keys: JUMP_H, hot: hotAround(15, 27), hitbox: blade(16, 26),
    events: { WindupEnd: F(16) },
    // small push, no pop-up: the target stays in reach so the landing can link into a combo
    hit: { kb: 160, stop: 0.1, stun: 0.55, guardDmg: 2 } },
  // landing recovery only (no hitbox). After a leaping slash that connected (hit or guard break) it cancels
  // into a ground starter from f4 (J → Draw cut, K → Overhead chop); after a whiff: no link and 34f recovery (preview.ts)
  plungeLand: { duration: F(20), loop: false, keys: PLUNGE_LAND, routes: { light: 'l1', heavy: 'heavy' },
    events: { ComboWindowOpen: 0, ComboCancel: F(4), ComboWindowClose: F(20) },
    hit: { kb: 260, up: 220, stop: 0.09, stun: 0.4, guardDmg: 2 } },

  blockstun: { duration: F(12), loop: false, keys: BLOCKSTUN },
  // the blade burns white while the parry is live: attackers can read it, and the flick leaves a smear
  // easier parry (Ethan, 8 Dec): 16f window f2-f18 plus a 4f early-press grace to f22 (counts as late), whiff stumble 8f (was 12)
  parry: { duration: F(30), loop: false, keys: PARRY, hot: [F(2), F(22)], events: { WindupEnd: F(2), ParryStart: F(2), ParryEnd: F(22), WhiffStart: F(22) } },
  deflect: { duration: F(18), loop: false, keys: DEFLECT, hot: [0, F(8)], routes: { light: 'l1', heavy: 'heavy' },
    events: { ComboWindowOpen: 0, ComboCancel: F(8), ComboWindowClose: F(18) } },
  deflectLow: { duration: F(18), loop: false, keys: DEFLECT_LOW, hot: [0, F(8)], routes: { light: 'l1', heavy: 'heavy' },
    events: { ComboWindowOpen: 0, ComboCancel: F(8), ComboWindowClose: F(18) } },
  parried: { duration: F(42), loop: false, keys: PARRIED, move: { window: [0, F(10)], dist: -22 }, events: { StaggerEnd: F(24) } },
  // perfect-parry counter: fast, guaranteed on the staggered attacker (hits f8, the movement-light floor)
  riposte: { duration: F(32), loop: false, keys: RIPOSTE, hot: hotAround(6, 13), hitbox: blade(8, 12), move: { window: [F(5), F(11)], dist: 30 },
    events: { WindupEnd: F(5) },
    hit: { kb: 420, up: 180, stop: 0.12, stun: 0.55, guardDmg: 2 } },
  riposteLow: { duration: F(32), loop: false, keys: RIPOSTE_LOW, hot: hotAround(6, 13), hitbox: blade(8, 12), move: { window: [F(5), F(11)], dist: 30 },
    events: { WindupEnd: F(5) },
    hit: { kb: 260, up: 460, stop: 0.12, stun: 0.55, guardDmg: 2 } },
  clash: { duration: F(18), loop: false, keys: CLASH, move: { window: [0, F(6)], dist: -16 } },
  guardBreak: { duration: F(54), loop: false, keys: GUARD_BREAK, move: { window: [0, F(12)], dist: -26 }, events: { StaggerEnd: F(42) } },
  burst: { duration: F(26), loop: false, keys: BURST, hot: hotAround(0, 12), events: { BurstRing: 0 } },
  hurt: { duration: F(18), loop: false, keys: HURT, move: { window: [0, F(6)], dist: -8 } },
};

/**
 * Readability pass (Ethan, 2026-12-04): every attack must be parryable, so lights get extra windup.
 * Frames are added before the hitbox only (the anticipation hold stretches); active and recovery keep their timing.
 * Ground lights hit at f11-12, movement lights at f8. Heavies stay at f16-20. Solo vs crowd (Ethan, 8 Dec): the
 * opening light (l1) hits at f14 and the dash light at f11, so an opener can be parried on reaction. Tune here, not in the key arrays.
 */
export const WINDUP_EXTRA: Record<string, number> = { l1: 7, l2: 4, l3: 3, dashLight: 6, jumpLight: 3 };

function slowWindup(c: ClipDef, extra: number): ClipDef {
  const H = c.hitbox!.window[0];
  const e = F(extra);
  const m = (t: number) => (t <= H ? (t * (H + e)) / H : t + e);
  const pair = (w: [number, number]): [number, number] => [m(w[0]), m(w[1])];
  return {
    ...c,
    duration: m(c.duration),
    keys: c.keys?.map((k) => ({ ...k, t: m(k.t) })),
    events: c.events && Object.fromEntries(Object.entries(c.events).map(([k, v]) => [k, m(v)])),
    hot: c.hot && pair(c.hot),
    hitbox: { ...c.hitbox!, window: pair(c.hitbox!.window) },
    move: c.move && { ...c.move, window: pair(c.move.window) },
    linkStart: c.linkStart === undefined ? undefined : m(c.linkStart),
  };
}
for (const [k, e] of Object.entries(WINDUP_EXTRA)) DUELIST_CLIPS[k] = slowWindup(DUELIST_CLIPS[k], e);

/** Frame data at 60fps from the clip windows: anticipation / active / recovery. */
export const DUELIST_FRAMES = Object.fromEntries(
  Object.entries(DUELIST_CLIPS)
    .filter(([, c]) => c.hitbox)
    .map(([k, c]) => {
      const f = (s: number) => Math.round(s * 60);
      const [a, b] = c.hitbox!.window;
      return [k, { startup: f(a), active: f(b) - f(a), recovery: f(c.duration) - f(b), total: f(c.duration) }];
    }),
);

/**
 * The 3-deep combo tree: the order of J (L) and K (H) presses picks the move.
 * Each node names its clip, what it is for, and what it costs. Depth-3 moves end the string.
 * Dash light enters the tree as L, dash heavy as H; a parry riposte starts a fresh string.
 */
export interface ComboNode { input: string; clip: string; name: string; role: string; cost: string }
export const DUELIST_TREE: ComboNode[] = [
  { input: 'L', clip: 'l1', name: 'Draw cut', role: 'Fast starter: rises from behind the hip and stops level at the waist', cost: 'Short reach, light damage' },
  { input: 'LL', clip: 'l2', name: 'Kesa', role: 'Pressure link: descending diagonal', cost: 'Commits you to the string' },
  { input: 'LLL', clip: 'l3', name: 'Stepping thrust', role: 'Reach finisher: pushes them out, safe on block by spacing', cost: 'Low damage, no follow-up' },
  { input: 'LLH', clip: 'l2h', name: 'Wheel cleave', role: 'Knockback finisher: two-handed wheel over the top, stops level at the shoulder', cost: 'Very unsafe on block or whiff (44f)' },
  { input: 'LH', clip: 'l1h', name: 'Rising launcher', role: 'Launcher: lifts them for the LH branch', cost: 'Slow for a link, blocked = punished' },
  { input: 'LHL', clip: 'lhl', name: 'Sky-piercer', role: 'Juggle extender: hop thrust up the diagonal, re-launches', cost: 'Little damage, mostly whiffs on a grounded foe' },
  { input: 'LHH', clip: 'lhh', name: 'Meteor wheel', role: 'Spike: full forward circle slams them to the floor (or off a platform)', cost: 'Long recovery (21f), biggest punish in the L branch' },
  { input: 'H', clip: 'heavy', name: 'Overhead chop', role: 'Guard break from neutral (white star tell)', cost: 'Long windup, parry bait' },
  { input: 'HL', clip: 'hl', name: 'Pommel strike', role: 'Guard pressure: quick hilt jab frame-traps after the chop', cost: 'Tiny range, tiny knockback' },
  { input: 'HLL', clip: 'hll', name: 'Iron ram', role: 'Guard crush: a two-handed lunge drives the blade through their guard at chest height', cost: 'Low damage, short reach' },
  { input: 'HLH', clip: 'hlh', name: 'Passing moon-cut', role: 'Gap closer / escape: slides 56 px through behind one wide one-handed wheel over the top', cost: 'Very unsafe on block, long recovery (21f)' },
  { input: 'HH', clip: 'hh', name: 'Rising crescent', role: 'Anti-air + guard damage: carries the blade up and over the head', cost: 'Slow, leans you back' },
  { input: 'HHL', clip: 'hhl', name: 'Reversing cut', role: 'Crowd clear: the blade falls behind you and wheels under, up the front (hits behind, then in front)', cost: 'Medium damage, 17f recovery' },
  { input: 'HHH', clip: 'hhh', name: 'Rending leap', role: 'Max-damage finisher: hop and chop into the floor', cost: 'Longest tell (f24), 22f recovery, never breaks guard' },
];
