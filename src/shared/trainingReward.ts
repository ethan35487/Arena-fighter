// Training completion and its reward (Ethan, 8 Dec): clearing every drill lets the player pick ONE cosmetic
// and ONE perk or move variant, opened early. Every option is already a sidegrade on the mastery ladder, so the
// reward gives choice, not power. Picks are permanent and live in the profile (and so in the save code).
// Pure functions on plain data.

import type { Arch } from './sim';
import { isUnlocked, moveUnlocksFor, MAX_LEVEL, Profile, TrainingProgress, Unlock, UnlockId } from './progression';
import { COSMETICS, Cosmetic, cosmeticsFor, SLOTS } from './cosmetics';
import { PERK_UNLOCKS } from './perks';
import { CORE_DRILLS } from './training';

export const TRAINING_IDS: string[] = CORE_DRILLS.map((d) => d.id);

const progress = (p: Profile): TrainingProgress => p.training ?? { cleared: [], picks: [] };

/** How many of the current drills this profile has cleared. */
export const clearedCount = (p: Profile) => TRAINING_IDS.filter((id) => progress(p).cleared.includes(id)).length;
export const trainingComplete = (p: Profile) => clearedCount(p) === TRAINING_IDS.length;
export const rewardClaimed = (p: Profile) => progress(p).picks.length > 0;

/** Returns a new profile with drill `id` marked cleared. */
export function markCleared(p: Profile, id: string): Profile {
  const t = progress(p);
  if (t.cleared.includes(id)) return p;
  return { ...p, training: { ...t, cleared: [...t.cleared, id] } };
}

export interface RewardOptions {
  cosmetics: Cosmetic[];
  /** Perks (any fighter) and this fighter's move variants. */
  abilities: Unlock[];
}

/**
 * What the reward can open: anything still locked. Mastery-20 prestige cosmetics stay earned-only, because
 * they mark a mastered fighter on the nameplate.
 */
export function rewardOptions(p: Profile, arch: Arch): RewardOptions {
  const cosmetics = SLOTS.flatMap((slot) => cosmeticsFor(arch, slot)).filter((c) => c.level < MAX_LEVEL && !isUnlocked(p, c));
  const abilities = [...PERK_UNLOCKS, ...moveUnlocksFor(arch)].filter((u) => !isUnlocked(p, u));
  return { cosmetics, abilities };
}

/**
 * Claims the reward: one cosmetic and one ability from rewardOptions (a kind with no options left can be
 * skipped). Returns null if Training isn't complete, the reward was already claimed, or a pick isn't allowed.
 */
export function claimReward(p: Profile, arch: Arch, cosmetic: string | null, ability: string | null): Profile | null {
  if (!trainingComplete(p) || rewardClaimed(p)) return null;
  const o = rewardOptions(p, arch);
  const okLook = cosmetic ? o.cosmetics.some((c) => c.id === cosmetic) : o.cosmetics.length === 0;
  const okAbility = ability ? o.abilities.some((u) => u.id === ability) : o.abilities.length === 0;
  if (!okLook || !okAbility) return null;
  const picks = [cosmetic, ability].filter((x): x is UnlockId => !!x);
  if (!picks.length) return null;
  return { ...p, training: { ...progress(p), picks } };
}

/** Display names of the claimed picks. */
export function rewardNames(p: Profile): string[] {
  const all: Unlock[] = [...COSMETICS, ...PERK_UNLOCKS, ...(['duelist', 'brawler', 'skirmisher', 'warden'] as Arch[]).flatMap(moveUnlocksFor)];
  return progress(p).picks.map((id) => all.find((u) => u.id === id)?.name ?? id);
}
