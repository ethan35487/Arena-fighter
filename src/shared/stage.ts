// World units are pixels at 1600x900. y grows downward. A player's (x, y) is the middle of their feet.

export interface Platform {
  x1: number;
  x2: number;
  y: number;
  /** Soft platforms can be jumped through from below and dropped through with Down. */
  soft: boolean;
  /** Thickness of solid platforms. */
  h: number;
}

export const VIEW_W = 1600;
export const VIEW_H = 900;

export const STAGE = {
  name: 'Neon Foundry',
  platforms: [
    { x1: 320, x2: 1280, y: 640, soft: false, h: 60 },
    { x1: 430, x2: 680, y: 470, soft: true, h: 0 },
    { x1: 920, x2: 1170, y: 470, soft: true, h: 0 },
    { x1: 675, x2: 925, y: 310, soft: true, h: 0 },
  ] as Platform[],
  blast: { l: -320, r: 1920, t: -520, b: 1180 },
  /** Smallest blast zone at the end of the sudden-death shrink. */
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
};

export const PLAYER_HW = 20;
export const PLAYER_H = 70;
