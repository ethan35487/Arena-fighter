// Mastery progression: playing a fighter earns XP for that fighter, and levels unlock
// OPTIONS (alternate moves, perks, cosmetics), never raw power. Pure data and pure
// functions, shared by the client (which stores the profile) and the server (which
// clamps what a client claims). Perks and cosmetics keep their own unlock lists in
// their own files as `Unlock` objects and check them with `isUnlocked`.

import type { Arch, GameEvent } from './sim';
import { cleanCosmetics } from './cosmetics';
import { FEINT_VARIANT } from './feint';

export type UnlockId = `move:${string}` | `perk:${string}` | `cosmetic:${string}`;

export interface Unlock {
  id: UnlockId;
  /** 'any' means `level` is the account level (the sum of all fighter levels). */
  fighter: Arch | 'any';
  level: number;
  name: string;
  desc: string;
}

export interface FighterMastery {
  xp: number;
  matches: number;
  wins: number;
}

export interface Loadout {
  /** Move slot -> chosen variant id. A missing slot means the default move. */
  moves: Record<string, string>;
  perks: string[];
  cosmetics: Record<string, string>;
}

export interface Profile {
  v: 1;
  name: string;
  fighters: Partial<Record<Arch, FighterMastery>>;
  loadouts: Partial<Record<Arch, Loadout>>;
  /** Training progress. Optional, so older profiles and save codes still load. */
  training?: TrainingProgress;
}

/** Cleared drill ids, and the reward picked for clearing them all (unlock ids it opens early). */
export interface TrainingProgress {
  cleared: string[];
  picks: UnlockId[];
}

export const emptyProfile = (name = ''): Profile => ({ v: 1, name, fighters: {}, loadouts: {} });
export const emptyLoadout = (): Loadout => ({ moves: {}, perks: [], cosmetics: {} });

// ---------------------------------------------------------------- levels

export const MAX_LEVEL = 20;

/** Total XP needed to reach `level`. Lv5 = 3,000, Lv10 = 9,000, Lv20 = 28,500. */
export function xpForLevel(level: number): number {
  const n = Math.max(0, Math.min(MAX_LEVEL, level) - 1);
  return 550 * n + 50 * n * n;
}

export function levelForXp(xp: number): number {
  let l = 1;
  while (l < MAX_LEVEL && xp >= xpForLevel(l + 1)) l++;
  return l;
}

export function fighterLevel(p: Profile, arch: Arch): number {
  return levelForXp(p.fighters[arch]?.xp ?? 0);
}

/** Sum of every fighter's level (a fresh profile with 4 fighters is level 4). */
export function accountLevel(p: Profile, archs: Arch[] = ['duelist', 'brawler', 'skirmisher', 'warden']): number {
  return archs.reduce((sum, a) => sum + fighterLevel(p, a), 0);
}

export function isUnlocked(p: Profile, u: Unlock): boolean {
  if (p.training?.picks.includes(u.id)) return true; // the Training reward opens one option early
  return u.fighter === 'any' ? accountLevel(p) >= u.level : fighterLevel(p, u.fighter) >= u.level;
}

// ---------------------------------------------------------------- XP per match

export const XP = {
  played: 30,
  /** XP per 3% damage dealt, capped. */
  damagePer3: 1,
  damageCap: 80,
  ko: 15,
  parry: 8,
  parryCap: 5,
  win: 25,
  /** Finishing in the top half of a 3+ player match. */
  topHalf: 10,
  /** Hits, KOs and parries against bots count this much. */
  botFactor: 0.5,
  matchCap: 250,
} as const;

export interface XpBreakdown {
  played: number;
  damage: number;
  kos: number;
  parries: number;
  placing: number;
  total: number;
}

export interface MatchResult {
  won: boolean;
  placement: number;
  players: number;
}

/**
 * XP for one player from every event of a match. `isBot` says whether a player id is a bot.
 * Pure, so the server could compute it too once there are accounts.
 */
export function matchXp(events: GameEvent[], me: number, r: MatchResult, isBot: (id: number) => boolean): XpBreakdown {
  let dmg = 0;
  let kos = 0;
  let parries = 0;
  for (const e of events) {
    if (e.k === 'hit' && e.a === me && e.v !== me) dmg += e.dmg * (isBot(e.v) ? XP.botFactor : 1);
    else if (e.k === 'kill' && e.killer === me) kos += isBot(e.victim) ? XP.botFactor : 1;
    else if (e.k === 'parry' && e.v === me) parries += isBot(e.a) ? XP.botFactor : 1;
  }
  const b: XpBreakdown = {
    played: XP.played,
    damage: Math.min(XP.damageCap, Math.floor((dmg / 3) * XP.damagePer3)),
    kos: Math.round(kos * XP.ko),
    parries: Math.round(Math.min(XP.parryCap, parries) * XP.parry),
    placing: (r.won ? XP.win : 0) + (r.players >= 3 && r.placement > 0 && r.placement <= Math.floor(r.players / 2) ? XP.topHalf : 0),
    total: 0,
  };
  b.total = Math.min(XP.matchCap, b.played + b.damage + b.kos + b.parries + b.placing);
  return b;
}

/** Returns a new profile with the match applied. */
export function applyMatch(p: Profile, arch: Arch, xp: number, won: boolean): Profile {
  const cur = p.fighters[arch] ?? { xp: 0, matches: 0, wins: 0 };
  return {
    ...p,
    fighters: { ...p.fighters, [arch]: { xp: cur.xp + Math.max(0, Math.round(xp)), matches: cur.matches + 1, wins: cur.wins + (won ? 1 : 0) } },
  };
}

// ---------------------------------------------------------------- move unlocks

/** A slot in a fighter's moveset that can be swapped for an unlocked sidegrade. */
export interface MoveSlot {
  slot: string;
  name: string;
  /** How you do it, in player terms. */
  input: string;
  defaultName: string;
  defaultDesc: string;
}

export interface MoveUnlock extends Unlock {
  slot: string;
  /** The sim move (or rule) this variant uses. */
  variant: string;
}

export const MOVE_SLOTS: Partial<Record<Arch, MoveSlot[]>> = {
  duelist: [
    { slot: 'finisher', name: 'Finisher (L3)', input: 'Third light in a chain', defaultName: 'Stepping Thrust', defaultDesc: 'Long straight thrust that sends sideways. Your best KO light.' },
    { slot: 'dashAttack', name: 'Dash attack', input: 'Heavy during a ground dash', defaultName: 'Run-up Uppercut', defaultDesc: 'Two quick strides, then a cut from the floor that pops them up. Slow, punishable if blocked.' },
    { slot: 'riposte', name: 'Parry follow-up', input: 'Successful parry', defaultName: 'Deflect', defaultDesc: 'A perfect parry knocks their blade away and stuns them long enough for the riposte (a light).' },
    { slot: 'feint', name: 'Heavy windup', input: 'Tap I while a heavy winds up', defaultName: 'Commit', defaultDesc: 'Nothing extra: a heavy swings once it starts. L can still cancel it into a parry.' },
  ],
};

export const MOVE_UNLOCKS: MoveUnlock[] = [
  { id: 'move:duelist.finisher.rise', fighter: 'duelist', level: 3, slot: 'finisher', variant: 'finisherRise', name: 'Crescent Rise', desc: 'Rising cut that launches upward for air juggles. Less reach and no sideways KO power.' },
  { id: 'move:duelist.dashAttack.ghost', fighter: 'duelist', level: 6, slot: 'dashAttack', variant: 'ghostStep', name: 'Ghost Step', desc: 'Fast passing cut that carries you through and behind them. Less damage and knockback.' },
  { id: 'move:duelist.feint', fighter: 'duelist', level: 10, slot: 'feint', variant: FEINT_VARIANT, name: 'Feint', desc: 'Cancel a heavy into a fake glint to bait a parry. 3 per life, no guard for a moment after, and your trim flickers.' },
  { id: 'move:duelist.finisher.recoil', fighter: 'duelist', level: 14, slot: 'finisher', variant: 'finisherRecoil', name: 'Recoil Cut', desc: 'Cut while hopping back out of range. Safe even if blocked, but low damage and knockback.' },
];

export function moveUnlocksFor(arch: Arch): MoveUnlock[] {
  return MOVE_UNLOCKS.filter((u) => u.fighter === arch);
}

/** Slot -> sim variant name for a loadout, ignoring anything unknown. The sim reads this. */
export function moveVariants(arch: Arch, l: Loadout | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!l) return out;
  for (const u of moveUnlocksFor(arch)) if (l.moves[u.slot] === u.id) out[u.slot] = u.variant;
  return out;
}

export function getLoadout(p: Profile, arch: Arch): Loadout {
  const l = p.loadouts[arch];
  return { moves: { ...(l?.moves ?? {}) }, perks: [...(l?.perks ?? [])], cosmetics: { ...(l?.cosmetics ?? {}) } };
}

/** The loadout with locked move choices dropped. Perk and cosmetic checks live in their own files. */
export function lockedMovesRemoved(p: Profile, arch: Arch, l: Loadout): Loadout {
  const moves: Record<string, string> = {};
  for (const u of moveUnlocksFor(arch)) if (l.moves[u.slot] === u.id && isUnlocked(p, u)) moves[u.slot] = u.id;
  return { ...l, moves };
}

/**
 * Server-side clamp of a loadout received over the wire. There are no accounts, so the
 * server cannot check levels (honour system); it only keeps the shape valid and the ids known.
 */
export function sanitizeLoadout(arch: Arch, input: unknown): Loadout {
  const l = emptyLoadout();
  if (!input || typeof input !== 'object') return l;
  const raw = input as Partial<Loadout>;
  if (raw.moves && typeof raw.moves === 'object') {
    for (const u of moveUnlocksFor(arch)) if ((raw.moves as Record<string, unknown>)[u.slot] === u.id) l.moves[u.slot] = u.id;
  }
  if (Array.isArray(raw.perks)) l.perks = raw.perks.filter((x): x is string => typeof x === 'string' && x.length <= 64).slice(0, 3);
  l.cosmetics = cleanCosmetics(arch, raw.cosmetics);
  return l;
}

/** Repairs a profile loaded from storage or an import code. */
export function sanitizeProfile(input: unknown): Profile {
  const p = emptyProfile();
  if (!input || typeof input !== 'object') return p;
  const raw = input as Partial<Profile>;
  if (typeof raw.name === 'string') p.name = raw.name.slice(0, 16);
  for (const a of ['duelist', 'brawler', 'skirmisher', 'warden'] as Arch[]) {
    const f = raw.fighters?.[a];
    if (f && typeof f === 'object') {
      const n = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? Math.floor(x) : 0);
      p.fighters[a] = { xp: n(f.xp), matches: n(f.matches), wins: n(f.wins) };
    }
    if (raw.loadouts?.[a]) p.loadouts[a] = sanitizeLoadout(a, raw.loadouts[a]);
  }
  if (raw.training && typeof raw.training === 'object') p.training = sanitizeTraining(raw.training);
  return p;
}

const MAX_DRILL_IDS = 40;
const isShortString = (x: unknown, max: number): x is string => typeof x === 'string' && x.length > 0 && x.length <= max;

/**
 * Keeps the shape of Training progress: unique short drill ids, and at most one cosmetic pick plus one
 * perk-or-move pick. Whether the picks were earned is checked when they are claimed (trainingReward.ts).
 */
function sanitizeTraining(raw: Partial<TrainingProgress>): TrainingProgress {
  const cleared = Array.isArray(raw.cleared) ? [...new Set(raw.cleared.filter((x) => isShortString(x, 24)))].slice(0, MAX_DRILL_IDS) : [];
  const picks: UnlockId[] = [];
  const kinds = new Set<string>();
  for (const id of Array.isArray(raw.picks) ? raw.picks : []) {
    if (!isShortString(id, 64)) continue;
    const kind = id.startsWith('cosmetic:') ? 'look' : id.startsWith('perk:') || id.startsWith('move:') ? 'ability' : '';
    if (!kind || kinds.has(kind)) continue;
    kinds.add(kind);
    picks.push(id as UnlockId);
  }
  return { cleared, picks };
}
