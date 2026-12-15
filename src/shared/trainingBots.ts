// Training's scripted bots: each frame turns a bot's drill spec (BotSpec in training.ts) into an input mask.
// Shared sim code: deterministic, plain data only. The spar bot is the online bot brain (server/bot.ts).

import { B } from './input';
import type { GameState, Player } from './sim';
import { BLOCK_REVERSAL } from './blockEdge';
import { botInput, BotBrain } from '../../server/bot';
import type { BotSpec } from './training';

const L = B.LIGHT, H = B.HEAVY, SH = B.SHIELD;
/** The leaping bot jumps when it's this close (px, feet to feet)... */
const LEAP_RANGE = 120;
/** ...and presses heavy this many frames into the jump. */
const LEAP_PRESS = 9;
/** A guarding bot raises its shield when you're this close (px). */
const GUARD_RANGE = 240;
/** The baiting bot holds its parry this many frames (about one parry window) before letting go. */
const BAIT_HOLD = 14;
/** Breathing room (frames) an attacking bot gives you after you get hit or parry. */
const BOT_REST = 40;
/** A string bot presses its button again every this many frames inside a swing (a masher). */
const MASH_EVERY = 4;
/** A reversing guard bot swings out of its guard this many frames after its block-stun ends (a human reaction). */
const REVERSE_DELAY = 3;
/** Frames an idle dummy waits before walking back to its spot, and how far off it may stand (px). */
const HOME_WAIT = 50;
const HOME_SLACK = 14;

/**
 * One bot's running state. air: frames since a leaping bot left the ground (0 = grounded), or a baiting bot's
 * parry hold left. links: swings so far in a string bot's current string; move: the swing it was in last frame;
 * mash: frame counter for its presses.
 */
export interface BotState {
  spec: BotSpec; home: number; cool: number; idle: number; last: number; air: number; brain: BotBrain;
  links: number; move: string | null; mash: number;
}

export function newBot(spec: BotSpec): BotState {
  return { spec: { ...spec }, home: spec.x, cool: 60, idle: 0, last: 0, air: 0, brain: { last: 0, cooldown: 0 }, links: 0, move: null, mash: 0 };
}

/** This frame's input for bot `p`. `me` is the player; `meWinding`: your heavy is winding up (the bait bot's cue). */
export function botMask(s: GameState, b: BotState, p: Player, me: Player, meWinding: boolean): number {
  if (p.mode === 'dead' || p.mode === 'out') return 0;
  if (b.spec.mode === 'spar') return botInput(s, p, b.brain);
  const toward = me.x > p.x ? B.RIGHT : B.LEFT;
  if (b.spec.mode === 'guard') return guardMask(b, p, me, toward);
  if (b.spec.mode === 'baitParry') return baitMask(b, p, meWinding);
  b.cool--;
  if (b.spec.mode === 'leap') return leapMask(b, p, me, toward);
  if (p.mode === 'attack' && b.spec.string) {
    // a masher: keeps pressing through the combo windows until the string is spent
    if (p.move !== b.move) { b.move = p.move; b.links++; }
    b.last = b.links < b.spec.string && b.mash++ % MASH_EVERY === 0 ? (b.spec.btn === 'heavy' ? H : L) : 0;
    return b.last;
  }
  if (p.mode !== 'idle') { b.idle = 0; b.last = 0; return 0; }
  b.links = 0; // back to idle: the next swing starts a fresh string
  b.move = null;
  b.idle++;
  let m = 0;
  const tap = (bit: number) => { if (!(b.last & bit)) m |= bit; };
  const dx = me.x - p.x;
  const meBusy = me.mode === 'hitstun' || me.mode === 'dead' || me.invuln > 0;
  if (b.spec.mode === 'stand' || meBusy || Math.abs(me.y - p.y) > 40) {
    if (meBusy) b.cool = Math.max(b.cool, b.spec.rest ?? BOT_REST); // breathing room after you get hit or parry
    // a dummy walks back to its spot once things calm down, so drills never end up pinned to an edge
    if (b.idle > HOME_WAIT && Math.abs(p.x - b.home) > HOME_SLACK) m |= b.home > p.x ? B.RIGHT : B.LEFT;
  } else if (Math.abs(dx) > (b.spec.gap ?? 62) + 18) m |= toward;
  else if (b.cool <= 0) {
    if (p.facing !== (dx > 0 ? 1 : -1)) m |= toward; // turn first, swing next frame
    else { tap(b.spec.btn === 'heavy' ? H : L); b.cool = b.spec.every ?? 90; }
  }
  b.last = m;
  return m;
}

/**
 * Hold L facing you while you're close. A guard only goes up on a fresh press, so let go for a frame after a hit or
 * a break; and only guard while you're close, because a held shield drains.
 */
function guardMask(b: BotState, p: Player, me: Player, toward: number): number {
  const prev = b.last;
  const close = Math.abs(me.x - p.x) < GUARD_RANGE;
  b.last = !close || (p.mode === 'idle' && prev & SH) ? 0 : SH | (p.facing !== (me.x > p.x ? 1 : -1) ? toward : 0);
  // the reversal: still holding L, tap J straight out of the guard a beat after the block-stun ends
  if (b.spec.reverse && p.mode === 'shield' && p.blockRev > 0 && p.blockRev <= BLOCK_REVERSAL + 1 - REVERSE_DELAY && !(prev & L)) b.last |= L;
  return b.last;
}

/** Parry the moment your heavy winds up, hold briefly, then let go and stand there. */
function baitMask(b: BotState, p: Player, meWinding: boolean): number {
  if (b.air > 0) { b.air--; b.last = b.air > 0 ? SH : 0; return b.last; }
  if (p.mode !== 'idle') { b.last = 0; return 0; }
  if (meWinding && !(b.last & SH)) { b.air = BAIT_HOLD; b.last = SH; return SH; }
  b.last = 0;
  return 0;
}

/** Walk in, jump at you, and throw the Leaping slash near the top of the jump. */
function leapMask(b: BotState, p: Player, me: Player, toward: number): number {
  if (b.air > 0) {
    if (p.mode === 'jumpsquat') return 0;
    if (p.grounded && b.air > 1) { b.air = 0; return 0; }
    return ++b.air === LEAP_PRESS ? H : 0;
  }
  if (p.mode !== 'idle' || me.mode === 'hitstun' || me.invuln > 0) return 0;
  if (Math.abs(me.x - p.x) > LEAP_RANGE) return toward;
  if (b.cool > 0) return 0;
  b.cool = b.spec.every ?? 110;
  b.air = 1;
  return B.JUMP;
}
