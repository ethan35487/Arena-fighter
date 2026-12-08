// World units are pixels (the camera shows 1600x900 of them at zoom 1). y grows downward. A player's (x, y) is the middle of their feet.

export interface Platform {
  x1: number;
  x2: number;
  y: number;
  /** Soft platforms can be jumped through from below and dropped through with Down. */
  soft: boolean;
  /** Thickness of solid platforms. */
  h: number;
}

/** Size of the camera's view at zoom 1. The world is bigger than this; the camera (client/camera.ts) moves and zooms. */
export const VIEW_W = 1600;
export const VIEW_H = 900;

export interface Stage {
  id: StageId;
  name: string;
  /** Middle of the stage. Spawns and bots face towards it. */
  centerX: number;
  /** platforms[0] is the main deck. */
  platforms: Platform[];
  blast: { l: number; r: number; t: number; b: number };
  /** Smallest blast zone at the end of the sudden-death shrink. */
  blastMin: { l: number; r: number; t: number; b: number };
  respawn: { x: number; y: number }[];
  weaponSpawns: { x: number; y: number }[];
  /** Camera zoom limits (1 = 1600x900 of world on screen). minZoom is the widest it ever goes; client/camera.ts
   *  also keeps fighters 80 to 130 screen px tall, which can tighten both. */
  camera: { minZoom: number; maxZoom: number };
}

export type StageId = 'foundry' | 'foundryXL';

/** The original stage, for 2 to 4 players. */
const FOUNDRY: Stage = {
  id: 'foundry',
  name: 'Neon Foundry',
  centerX: 800,
  platforms: [
    { x1: 320, x2: 1280, y: 640, soft: false, h: 60 },
    { x1: 430, x2: 680, y: 470, soft: true, h: 0 },
    { x1: 920, x2: 1170, y: 470, soft: true, h: 0 },
    { x1: 675, x2: 925, y: 310, soft: true, h: 0 },
  ],
  blast: { l: -320, r: 1920, t: -520, b: 1180 },
  blastMin: { l: 120, r: 1480, t: -60, b: 900 },
  respawn: [
    { x: 800, y: 310 },
    { x: 555, y: 470 },
    { x: 1045, y: 470 },
  ],
  weaponSpawns: [
    { x: 800, y: 300 },
    { x: 555, y: 460 },
    { x: 1045, y: 460 },
    { x: 800, y: 630 },
  ],
  // never wider than the old fixed view (the whole stage fits); it zooms in on a close fight
  camera: { minZoom: 1, maxZoom: 1.6 },
};

// The wide Foundry for 5 to 8 players (Ethan, 8 Dec): a 1600 px main deck (+67%) and five soft platforms in three
// tiers 150 px apart, so one full jump (~170 px) reaches each tier. The blast zones sit exactly as far from the deck
// edges as on the small stage (640 px to the sides, 540 below; the top keeps 830 px over the highest platform), so
// knockback and KO percentages are unchanged.
const FOUNDRY_XL: Stage = {
  id: 'foundryXL',
  name: 'Neon Foundry XL',
  centerX: 1300,
  platforms: [
    { x1: 500, x2: 2100, y: 900, soft: false, h: 60 },
    { x1: 620, x2: 900, y: 750, soft: true, h: 0 },
    { x1: 1700, x2: 1980, y: 750, soft: true, h: 0 },
    { x1: 950, x2: 1230, y: 600, soft: true, h: 0 },
    { x1: 1370, x2: 1650, y: 600, soft: true, h: 0 },
    { x1: 1150, x2: 1450, y: 450, soft: true, h: 0 },
  ],
  blast: { l: -140, r: 2740, t: -380, b: 1440 },
  blastMin: { l: 300, r: 2300, t: 80, b: 1160 },
  respawn: [
    { x: 1300, y: 450 },
    { x: 1090, y: 600 },
    { x: 1510, y: 600 },
    { x: 760, y: 750 },
    { x: 1840, y: 750 },
  ],
  weaponSpawns: [
    { x: 1300, y: 440 },
    { x: 760, y: 740 },
    { x: 1840, y: 740 },
    { x: 1300, y: 890 },
  ],
  // at 0.8 the whole 1600 px deck plus 200 px of air fits (on screens big enough to keep fighters 80 px tall)
  camera: { minZoom: 0.8, maxZoom: 1.6 },
};

export const STAGES: Record<StageId, Stage> = { foundry: FOUNDRY, foundryXL: FOUNDRY_XL };

/** From this many players up, a match is played on the wide stage. */
export const XL_FROM_PLAYERS = 5;

export function stageFor(players: number): Stage {
  return players >= XL_FROM_PLAYERS ? FOUNDRY_XL : FOUNDRY;
}

/** The small stage (kept as STAGE for code and tests that only need a default). */
export const STAGE = FOUNDRY;

export const PLAYER_HW = 20;
export const PLAYER_H = 70;
