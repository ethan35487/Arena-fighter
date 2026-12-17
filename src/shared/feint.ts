// Feint (Duelist mastery level 10 sidegrade, Ethan approved 9 Dec): tap I during a grounded heavy's windup to
// cancel it. The cancel throws a fake parry glint, then a short recovery with no guard. It baits a tapped parry
// into a whiff; holding guard beats it. Limited per life, and the trim flickers on the cancel so a sharp player
// can read it. Options, not power: no hitbox, no damage, and a recovery that can be punished.
// Shared sim code: deterministic, plain data only.

import type { Player } from './sim';
import { kitOf } from './fighterKit';

/** Feints a fighter gets per life (refilled on respawn). */
export const FEINTS_PER_LIFE = 3;
/** Frames after the cancel before the feinter can act again (no guard, no parry: the punish window). */
export const FEINT_RECOVERY = 8;
/** Frames of the fake glint at the start of the recovery (matches the real glint's 8f-to-2f lead). */
export const FEINT_GLINT = 6;
/** Loadout variant name that turns Feint on (progression.ts MOVE_UNLOCKS). */
export const FEINT_VARIANT = 'feint';

/**
 * Can this fighter feint the swing they're in, on move frame f? A fighter whose kit has Feint, with it equipped and a feint left,
 * on the ground, during the windup (any frame before the hitbox) of a heavy-input grounded heavy. Dash attacks
 * and air heavies (the Leaping slash overhead) commit.
 */
export function canFeint(p: Player, f: number, heavyInput: boolean, dashAttack: boolean): boolean {
  return kitOf(p).feint && p.variants.feint === FEINT_VARIANT && p.feints > 0 && p.grounded
    && heavyInput && !dashAttack && f <= p.mvStartup;
}
