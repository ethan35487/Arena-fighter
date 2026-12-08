// Parry chain (Ethan approved 8 Dec, "let skilled solo players beat crowds"): back-to-back parries build stacks.
// Each successful parry (perfect or late) within PARRY_CHAIN_GAP of the previous one adds a stack, up to
// PARRY_CHAIN_MAX. Every stack widens the parry window and quickens the riposte. A whiffed parry, getting hit, or
// PARRY_CHAIN_GAP with no parry clears it. Only skill is rewarded: nothing here looks at how many foes there are.
// Shared sim code: deterministic, plain data only.

import type { GameState, Player } from './sim';

/** Most stacks a chain can hold. */
export const PARRY_CHAIN_MAX = 3;
/** Frames (1 s) allowed between two parries for the second to add a stack; also how long stacks last with no parry. */
export const PARRY_CHAIN_GAP = 60;
/** Frames added to the parry window per stack. */
export const PARRY_CHAIN_WINDOW = 2;
/** Frames taken off the riposte's startup per stack. */
export const PARRY_CHAIN_RIPOSTE = 2;
/** Fewest startup frames a riposte can have, whatever the stacks. */
const RIPOSTE_MIN_STARTUP = 2;

/** A parry landed this frame: a stack if it follows the last one closely enough. */
export function chainParry(s: GameState, p: Player) {
  const linked = s.frame - p.parryChainAt <= PARRY_CHAIN_GAP;
  p.parryChain = linked ? Math.min(PARRY_CHAIN_MAX, p.parryChain + 1) : 0;
  p.parryChainAt = s.frame;
}

/** The chain breaks (a whiffed parry or a hit taken). */
export function breakChain(p: Player) {
  p.parryChain = 0;
  p.parryChainAt = -PARRY_CHAIN_GAP - 1;
}

/** Stacks run out PARRY_CHAIN_GAP after the last parry. Runs every frame the fighter isn't frozen. */
export function decayChain(s: GameState, p: Player) {
  if (p.parryChain > 0 && s.frame - p.parryChainAt > PARRY_CHAIN_GAP) p.parryChain = 0;
}

/** Riposte startup with the chain's speed-up applied. */
export function chainedRiposteStartup(p: Player, startup: number) {
  return Math.max(RIPOSTE_MIN_STARTUP, startup - p.parryChain * PARRY_CHAIN_RIPOSTE);
}
