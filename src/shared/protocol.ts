import type { Patch } from './delta';
import type { Arch, GameEvent, GameState } from './sim';
import type { GameConfig } from './config';
import type { Loadout } from './progression';

export interface LobbyPlayer {
  id: number;
  name: string;
  arch: Arch;
  bot: boolean;
  inMatch: boolean;
  /** Equipped perk ids, shown next to the name so every build is visible. */
  perks: string[];
  /** Trim colour index the player will have in the match (same rule as createMatch). */
  trim: number;
}

export type ClientMsg =
  | { t: 'create'; name: string; arch: Arch; tapJump: boolean; loadout?: Loadout }
  | { t: 'join'; code: string; name: string; arch: Arch; tapJump: boolean; loadout?: Loadout }
  | { t: 'arch'; arch: Arch; loadout?: Loadout }
  /** The loadout for the player's current fighter (moves, perks, cosmetics). */
  | { t: 'loadout'; loadout: Loadout }
  | { t: 'config'; config: Partial<GameConfig> }
  | { t: 'addBot' }
  | { t: 'removeBot' }
  | { t: 'start' }
  | { t: 'toLobby' }
  | { t: 'in'; s: number; b: number }
  /** Latency probe for the FPS/ping overlay; the server echoes c back. */
  | { t: 'ping'; c: number };

export type ServerMsg =
  | { t: 'joined'; code: string; you: number; lanUrls: string[]; publicUrl: string | null }
  | { t: 'lobby'; players: LobbyPlayer[]; host: number; phase: 'lobby' | 'playing'; config: GameConfig }
  | { t: 'start'; state: GameState }
  /** sv (once a second): [server tick ms, longest server loop gap ms, my queued inputs, starved ticks, dropped inputs]. */
  | { t: 'snap'; state: GameState; ack: number; ev: GameEvent[]; sv?: number[] }
  /** Delta snapshot: patch `d` turns the snapshot at frame `base` (the last one this player got) into this one. */
  | { t: 'snap'; d: Patch; base: number; ack: number; ev: GameEvent[]; state?: undefined; sv?: number[] }
  | { t: 'pong'; c: number }
  | { t: 'error'; msg: string };
