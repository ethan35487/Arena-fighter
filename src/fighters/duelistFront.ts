/**
 * DUELIST FRONT: the Duelist turned to face the camera, for menus, fighter select and results.
 * Same skeleton convention, palette tokens and cosmetics as the side rig (duelist.ts), so a
 * palette swap (trim, chassis) recolours both. Screen-left limbs are the fighter's right side.
 * Screen-right limbs reuse the same parts mirrored with yaw 180 (scaleX -1).
 */
import { FrameState, Pose, RigDef, solve } from '../rig/core';
import { DUELIST_PALETTE, DUELIST_RIG } from './duelist';

const body = (d: string, fill = '{chassis}') =>
  `<path d="${d}" fill="${fill}" stroke="{chassisLo}" stroke-width="1.2" stroke-linejoin="round"/>`;
const line = (d: string, color = '{chassisLo}', w = 1.2) =>
  `<path d="${d}" fill="none" stroke="${color}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
const seam = (d: string, w = 2) =>
  `<path d="${d}" fill="none" stroke="{trim}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
const side = DUELIST_RIG.parts;

const parts: RigDef['parts'] = {
  helmetF: {
    box: [-18, -44, 36, 46],
    base:
      body('M -4.5 1 L 4.5 1 L 4 -9 L -4 -9 Z', '{chassisLo}') +
      body('M -16 -19 Q -17 -42 0 -42 Q 17 -42 16 -19 Q 15 -9 8 -5.5 L -8 -5.5 Q -15 -9 -16 -19 Z') + // dome
      body('M -14.5 -28 Q 0 -31 14.5 -28 L 11.5 -18 L 2.5 -13.5 L -2.5 -13.5 L -11.5 -18 Z', '{chassisLo}') + // V visor
      line('M -9 -36.5 Q 0 -39.5 9 -36.5', '{chassisHi}', 1.6) + // gloss
      line('M -13 -11 L -7 -8 M 13 -11 L 7 -8', '{chassisLo}', 1),
    seam: seam('M -11.5 -18 L -2.5 -13.5 L 2.5 -13.5 L 11.5 -18') + seam('M -14.5 -28 Q 0 -31 14.5 -28', 1.4) + seam('M 0 -9 L 0 1', 1.4),
  },
  torsoF: {
    box: [-24, -60, 48, 64],
    base:
      body('M -14 2 L 14 2 L 18 -28 Q 23 -50 14 -57 L -14 -57 Q -23 -50 -18 -28 Z') + // gi body
      body('M -17 -45 Q -16 -33 -4 -31 L -4 -51 Q -11 -52 -17 -45 Z', '{chassisHi}') + // chest plates
      body('M 17 -45 Q 16 -33 4 -31 L 4 -51 Q 11 -52 17 -45 Z', '{chassisHi}') +
      line('M -15 -14 L 15 -14') + line('M -16.5 -23 L 16.5 -23') +
      body('M 9 -57 L 3 -57 L -5 -38 L -1 -31 Z', '{trimLo}') + // under lapel
      body('M -9 -57 L -3 -57 L 7 -27 L 11 2 L 5 2 L 1 -25 Z', '{trimLo}'), // over lapel
    seam: seam('M -9 -57 L 1 -25 L 5 2') + seam('M -14 -57 L 14 -57', 1.4),
  },
  pelvisF: {
    box: [-20, -14, 40, 26],
    base:
      body('M -16 -4 L 16 -4 L 18.5 10 L -18.5 10 Z') +
      body('M -16 -10 L 16 -10 L 17 -1 L -17 -1 Z', '{trimLo}') + // sash band
      body('M -5 -11.5 L 5 -11.5 L 6 -0.5 L -6 -0.5 Z', '{trimLo}'), // knot
    seam: seam('M -17 -1 L 17 -1', 1.4) + seam('M -5 -11.5 L 5 -11.5', 1.2),
  },
  sashF: {
    box: [-8, -2, 16, 34],
    base: body('M -4.5 0 L -0.5 0 L -2.5 29 L -6.5 28 Z', '{trimLo}') + body('M 0.5 0 L 4.5 0 L 7.5 24 L 3.5 25 Z', '{trimLo}'),
  },
  thighF: {
    box: [-17, -8, 34, 62],
    base:
      body('M -11 -5 Q -16.5 20 -12 41 L -9 50 L 9 50 L 12 41 Q 16.5 20 11 -5 Z') + // baggy trouser
      body('M -3 4 L 3 4 L 4 38 L -4 38 Z', '{chassisHi}') +
      line('M -13 23 L 14 22') + line('M -12 36 L 12 36'),
    seam: seam('M 8.5 4 Q 13.5 20 10.5 40'),
  },
  shinF: {
    box: [-12, -14, 24, 62],
    base:
      body('M -7 0 Q -9.5 16 -6 30 L -5.5 44 L 5.5 44 L 6 30 Q 9.5 16 7 0 Z') +
      body('M -2 6 L 2 6 L 2 34 L -2 34 Z', '{chassisHi}') +
      body('M -10 -1 A 10 10 0 1 1 10 -1 A 10 10 0 1 1 -10 -1 Z') + // knee guard
      body('M -4 -1 A 4 4 0 1 1 4 -1 A 4 4 0 1 1 -4 -1 Z', '{chassisLo}'),
    seam: seam('M -10 -1 A 10 10 0 1 1 10 -1', 1.8) + seam('M 0 10 L 0 34', 1.6) + seam('M -5.5 38 L 5.5 38', 1.6),
  },
  footF: {
    box: [-12, -4, 24, 14],
    base: body('M -7 -2 L 7 -2 L 10 5.5 L -10 5.5 Z') + `<rect x="-10.5" y="5" width="21" height="3" rx="1.2" fill="{chassisLo}"/>`,
    seam: `<rect x="-10.5" y="6" width="21" height="2.2" rx="1.1" fill="{trim}"/>`,
  },
  upperArmF: {
    box: [-13, -14, 26, 50],
    base:
      body('M -5 4 L 5 4 L 4.5 32 L -4.5 32 Z') +
      body('M -11 -3 Q -10 -12 0 -12.5 Q 10 -12 11 -3 Q 10 8 4 11 L -4 11 Q -10 8 -11 -3 Z', '{chassisHi}') + // pauldron
      line('M -5 22 L 5 22'),
    seam: seam('M -4 11 L 4 11 Q 10 8 11 -3', 1.8),
  },
  forearm: side.forearm,
  hand: side.hand,
  katana: side.katana,
  blade: side.blade,
};

export const DUELIST_FRONT_RIG: RigDef = {
  name: 'duelistFront',
  palette: DUELIST_PALETTE,
  bones: [
    { id: 'root', parent: null, pivot: [0, 0] },
    { id: 'pelvis', parent: 'root', pivot: [0, -100], part: 'pelvisF', z: 40 },
    { id: 'leg_r_upper', parent: 'pelvis', pivot: [-9, 4], part: 'thighF', z: 30 },
    { id: 'leg_r_lower', parent: 'leg_r_upper', pivot: [0, 48], part: 'shinF', z: 31 },
    { id: 'foot_r', parent: 'leg_r_lower', pivot: [0, 43], part: 'footF', z: 32 },
    { id: 'leg_l_upper', parent: 'pelvis', pivot: [9, 4], part: 'thighF', z: 30 },
    { id: 'leg_l_lower', parent: 'leg_l_upper', pivot: [0, 48], part: 'shinF', z: 31 },
    { id: 'foot_l', parent: 'leg_l_lower', pivot: [0, 43], part: 'footF', z: 32 },
    { id: 'torso', parent: 'pelvis', pivot: [0, -4], part: 'torsoF', z: 50 },
    { id: 'sash_tail', parent: 'pelvis', pivot: [0, 0], part: 'sashF', z: 45 },
    { id: 'head', parent: 'torso', pivot: [0, -57], part: 'helmetF', z: 60 },
    { id: 'arm_r_upper', parent: 'torso', pivot: [-23, -50], part: 'upperArmF', z: 62 },
    { id: 'arm_r_lower', parent: 'arm_r_upper', pivot: [0, 33], part: 'forearm', z: 63 },
    { id: 'hand_r', parent: 'arm_r_lower', pivot: [0, 31], part: 'hand', z: 66 },
    { id: 'katana', parent: 'hand_r', pivot: [0, 5], part: 'katana', z: 65 },
    { id: 'blade', parent: 'katana', pivot: [0, 0], part: 'blade', z: 64 },
    { id: 'arm_l_upper', parent: 'torso', pivot: [23, -50], part: 'upperArmF', z: 62 },
    { id: 'arm_l_lower', parent: 'arm_l_upper', pivot: [0, 33], part: 'forearm', z: 63 },
    { id: 'hand_l', parent: 'arm_l_lower', pivot: [0, 31], part: 'hand', z: 66 },
  ],
  parts,
  ik: {
    leg_r: { upper: 'leg_r_upper', lower: 'leg_r_lower', end: 'foot_r', bend: -1 },
    leg_l: { upper: 'leg_l_upper', lower: 'leg_l_lower', end: 'foot_l', bend: 1 },
  },
  hitboxes: {},
  hurtbox: { x: -24, y: -196, w: 48, h: 196 },
  trail: { bone: 'blade', base: [24, 0], tip: [105, 0] },
};

const MIRROR = ['leg_l_upper', 'leg_l_lower', 'foot_l', 'arm_l_upper', 'arm_l_lower', 'hand_l'];

// ---------------------------------------------------------------- menu idle
// Held low guard facing the camera. No breathing sway, no jitter: the only motion is a slow,
// deliberate weight shift with long holds, the head tracking with it, and a wrist turn of the
// blade that catches the light. All curves are smoothstep holds (start and end at rest).
// The feet are planted: the shift moves the pelvis, and leg IK pins both ankles where the
// neutral stance puts them, so the knees bend to absorb it and the soles never slide.
const ss = (u: number) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));
/** 0 → 1 → 0 over [a, b, c, d]: rise a..b, hold, fall c..d. */
const plateau = (t: number, a: number, b: number, c: number, d: number) => ss((t - a) / (b - a)) * (1 - ss((t - c) / (d - c)));

export const MENU_LOOP = 6; // seconds

/** Loop drivers: w = weight (-1 screen-left foot, +1 screen-right), r = wrist turn 0..1. */
export function menuDrivers(t: number): { w: number; r: number } {
  const tt = ((t % MENU_LOOP) + MENU_LOOP) % MENU_LOOP;
  return { w: plateau(tt, 0.4, 1.6, 3.4, 4.6) * 2 - 1, r: plateau(tt, 4.9, 5.25, 5.45, 5.9) };
}

export function menuPose(t: number): Pose {
  const { w, r } = menuDrivers(t);
  return poseFor(w, r);
}

/** How far the pelvis sinks at full weight shift, so both knees flex into it (px, +y down). */
const SHIFT_SINK = 2;

export function poseFor(w: number, roll: number): Pose {
  const yaw: Record<string, number> = {};
  for (const id of MIRROR) yaw[id] = 180;
  yaw.blade = roll * 38;
  yaw.katana = roll * 38;
  const plant = plantedAnkles();
  return {
    root: { x: w * 3, y: STANCE_Y + Math.abs(w) * SHIFT_SINK, rot: -w * 1.2 },
    local: {
      ...STANCE_LEGS,
      pelvis: 0,
      torso: w * 2.2,
      head: -w * 2.6 + 3,
      arm_r_upper: -24 - w * 1, arm_r_lower: 44, hand_r: -10,
      arm_l_upper: 20 - w * 1, arm_l_lower: -52, hand_l: 14,
      sash_tail: w * 4,
    },
    world: { foot_r: 0, foot_l: 0, katana: -128 + roll * 6 },
    ik: { leg_r: { ...plant.foot_r }, leg_l: { ...plant.foot_l } },
    scale: { blade: 0.92 },
    yaw,
  };
}

/** Neutral stance: pelvis height (px, +y down) and leg angles (degrees) that place the feet. */
const STANCE_Y = 9;
const STANCE_LEGS = { leg_r_upper: -17, leg_r_lower: 11, leg_l_upper: 17, leg_l_lower: -11 };

let plantCache: Record<'foot_r' | 'foot_l', { x: number; y: number }> | null = null;
/** Ankle positions of the neutral stance (rig space): where the IK keeps the feet all loop. */
function plantedAnkles() {
  if (!plantCache) {
    const s = solve(DUELIST_FRONT_RIG, { root: { y: STANCE_Y }, local: STANCE_LEGS });
    plantCache = { foot_r: { x: s.world.foot_r.x, y: s.world.foot_r.y }, foot_l: { x: s.world.foot_l.x, y: s.world.foot_l.y } };
  }
  return plantCache;
}

export function menuFrame(t: number, rig: RigDef = DUELIST_FRONT_RIG, pose: Pose = menuPose(t)): FrameState {
  const s = solve(rig, pose);

  return {
    clip: 'menu', time: t, finished: false, root: s.root, local: s.local, world: s.world,
    hot: false, hitbox: null, hitboxId: null, hitboxStarted: false, trail: [], events: [],
    scale: s.scale, yaw: s.yaw, z: s.z, moveDelta: 0,
  };
}
