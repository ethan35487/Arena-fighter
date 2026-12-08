// Per-player match counters shown on the results screen, so playtests show which mechanics actually get used.
// Count only: nothing in the sim reads these back. Shared sim code: deterministic, plain data only.

export interface MatchStats {
  /** Parries landed (perfect and late together) and how many of them were perfect. */
  parries: number;
  perfectParries: number;
  /** Attacks blocked (not parried). */
  blocks: number;
  /** Guards broken in others: a full meter or a leaping slash. */
  guardBreaks: number;
  /** Times this player hit the hit-stun cap and burst out. */
  bursts: number;
  /** Overhead attacks that landed over a held guard. */
  overheads: number;
  /** Most parries in one chain (1 = a lone parry, up to PARRY_CHAIN_MAX + 1). */
  bestChain: number;
  /** Ripostes that connected. */
  ripostes: number;
}

export function emptyStats(): MatchStats {
  return { parries: 0, perfectParries: 0, blocks: 0, guardBreaks: 0, bursts: 0, overheads: 0, bestChain: 0, ripostes: 0 };
}
