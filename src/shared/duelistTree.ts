// The Duelist's 3-deep L/H combo tree (Ethan approved, 2026-12-04), as sim frame data.
//
// Every number here mirrors a clip in src/fighters/duelist.ts (the rig), rounded to whole
// 60 Hz frames: startup = hitbox start, active = hitbox length, recovery = the rest of the clip,
// and the combo window (open / cancel / close) from the clip's Combo* events.
// test/duelistTree.test.ts fails if the rig and this table drift apart, so re-sync after the
// rig changes.
//
// Strings: a light or heavy pressed inside the window is queued and comes out at the cancel
// frame, hit or whiff (the tree's costs assume you can whiff mid-string). Depth-3 moves have
// no routes, so the string ends there.

export interface TreeNode {
  /** Rig clip that shows this move. */
  clip: string;
  /** startup / active / recovery, frames. */
  f: [number, number, number];
  /** Frames trimmed off the windup when this move is entered from a route (the clip's linkStart). */
  link: number;
  /** Combo window: [open, cancel, close] in frames from the move's start. */
  win?: [number, number, number];
  /** Sim move names. `finisher` means the player's finisher slot. */
  routes?: { light?: string; heavy?: string };
  /** Minimum hit-stun the move causes, frames (the rig's hit.stun). */
  stun?: number;
  /** Last move of a string (depth 3): no routes, and no cancel except into a special. */
  ends?: boolean;
  /** Duelist-only hitbox (sword reach already included), when the clip's blade path differs from the shared move's box. */
  hb?: { x: number; y: number; w: number; h: number; centred?: boolean };
  /**
   * Root motion on the ground (the clip travels): on move frame `at` frames from the hitbox start (negative = before
   * it), set vx to `vx` px/frame forward; with `vy` (px/frame, negative = up) it also leaves the floor as a hop.
   */
  travel?: { at: number; vx: number; vy?: number };
}

/**
 * Air slash (jumpLight) box, px from the feet: the blade's sweep over its live frames (x 22..75, y -122..-18) plus a
 * few px of grace. It used to be 92 x 92 reaching behind and below the feet, so a hop straight into J hit anyone on
 * the floor faster than a grounded swing could. Now the blade has to come down to them: on a short hop that means
 * the descent, so the swing is usually still out when you land (and a whiff lands into AIR_WHIFF_LAND in sim.ts).
 */
const AIR_SLASH_HB = { x: 49, y: -68, w: 62, h: 104 };

/** Keyed by sim move name. */
export const DUELIST_TREE: Record<string, TreeNode> = {
  // L branch
  // Ground vs air (10 Dec): the L1/L2 boxes now reach as far as the blade does (they stopped ~20 px short of it,
  // while the air slash reached past its blade), so grounded lights win honest spacing instead of losing to hops.
  jab: { clip: 'l1', f: [14, 4, 13], link: 2, win: [15, 18, 27], routes: { light: 'sideLight', heavy: 'upHeavy' }, stun: 21, hb: { x: 43, y: -26, w: 66, h: 48 } }, // Draw cut: rises from the hip, stops level at the waist
  sideLight: { clip: 'l2', f: [11, 4, 14], link: 2, win: [12, 16, 25], routes: { light: 'finisher', heavy: 'downHeavy' }, stun: 24, hb: { x: 51, y: -40, w: 54, h: 78 } }, // Kesa: shoulder-high down to the floor, catches a low hop
  finisher: { ends: true, clip: 'l3', f: [12, 5, 18], link: 1, stun: 25 },
  finisherRise: { ends: true, clip: 'l3', f: [12, 5, 18], link: 1, stun: 25 },
  finisherRecoil: { ends: true, clip: 'l3', f: [12, 5, 18], link: 1, stun: 25 },
  downHeavy: { ends: true, clip: 'l2h', f: [19, 6, 19], link: 0, stun: 33, hb: { x: 54, y: -62, w: 104, h: 88 } }, // Wheel cleave: over the top, stops level at the shoulder (front only)
  upHeavy: { clip: 'l1h', f: [16, 5, 19], link: 0, win: [17, 21, 32], routes: { light: 'lhl', heavy: 'lhh' }, stun: 36, hb: { x: 40, y: -64, w: 60, h: 124 } }, // Rising launcher: from the floor in front up past the head (the shared box sat above a standing foe's head, so L,H never connected)
  lhl: { ends: true, clip: 'lhl', f: [11, 5, 20], link: 0, stun: 30, travel: { at: -2, vx: 3, vy: -8 } },
  lhh: { ends: true, clip: 'lhh', f: [19, 6, 21], link: 0, stun: 33 },
  // H branch
  sideHeavy: { clip: 'heavy', f: [20, 5, 18], link: 0, win: [21, 25, 36], routes: { light: 'hl', heavy: 'hh' }, stun: 30 },
  hl: { clip: 'hl', f: [11, 3, 16], link: 0, win: [11, 14, 24], routes: { light: 'hll', heavy: 'hlh' }, stun: 24 },
  hll: { ends: true, clip: 'hll', f: [11, 4, 15], link: 0, stun: 24, hb: { x: 58, y: -46, w: 44, h: 32 } }, // Iron ram: the blade driven forward at chest height (x 39..77, y -60..-32, plus a few px of grace)
  hlh: { ends: true, clip: 'hlh', f: [18, 5, 21], link: 0, stun: 30, travel: { at: 0, vx: 11 } },
  hh: { clip: 'hh', f: [20, 6, 20], link: 0, win: [21, 26, 38], routes: { light: 'hhl', heavy: 'hhh' }, stun: 30 },
  hhl: { ends: true, clip: 'hhl', f: [13, 6, 17], link: 0, stun: 25, hb: { x: 0, y: -30, w: 150, h: 56, centred: true } }, // Reversing cut: continues H→H's turn: falls behind, wheels under, up the front (low sweep, both sides)
  hhh: { ends: true, clip: 'hhh', f: [24, 6, 22], link: 0, stun: 36, travel: { at: -8, vx: 3, vy: -7 } },
  // Dash attacks start a branch: the light one acts as L, the heavy one as H.
  // Ghost Step: the box reaches the blade's low cut in front (x 40-82) and still covers the body you pass through.
  ghostStep: { clip: 'dashLight', f: [11, 4, 15], link: 0, win: [12, 15, 26], routes: { light: 'sideLight', heavy: 'upHeavy' }, stun: 18, hb: { x: 20, y: -40, w: 130, h: 60 } },
  dashThrust: { clip: 'dashHeavy', f: [14, 6, 20], link: 0, win: [15, 19, 32], routes: { light: 'hl', heavy: 'hh' }, stun: 27 },
  // Moves outside the strings, slowed to the rig's parryable timings.
  downLight: { clip: 'l2', f: [11, 4, 14], link: 0, stun: 24 },
  upLight: { clip: 'l1', f: [14, 4, 13], link: 0, stun: 21 },
  airLight: { clip: 'jumpLight', f: [8, 5, 8], link: 0, stun: 18, hb: AIR_SLASH_HB }, // Aerial crescent: over the top, down the front diagonal
  upAirLight: { clip: 'jumpLight', f: [8, 5, 8], link: 0, stun: 18, hb: AIR_SLASH_HB },
  // Overheads (Ethan, 8 Dec): every Duelist air attack comes down over a held guard; the air heavies are the
  // Leaping slash, which also BREAKS a guard on contact. Long recovery = the low finish held until landing.
  airHeavy: { clip: 'jumpHeavy', f: [16, 10, 34], link: 0, stun: 33, hb: { x: 40, y: -52, w: 100, h: 116 } }, // Leaping slash: hop, wheel over the top and down the front
  upAirHeavy: { clip: 'jumpHeavy', f: [16, 10, 34], link: 0, stun: 33, hb: { x: 40, y: -52, w: 100, h: 116 } },
  downAirHeavy: { clip: 'jumpHeavy', f: [16, 10, 34], link: 0, stun: 33, hb: { x: 40, y: -52, w: 100, h: 116 } },
  downAirLight: { clip: 'jumpLight', f: [8, 5, 8], link: 0, stun: 18, hb: AIR_SLASH_HB },
};

export const duelistNode = (moveName: string): TreeNode | undefined => DUELIST_TREE[moveName];
