// Guard-break windup timing, shared by the stick-figure renderer and the Duelist rig view.
import type { Player } from '../shared/sim';

/** A guard-break Heavy is winding up (the glyph is showing). */
export const tellOn = (p: Player | undefined): boolean => !!p && p.mode === 'attack' && p.gbreak && p.moveFrame <= p.mvStartup;

/** 0..1 through a guard-break Heavy's windup, or 0. */
export function tellU(p: Player): number {
  return tellOn(p) ? Math.min(1, p.moveFrame / Math.max(1, p.mvStartup)) : 0;
}
