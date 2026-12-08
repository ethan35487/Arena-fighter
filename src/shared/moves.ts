// Frame data. Frames are counted from 1: startup frames come first, then active
// frames (the hitbox is live), then recovery. Angles are in degrees with 0 pointing
// forward and 90 straight up; they are mirrored for players facing left.

export type Tier = 1 | 2 | 3; // light, heavy, special. Cancels go up a tier on hit.

export interface Hitbox {
  x: number; // forward offset of the box centre from the feet
  y: number; // vertical offset (negative is up)
  w: number;
  h: number;
}

export interface Move {
  name: string;
  tier: Tier;
  aerial: boolean;
  startup: number;
  active: number;
  recovery: number;
  dmg: number;
  /** Knockback = base + victimDamage * growth. */
  base: number;
  growth: number;
  angle: number;
  hb: Hitbox;
  /** Hits with this much damage or less are absorbed during startup and active frames. */
  armor?: number;
  shieldDmg?: number;
  landLag?: number;
  /** Hits both sides (the box is centred on the player). */
  centred?: boolean;
}

const m = (name: string, tier: Tier, aerial: boolean, f: [number, number, number], dmg: number, base: number, growth: number, angle: number, hb: Hitbox, extra: Partial<Move> = {}): Move => ({
  name, tier, aerial, startup: f[0], active: f[1], recovery: f[2], dmg, base, growth, angle, hb, ...extra,
});

/** Unarmed moveset, shared by every archetype. */
const UNARMED: Record<string, Move> = {
  jab: m('jab', 1, false, [3, 3, 8], 3, 4, 0.03, 30, { x: 32, y: -46, w: 38, h: 22 }),
  sideLight: m('sideLight', 1, false, [5, 3, 11], 5, 5, 0.06, 35, { x: 40, y: -36, w: 46, h: 22 }),
  upLight: m('upLight', 1, false, [4, 4, 10], 4, 6, 0.05, 86, { x: 6, y: -86, w: 54, h: 32 }),
  downLight: m('downLight', 1, false, [4, 3, 9], 4, 5, 0.04, 72, { x: 34, y: -12, w: 50, h: 18 }),
  sideHeavy: m('sideHeavy', 2, false, [12, 4, 20], 13, 8, 0.24, 38, { x: 44, y: -40, w: 60, h: 30 }),
  upHeavy: m('upHeavy', 2, false, [10, 5, 20], 12, 8, 0.23, 88, { x: 4, y: -92, w: 64, h: 42 }),
  downHeavy: m('downHeavy', 2, false, [11, 4, 22], 12, 8, 0.2, 18, { x: 0, y: -16, w: 120, h: 24 }, { centred: true }),
  airLight: m('airLight', 1, true, [4, 6, 10], 5, 4, 0.05, 45, { x: 0, y: -36, w: 74, h: 54 }, { centred: true, landLag: 4 }),
  upAirLight: m('upAirLight', 1, true, [4, 4, 10], 5, 5, 0.06, 86, { x: 0, y: -84, w: 54, h: 32 }, { landLag: 4 }),
  downAirLight: m('downAirLight', 1, true, [5, 4, 12], 6, 4, 0.05, -60, { x: 6, y: 8, w: 40, h: 30 }, { landLag: 6 }),
  airHeavy: m('airHeavy', 2, true, [9, 4, 16], 11, 7, 0.21, 40, { x: 42, y: -40, w: 56, h: 40 }, { landLag: 8 }),
  upAirHeavy: m('upAirHeavy', 2, true, [8, 4, 16], 10, 7, 0.2, 90, { x: 0, y: -88, w: 66, h: 38 }, { landLag: 8 }),
  downAirHeavy: m('downAirHeavy', 2, true, [12, 4, 18], 12, 6, 0.17, -90, { x: 0, y: 10, w: 44, h: 38 }, { landLag: 10 }),
  // Specials (tier 3). Up-special is the recovery move.
  upSpecial: m('upSpecial', 3, true, [3, 12, 16], 6, 6, 0.05, 80, { x: 0, y: -50, w: 54, h: 64 }, { landLag: 8 }),
  sideSpecial: m('sideSpecial', 3, true, [8, 6, 16], 8, 6, 0.1, 35, { x: 30, y: -40, w: 54, h: 42 }, { landLag: 8 }),
  // Duelist slot moves: picked by the sim, not by pickMove. Defaults first, then the
  // mastery sidegrades (see progression.ts). Different jobs, never strictly stronger.
  finisher: m('finisher', 1, false, [6, 3, 15], 6, 7, 0.11, 28, { x: 46, y: -42, w: 62, h: 18 }), // Stepping Thrust
  finisherRise: m('finisherRise', 1, false, [5, 4, 15], 6, 8, 0.08, 84, { x: 22, y: -62, w: 50, h: 60 }), // Crescent Rise
  finisherRecoil: m('finisherRecoil', 1, false, [5, 3, 9], 4, 6, 0.07, 35, { x: 38, y: -40, w: 52, h: 22 }, { shieldDmg: 4 }), // Recoil Cut
  dashThrust: m('dashThrust', 2, false, [10, 4, 20], 12, 8, 0.22, 70, { x: 38, y: -58, w: 68, h: 104 }), // Run-up Uppercut: cuts from the floor up the front diagonal and pops them up
  ghostStep: m('ghostStep', 2, false, [4, 8, 16], 8, 6, 0.12, 45, { x: 0, y: -36, w: 70, h: 60 }, { centred: true }), // Ghost Step
  // Duelist combo-tree moves, reached only through strings (see duelistTree.ts for timing and routes).
  hl: m('hl', 1, false, [11, 3, 16], 4, 4, 0.04, 30, { x: 24, y: -44, w: 32, h: 22 }, { shieldDmg: 8 }), // Pommel strike
  hh: m('hh', 2, false, [20, 6, 20], 11, 7, 0.16, 76, { x: 18, y: -74, w: 72, h: 64 }, { shieldDmg: 20 }), // Rising crescent
  lhl: m('lhl', 1, false, [11, 5, 20], 5, 7, 0.06, 72, { x: 34, y: -72, w: 52, h: 44 }), // Sky-piercer
  lhh: m('lhh', 2, false, [19, 6, 21], 12, 8, 0.18, -70, { x: 32, y: -50, w: 72, h: 64 }), // Meteor wheel (spike)
  hll: m('hll', 1, false, [11, 4, 15], 5, 6, 0.05, 80, { x: 38, y: -10, w: 62, h: 20 }, { shieldDmg: 3 }), // Low sweep
  hlh: m('hlh', 2, false, [18, 5, 21], 10, 7, 0.18, 30, { x: 40, y: -62, w: 76, h: 92 }), // Passing moon-cut: one wide wheel over the top, high front to low front
  hhl: m('hhl', 2, false, [13, 6, 17], 9, 7, 0.14, 40, { x: 0, y: -40, w: 124, h: 36 }, { centred: true }), // Turning cut
  hhh: m('hhh', 2, false, [24, 6, 22], 15, 9, 0.24, 50, { x: 40, y: -32, w: 72, h: 64 }), // Rending leap
  // Perfect-parry counter, picked by the sim (a light inside the riposte window). Guaranteed on the full
  // parry stagger: 20f window + 8f startup < 36f stun. Hits at f8, the movement-light floor.
  riposte: m('riposte', 1, false, [8, 4, 20], 9, 8, 0.12, 40, { x: 44, y: -40, w: 80, h: 50 }),
  // Throwing the held weapon. The weapon leaves the hand on the last startup frame.
  throw: m('throw', 1, true, [5, 0, 10], 0, 0, 0, 0, { x: 0, y: 0, w: 0, h: 0 }),
};

/** The sword makes every normal reach further and hit harder. Same base moveset for everyone. */
function swordify(mv: Move): Move {
  if (mv.tier === 3 || mv.name === 'throw') return mv;
  const heavy = mv.tier === 2;
  return {
    ...mv,
    name: 'sword_' + mv.name,
    startup: mv.startup + (heavy ? 1 : 0),
    dmg: mv.dmg + (heavy ? 4 : 2),
    growth: mv.growth * 1.08,
    hb: mv.centred
      ? { ...mv.hb, w: mv.hb.w + 50, h: mv.hb.h + 10 }
      : { x: mv.hb.x + 16, y: mv.hb.y, w: mv.hb.w + 32, h: mv.hb.h + 10 },
  };
}

const SWORD: Record<string, Move> = Object.fromEntries(Object.entries(UNARMED).map(([k, v]) => [k, swordify(v)]));

/** Moves that are triggered by the sim rather than chosen by input. */
export const SPECIAL_HITS = {
  /** Skirmisher + Sword: the dash is a cut that passes through enemies. */
  dashSlash: m('dashSlash', 2, false, [1, 9, 0], 7, 6, 0.1, 30, { x: 0, y: -36, w: 76, h: 62 }, { centred: true }),
  /** Warden + Sword: a successful parry triggers this guaranteed punish. */
  counterEdge: m('counterEdge', 2, false, [0, 1, 12], 12, 9, 0.2, 42, { x: 40, y: -40, w: 80, h: 50 }),
  /** A thrown sword. */
  thrownSword: m('thrownSword', 2, true, [0, 1, 0], 9, 7, 0.14, 32, { x: 0, y: 0, w: 46, h: 22 }),
};

export type Dir = 'neutral' | 'side' | 'up' | 'down';

export function pickMove(tier: Tier, dir: Dir, aerial: boolean, sword: boolean): Move {
  const set = sword ? SWORD : UNARMED;
  if (tier === 3) return set[dir === 'up' ? 'upSpecial' : 'sideSpecial'];
  const light = tier === 1;
  if (aerial) {
    if (dir === 'up') return set[light ? 'upAirLight' : 'upAirHeavy'];
    if (dir === 'down') return set[light ? 'downAirLight' : 'downAirHeavy'];
    return set[light ? 'airLight' : 'airHeavy'];
  }
  if (dir === 'up') return set[light ? 'upLight' : 'upHeavy'];
  if (dir === 'down') return set[light ? 'downLight' : 'downHeavy'];
  if (dir === 'side') return set[light ? 'sideLight' : 'sideHeavy'];
  return set[light ? 'jab' : 'sideHeavy'];
}

const ALL: Record<string, Move> = Object.fromEntries([...Object.values(UNARMED), ...Object.values(SWORD), ...Object.values(SPECIAL_HITS)].map((mv) => [mv.name, mv]));
export function moveByName(name: string): Move {
  return ALL[name];
}

