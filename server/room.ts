import { diff, KEYFRAME_EVERY } from '../src/shared/delta';
import type { WebSocket } from 'ws';
import { createMatch, forfeit, step, Arch, ARCHETYPES, GameEvent, GameState } from '../src/shared/sim';
import { DEFAULT_CONFIG, GameConfig, sanitizeConfig } from '../src/shared/config';
import type { LobbyPlayer, ServerMsg } from '../src/shared/protocol';
import { emptyLoadout, Loadout, sanitizeLoadout } from '../src/shared/progression';
import { botInput, BotBrain } from './bot';
import { sanitizePerks } from '../src/shared/perks';
import { trimSlots } from '../src/shared/cosmetics';

const SNAPSHOT_EVERY = 2; // 30 snapshots per second; clients predict in between
const MAX_QUEUE = 6;

export interface Member {
  id: number;
  name: string;
  arch: Arch;
  tapJump: boolean;
  bot: boolean;
  /** Honour system: no accounts, so unlocks can't be verified; only the shape is clamped. */
  loadout: Loadout;
  ws: WebSocket | null;
  queue: { s: number; b: number }[];
  lastBtn: number;
  ack: number;
  brain: BotBrain;
  /** Got the last snapshot, so the next one can be a delta against it. */
  synced?: boolean;
}

export class Room {
  members: Member[] = [];
  hostId = -1;
  phase: 'lobby' | 'playing' = 'lobby';
  config: GameConfig = { ...DEFAULT_CONFIG };
  state: GameState | null = null;
  private pendingEvents: GameEvent[] = [];
  /** The last snapshot sent (as plain JSON), the base for the next delta; and snapshots sent this match. */
  private lastSent: unknown = null;
  private snapCount = 0;
  private nextBotId = -1;

  constructor(public code: string) {}

  get humans() {
    return this.members.filter((m) => !m.bot);
  }

  add(m: Member) {
    this.members.push(m);
    if (this.hostId < 0) this.hostId = m.id;
    this.broadcastLobby();
    if (this.phase === 'playing' && this.state && m.ws) this.send(m, { t: 'start', state: this.state });
  }

  remove(id: number) {
    this.members = this.members.filter((m) => m.id !== id);
    if (this.state) forfeit(this.state, id);
    if (this.hostId === id) this.hostId = this.humans[0]?.id ?? -1;
    if (this.humans.length === 0) this.members = []; // bots leave with the last human
    this.broadcastLobby();
  }

  addBot() {
    if (this.members.length >= this.config.maxPlayers || this.phase !== 'lobby') return;
    const id = this.nextBotId--;
    const n = this.members.filter((m) => m.bot).length + 1;
    this.members.push({
      id, name: `Bot ${n}`, arch: ARCHETYPES[(n - 1) % 4], tapJump: true, bot: true, loadout: emptyLoadout(), ws: null,
      queue: [], lastBtn: 0, ack: 0, brain: { last: 0, cooldown: 0 },
    });
    this.broadcastLobby();
  }

  removeBot() {
    if (this.phase !== 'lobby') return;
    const bots = this.members.filter((m) => m.bot);
    const last = bots[bots.length - 1];
    if (last) this.members = this.members.filter((m) => m !== last);
    this.broadcastLobby();
  }

  start() {
    if (this.members.length < 1) return;
    const players = this.members.slice(0, this.config.maxPlayers);
    this.state = createMatch(players.map((m) => ({ id: m.id, name: m.name, arch: m.arch, bot: m.bot, tapJump: m.tapJump, loadout: this.matchLoadout(m) })), this.config);
    for (const m of this.members) {
      m.queue = [];
      m.lastBtn = 0;
      m.brain = { last: 0, cooldown: 0 };
    }
    this.phase = 'playing';
    this.pendingEvents = [];
    this.lastSent = null;
    this.snapCount = 0;
    for (const m of this.members) m.synced = false;
    this.broadcast({ t: 'start', state: this.state });
    this.broadcastLobby();
  }

  /** The loadout used in a match: re-clamped, with perks dropped when the host turned them off. */
  private matchLoadout(m: Member) {
    const l = sanitizeLoadout(m.arch, m.loadout);
    l.perks = this.config.perks ? sanitizePerks(l.perks, m.arch) : [];
    return l;
  }

  toLobby() {
    this.phase = 'lobby';
    this.state = null;
    this.broadcastLobby();
  }

  input(id: number, seq: number, b: number) {
    const m = this.members.find((x) => x.id === id);
    if (!m || !Number.isInteger(seq) || !Number.isInteger(b)) return;
    m.queue.push({ s: seq, b: b & 0xffff });
    if (m.queue.length > MAX_QUEUE) m.queue.splice(0, m.queue.length - 2); // client running fast or a lag spike: catch up
  }

  tick() {
    const s = this.state;
    if (this.phase !== 'playing' || !s) return;
    const inputs: Record<number, number> = {};
    for (const m of this.members) {
      if (m.bot) {
        const p = s.players.find((q) => q.id === m.id);
        if (p) inputs[m.id] = botInput(s, p, m.brain);
        continue;
      }
      const next = m.queue.shift();
      if (next) {
        m.lastBtn = next.b;
        m.ack = next.s;
      }
      inputs[m.id] = m.lastBtn;
    }
    step(s, inputs);
    this.pendingEvents.push(...s.events);
    if (s.frame % SNAPSHOT_EVERY === 0 || s.phase === 'ended') {
      const ev = this.pendingEvents;
      this.pendingEvents = [];
      // Serialise the shared parts once; only the input ack differs per player. Players who got the previous
      // snapshot get a delta against it; a keyframe every KEYFRAME_EVERY snapshots heals any drift.
      const json = JSON.stringify(s);
      const cur = JSON.parse(json);
      const base = this.lastSent as { frame: number } | null;
      const key = !base || this.snapCount % KEYFRAME_EVERY === 0 || s.phase === 'ended';
      const evs = JSON.stringify(ev);
      const full = `,"ev":${evs},"state":${json}}`;
      const delta = key ? '' : `,"ev":${evs},"base":${base!.frame},"d":${JSON.stringify(diff(base, cur) ?? {})}}`;
      for (const m of this.members) {
        if (!m.ws) continue;
        if (m.ws.readyState !== 1) { m.synced = false; continue; }
        m.ws.send(`{"t":"snap","ack":${m.ack}${!key && m.synced ? delta : full}`);
        m.synced = true;
      }
      this.lastSent = cur;
      this.snapCount++;
    }
  }

  setConfig(c: Partial<GameConfig>) {
    if (this.phase !== 'lobby') return;
    this.config = sanitizeConfig({ ...this.config, ...c });
    this.broadcastLobby();
  }

  broadcastLobby() {
    const inMatch = new Set(this.state?.players.map((p) => p.id) ?? []);
    const trims = trimSlots(this.members.slice(0, this.config.maxPlayers).map((m) => m.loadout.cosmetics.trim));
    const players: LobbyPlayer[] = this.members.map((m, i) => ({ id: m.id, name: m.name, arch: m.arch, bot: m.bot, inMatch: inMatch.has(m.id), perks: this.config.perks ? sanitizePerks(m.loadout.perks, m.arch) : [], trim: trims[i] ?? i % 8 }));
    this.broadcast({ t: 'lobby', players, host: this.hostId, phase: this.phase, config: this.config });
  }

  broadcast(msg: ServerMsg) {
    const data = JSON.stringify(msg);
    for (const m of this.members) if (m.ws && m.ws.readyState === 1) m.ws.send(data);
  }

  send(m: Member, msg: ServerMsg) {
    if (m.ws && m.ws.readyState === 1) m.ws.send(JSON.stringify(msg));
  }
}
