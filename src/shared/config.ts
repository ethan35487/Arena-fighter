// Match rules. Everything the brief left open lives here so it can be tuned
// (and the host can change the most important ones from the room lobby).

export type LeaderRule = 'kills' | 'lives' | 'off';

export interface GameConfig {
  maxPlayers: number;
  startingLives: number;
  maxLives: number;
  /** Frames after a hit during which the hitter gets credit for a death (60 = 1 s). */
  killCreditFrames: number;
  leaderRule: LeaderRule;
  /** Seconds before sudden death starts. 0 disables it. */
  suddenDeathSeconds: number;
  /** Seconds it takes the blast zones to shrink to their minimum during sudden death. */
  suddenDeathShrinkSeconds: number;
  respawnDelayFrames: number;
  respawnInvulnFrames: number;
  /** How many frames an early button press is remembered. */
  inputBufferFrames: number;
  /** Most frames a J or K press waits while you're locked in your own move (inputHold.ts), on top of the buffer. */
  inputHoldFrames: number;
  /** Loadout perks on or off for this room (host rule). */
  perks: boolean;
}

export const DEFAULT_CONFIG: GameConfig = {
  maxPlayers: 8,
  startingLives: 3,
  maxLives: 3,
  killCreditFrames: 300,
  leaderRule: 'kills',
  suddenDeathSeconds: 180,
  suddenDeathShrinkSeconds: 60,
  respawnDelayFrames: 90,
  respawnInvulnFrames: 120,
  inputBufferFrames: 5,
  inputHoldFrames: 24,
  perks: true,
};

export const TICK_RATE = 60;

/** Only these fields can be changed from the lobby; values are clamped. */
export function sanitizeConfig(input: Partial<GameConfig>): GameConfig {
  const c = { ...DEFAULT_CONFIG };
  const lives = Number(input.startingLives);
  if (Number.isFinite(lives)) c.startingLives = c.maxLives = Math.max(1, Math.min(5, Math.round(lives)));
  if (input.leaderRule === 'kills' || input.leaderRule === 'lives' || input.leaderRule === 'off') c.leaderRule = input.leaderRule;
  const sd = Number(input.suddenDeathSeconds);
  if (Number.isFinite(sd)) c.suddenDeathSeconds = Math.max(0, Math.min(900, Math.round(sd)));
  if (typeof input.perks === 'boolean') c.perks = input.perks;
  return c;
}
