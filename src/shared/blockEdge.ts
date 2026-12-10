// Block edge (Ethan approved 10 Dec, thread "Make blocking worth pressing"): a block hands the defender the next
// move. The blocked attacker's next action (the link of a string, or the end of the swing) waits until the blocker
// has been out of block-stun for BLOCK_EDGE frames, the attacker recoils a little, and the blocker can swing straight
// out of a held guard for a short window. So block -> punish beats a mashed string, and the attacker's answer is a
// read (parry-cancel the punish, stop and guard, or go over the guard with an overhead).
// Shared sim code: deterministic, plain data only. Every attack stays parryable: nothing here touches the parry.

import type { Player } from './sim';
import { duelistNode } from './duelistTree';

/** Frames the blocker can act before the blocked attacker's next action (route link or end of the swing). */
export const BLOCK_EDGE = 8;
/** Minimum frames a blocked swing is stretched, whatever the blocker's stun (the old flat block lag). */
export const BLOCK_LAG = 5;
/** Frames after block-stun ends in which J/K/I comes straight out of a held guard (no guard-drop frames). */
export const BLOCK_REVERSAL = 12;
/** px the blocked attacker slides back from the blocker (grounded only), spread over BLOCK_RECOIL_FRAMES frames. */
export const BLOCK_RECOIL_PX = 10;
export const BLOCK_RECOIL_FRAMES = 6;

/**
 * Move frame of the attacker's next action without any block lag: the route's cancel point in a grounded Duelist
 * string (it comes out there, hit or whiff), otherwise the end of the swing.
 */
function nextActionFrame(att: Player): number {
  const node = att.arch === 'duelist' && att.grounded && att.move ? duelistNode(att.move) : undefined;
  if (node?.win && node.routes) return node.win[1] + (att.mvStartup - node.f[0]);
  return att.mvTotal - att.blockLag;
}

/** Move frame of a blocked swing's next action, block lag included (also where on-block special cancels open). */
export function blockedActionFrame(att: Player): number {
  return nextActionFrame(att) + att.blockLag;
}

/**
 * Frames to stretch the rest of a blocked swing (its recovery, link point and parry-cancel point) so the attacker
 * acts no sooner than BLOCK_EDGE frames after the blocker leaves `blockerStun` frames of block-stun.
 * The blocker acts on the update after their stun runs out (stun + 1); the attacker acts on the update that
 * reaches the stretched frame.
 */
export function blockLagFor(att: Player, blockerStun: number): number {
  return Math.max(BLOCK_LAG, att.moveFrame + blockerStun + 1 + BLOCK_EDGE - nextActionFrame(att));
}
