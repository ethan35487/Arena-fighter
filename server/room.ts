import { diff, KEYFRAME_EVERY } from '../src/shared/delta';
import type { WebSocket } from 'ws';
import { createMatch, forfeit, step, Arch, GameEvent, GameState } from '../src/shared/sim';
import { PLAYABLE_ARCHETYPES } from '../src/shared/roster';
import { DEFAULT_CONFIG, GameConfig, sanitizeConfig } from '../src/shared/config';
import type { LobbyPlayer, ServerMsg } from '../src/shared/protocol';
import { emptyLoadout, Loadout, sanitizeLoadout } from '../src/shared/progression';
import { botInput, BotBrain } from './bot';
import { sanitizePerks } from '../src/shared/perks';
import { trimSlots } from '../src/shared/cosmetics';

const SNAPSHOT_EVERY = 2; // 30 snapshots per second; clients predict in between
// Input jitter buffer. The server applies one input per tick. When inputs arrive late (Wi-Fi jitter) the queue runs
// dry and the server repeats the last buttons; when the server or the network stalls, inputs pile up. The old rule
// threw away all but 2 as soon as 7 were queued, so every hiccup dropped ticks of the player's own movement and their
// fighter rubber-banded. Now the queue keeps whatever cushion jitter needs and trims it one input at a time, and only
// when the cushion went unused for a whole window.
/** Trim one input when the queue never dropped below this many during the last TRIM_WINDOW ticks. */
export const TRIM_ABOVE = 3;
export const TRIM_WINDOW = 120;
/** A real disaster (several seconds behind): skip to the newest few. */
export const HARD_CAP = 90;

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
  /** Jitter-buffer bookkeeping and counters for the F3 overlay. */
  qMin?: number;
  qTicks?: number;
  starved?: number;
  dropped?: number;
}

/** Take this tick's input from a member's queue (see the jitter buffer note above). Returns undefined when it ran dry. */
export function takeInput(m: Member): { s: number; b: number } | undefined {
  const q = m.queue;
  if (q.length > HARD_CAP) { m.dropped = (m.dropped ?? 0) + q.length - 4; q.splice(0, q.length - 4); }
  m.qMin = Math.min(m.qMin ?? Infinity, q.length);
  m.qTicks = (m.qTicks ?? 0) + 1;
  if (m.qTicks >= TRIM_WINDOW) {
    if (m.qMin > TRIM_ABOVE) {
      // drop the oldest input that repeats its neighbour, so no press or release is lost
      let i = q.findIndex((x, k) => k + 1 < q.length && x.b === q[k + 1].b);
      if (i < 0) i = 0;
      q.splice(i, 1);
      m.dropped = (m.dropped ?? 0) + 1;
    }
    m.qMin = Infinity;
    m.qTicks = 0;
  }
  const next = q.shift();
  if (!next) m.starved = (m.starved ?? 0) + 1;
  return next;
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
  /** Server health for the F3 overlay, set by the main loop: average tick cost and longest gap between loop runs (ms). */
  static health = { tickMs: 0, gapMs: 0 };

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
      id, name: `Bot ${n}`, arch: PLAYABLE_ARCHETYPES[(n - 1) % PLAYABLE_ARCHETYPES.length], tapJump: true, bot: true, loadout: emptyLoadout(), ws: null,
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
      const next = takeInput(m);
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
        // once a second, with the keyframe: [tick ms, loop gap ms, queued inputs, starved ticks, dropped inputs]
        const sv = key ? `,"sv":[${Room.health.tickMs.toFixed(2)},${Math.round(Room.health.gapMs)},${m.queue.length},${m.starved ?? 0},${m.dropped ?? 0}]` : '';
        m.ws.send(`{"t":"snap","ack":${m.ack}${sv}${!key && m.synced ? delta : full}`);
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
