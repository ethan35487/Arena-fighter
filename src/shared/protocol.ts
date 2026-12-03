import type { Arch, GameEvent, GameState } from './sim';
import type { GameConfig } from './config';

export interface LobbyPlayer {
  id: number;
  name: string;
  arch: Arch;
  bot: boolean;
  inMatch: boolean;
}

export type ClientMsg =
  | { t: 'create'; name: string; arch: Arch; tapJump: boolean }
  | { t: 'join'; code: string; name: string; arch: Arch; tapJump: boolean }
  | { t: 'arch'; arch: Arch }
  | { t: 'config'; config: Partial<GameConfig> }
  | { t: 'addBot' }
  | { t: 'removeBot' }
  | { t: 'start' }
  | { t: 'toLobby' }
  | { t: 'in'; s: number; b: number };

export type ServerMsg =
  | { t: 'joined'; code: string; you: number; lanUrls: string[]; publicUrl: string | null }
  | { t: 'lobby'; players: LobbyPlayer[]; host: number; phase: 'lobby' | 'playing'; config: GameConfig }
  | { t: 'start'; state: GameState }
  | { t: 'snap'; state: GameState; ack: number; ev: GameEvent[] }
  | { t: 'error'; msg: string };
