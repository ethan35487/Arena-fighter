// Which archetypes can be picked today. Owns the one list the lobby UI and the server share, so a
// fighter without a finished rig, moves and mastery can't be chosen by a client, a stale save or a bot.
// Rule: the first entry is the fallback for anything unknown or locked.
import { ARCHETYPES } from './sim';
import type { Arch } from './sim';

/** Fighters that are finished and selectable. Add one here when its rig, moves and mastery ship. */
export const PLAYABLE_ARCHETYPES: readonly Arch[] = ['duelist'];

/** The archetype to use for an untrusted value: itself if playable, otherwise the first playable one. */
export function playableArch(a: unknown): Arch {
  return ARCHETYPES.includes(a as Arch) && PLAYABLE_ARCHETYPES.includes(a as Arch) ? (a as Arch) : PLAYABLE_ARCHETYPES[0];
}
