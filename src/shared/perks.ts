// Loadout perks. Every perk is a sidegrade: one clear upside, one real cost.
// Perks are pure data; the sim reads the combined PerkMods, never perk ids.
//
// Rules that keep 3-8 player brawls fair:
//  - Max 3 perks, and at most one perk per tag (no stacking the same stat).
//  - Damage and knockback multipliers stay within 15% of 1.0 (they decide who dies in a
//    pile-up); movement and guard multipliers within 35%.
//  - Most perks come in mirrored pairs (Snap Dash / Phase Step, Hair Trigger / Bulwark,
//    Featherframe / Anchor Core), so every build gives something up.

import type { Arch } from './sim';
import { FEATURES } from './config';

export type PerkTag = 'dash' | 'guard' | 'weight' | 'output' | 'target' | 'combo' | 'weapon' | 'heavy';

export interface PerkDef {
  /** Unlock id, namespaced as the mastery model expects. */
  id: `perk:${string}`;
  name: string;
  tag: PerkTag;
  plus: string;
  minus: string;
  /** Account mastery level (sum of fighter levels, so 4 for a new player) that unlocks it. 0 = starter perk. */
  level: number;
  /** Fighters who can't equip it because their kit already does the same thing. */
  excludes?: Arch[];
  mods: Partial<PerkMods>;
}

/** Combined numeric effect of a loadout. Neutral values do nothing. */
export interface PerkMods {
  dashCdAdd: number;
  dashSpeedMul: number;
  dodgeIframeAdd: number;
  parryWindowAdd: number;
  shieldMul: number;
  airSpeedMul: number;
  jumpMul: number;
  kbTakenMul: number;
  dmgDealtMul: number;
  dmgTakenMul: number;
  /** Knockback you deal to the current leader / to everyone else. */
  leaderKbMul: number;
  otherKbMul: number;
  cancelWindowAdd: number;
  lightDmgAdd: number;
  swordDmgAdd: number;
  thrownDmgAdd: number;
  throwSpeedMul: number;
  heavyArmor: number;
  heavyStartupAdd: number;
}

export const NEUTRAL_MODS: PerkMods = {
  dashCdAdd: 0, dashSpeedMul: 1, dodgeIframeAdd: 0, parryWindowAdd: 0, shieldMul: 1,
  airSpeedMul: 1, jumpMul: 1, kbTakenMul: 1, dmgDealtMul: 1, dmgTakenMul: 1,
  leaderKbMul: 1, otherKbMul: 1, cancelWindowAdd: 0, lightDmgAdd: 0, swordDmgAdd: 0,
  thrownDmgAdd: 0, throwSpeedMul: 1, heavyArmor: 0, heavyStartupAdd: 0,
};

export const MAX_PERKS = 3;

const ALL_PERKS: PerkDef[] = [
  // Starters: everyone has these from match one, so a new player's loadout is never empty.
  {
    id: 'perk:snap-dash', name: 'Snap Dash', tag: 'dash', level: 0,
    plus: 'Dash cooldown 36 → 24 frames', minus: 'Dash travels 20% less',
    mods: { dashCdAdd: -12, dashSpeedMul: 0.8 },
  },
  {
    id: 'perk:bulwark', name: 'Bulwark', tag: 'guard', level: 0,
    plus: 'Shield holds 35% more', minus: 'Parry window 3 frames shorter',
    mods: { shieldMul: 1.35, parryWindowAdd: -3 },
  },
  {
    id: 'perk:chain-link', name: 'Chain Link', tag: 'combo', level: 0,
    plus: 'Cancel window +4 frames', minus: 'Light attacks deal 1 less damage',
    mods: { cancelWindowAdd: 4, lightDmgAdd: -1 },
  },
  // Earned through account mastery.
  {
    id: 'perk:hair-trigger', name: 'Hair Trigger', tag: 'guard', level: 5,
    plus: 'Parry window +3 frames', minus: 'Shield holds 30% less',
    mods: { parryWindowAdd: 3, shieldMul: 0.7 },
  },
  {
    id: 'perk:featherframe', name: 'Featherframe', tag: 'weight', level: 6,
    plus: 'Air speed +12%, jumps +6%', minus: 'You take 10% more knockback',
    mods: { airSpeedMul: 1.12, jumpMul: 1.06, kbTakenMul: 1.1 },
  },
  {
    id: 'perk:phase-step', name: 'Phase Step', tag: 'dash', level: 7,
    plus: 'Dodge invincibility +3 frames', minus: 'Dash cooldown +14 frames',
    mods: { dodgeIframeAdd: 3, dashCdAdd: 14 },
  },
  {
    id: 'perk:bounty-hunter', name: 'Bounty Hunter', tag: 'target', level: 8,
    plus: '+15% knockback against the leader', minus: '−5% knockback against everyone else',
    mods: { leaderKbMul: 1.15, otherKbMul: 0.95 },
  },
  {
    id: 'perk:anchor-core', name: 'Anchor Core', tag: 'weight', level: 10,
    plus: 'You take 10% less knockback', minus: 'Air speed −10%, jumps −6%',
    mods: { kbTakenMul: 0.9, airSpeedMul: 0.9, jumpMul: 0.94 },
  },
  {
    id: 'perk:scavenger', name: 'Scavenger', tag: 'weapon', level: 12,
    plus: 'Thrown sword flies 25% faster, +3 damage', minus: 'Held-sword attacks deal 1 less damage',
    mods: { throwSpeedMul: 1.25, thrownDmgAdd: 3, swordDmgAdd: -1 },
  },
  {
    id: 'perk:iron-frame', name: 'Iron Frame', tag: 'heavy', level: 14, excludes: ['brawler'],
    plus: 'Heavy attacks shrug off hits of 5 damage or less', minus: 'Heavy attacks start 2 frames slower',
    mods: { heavyArmor: 5, heavyStartupAdd: 2 },
  },
  {
    id: 'perk:overclock', name: 'Overclock', tag: 'output', level: 16,
    plus: 'You deal 10% more damage', minus: 'You take 10% more damage',
    mods: { dmgDealtMul: 1.1, dmgTakenMul: 1.1 },
  },
];

/** Perks that only buff throwing are left out while throwing is off (saved loadouts drop them). */
const THROW_PERKS = new Set(['perk:scavenger']);
export const PERKS: PerkDef[] = ALL_PERKS.filter((p) => FEATURES.throwing || !THROW_PERKS.has(p.id));

const BY_ID = new Map<string, PerkDef>(PERKS.map((p) => [p.id, p]));

export function perkById(id: string): PerkDef | undefined {
  return BY_ID.get(id);
}

/**
 * The mastery model's Unlock shape (see progression.ts), so isUnlocked(profile, unlock)
 * works on perks without progression.ts importing this file.
 */
export const PERK_UNLOCKS = PERKS.map((p) => ({ id: p.id, fighter: 'any' as const, level: p.level, name: p.name, desc: `${p.plus}. ${p.minus}.` }));

/**
 * Clamp a loadout to known perks the fighter can use: max 3, one per tag, no duplicates.
 * Later entries lose to earlier ones. Unlock checks happen on the client (honour system in v1).
 */
export function sanitizePerks(input: unknown, arch: Arch): string[] {
  if (!Array.isArray(input)) return [];
  const out: string[] = [];
  const tags = new Set<PerkTag>();
  for (const id of input) {
    if (out.length >= MAX_PERKS) break;
    const p = typeof id === 'string' ? BY_ID.get(id) : undefined;
    if (!p || tags.has(p.tag) || p.excludes?.includes(arch)) continue;
    tags.add(p.tag);
    out.push(p.id);
  }
  return out;
}

/** Combine a loadout's perks. Adds add, multipliers multiply (one per tag keeps them small). */
export function perkMods(ids: readonly string[], arch: Arch): PerkMods {
  const m: PerkMods = { ...NEUTRAL_MODS };
  for (const id of sanitizePerks(ids, arch)) {
    for (const [k, v] of Object.entries(BY_ID.get(id)!.mods) as [keyof PerkMods, number][]) {
      if (k.endsWith('Mul')) m[k] *= v;
      else m[k] += v;
    }
  }
  return m;
}
