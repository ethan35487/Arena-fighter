// Deterministic fixed-tick game simulation shared by the server (authoritative)
// and the client (prediction). No Math.random, no wall-clock time: the next state
// depends only on the current state and the input masks for this frame.

import { B } from './input';
import { DEFAULT_CONFIG, GameConfig } from './config';
import { duelistEnder, enderStunRun, ENDER_FREEZE, ENDER_LOCK, ENDER_SAFE_PLUS, LAUNCH_VY, LAUNCH_VX, LAUNCH_STUN, SPLAT_BOUNCE_VY, SPLAT_SLAM_VY, SPLAT_VX, SPLAT_STUN, GUARD_CRUSH_PIPS, SWITCH_ANGLE } from './enders';
import type { EnderKind } from './enders';
import { STAGES, StageId, stageFor, PLAYER_H, PLAYER_HW, Platform, Stage } from './stage';
import { Dir, Move, Tier, moveByName, pickMove } from './moves';
import { duelistNode } from './duelistTree';
import { HOLD_BITS, notePress, tickHold } from './inputHold';
import { NEUTRAL_MODS, PerkMods, perkMods, sanitizePerks } from './perks';
import { emptyLoadout, Loadout, moveVariants } from './progression';
import { trimSlots } from './cosmetics';
import { burstOuts, noteRunHit, trackStun } from './burst';
import { emptyStats } from './matchStats';
import type { MatchStats } from './matchStats';
import { canFeint, FEINT_RECOVERY, FEINTS_PER_LIFE } from './feint';
import { floorBelow, LEAP_LAND_EARLY, LEAP_LAND_MIN, LEAP_MAX_FALL, leapArc, leapCarry, leapTarget } from './leapArc';
import { BLOCK_RECOIL_FRAMES, BLOCK_RECOIL_PX, BLOCK_REVERSAL, blockedActionFrame, blockLagFor } from './blockEdge';
import { breakChain, chainedRiposteStartup, chainParry, decayChain, PARRY_CHAIN_GAP, PARRY_CHAIN_WINDOW, perfectWindow } from './parryChain';

export type Arch = 'duelist' | 'brawler' | 'skirmisher' | 'warden';
export const ARCHETYPES: Arch[] = ['duelist', 'brawler', 'skirmisher', 'warden'];

/** swing / heavySwing: the last windup frame, so the whoosh peaks as the hitbox opens. */
export type ActKind = 'swing' | 'heavySwing' | 'dash' | 'jump' | 'doubleJump' | 'land' | 'step' | 'bodyFloor' | 'bodyWall' | 'feint';

export type Mode =
  | 'idle' | 'air' | 'jumpsquat' | 'attack' | 'dash' | 'landing'
  | 'hitstun' | 'shield' | 'shieldstun' | 'shieldbreak' | 'stunned' | 'clash'
  /** A tapped parry: L was let go inside the parry window. Unguarded, the window runs out, then a whiff. */
  | 'parry'
  | 'dead' | 'out';

export interface Player {
  id: number;
  slot: number;
  /** Index into cosmetics TRIMS: unique per match, from each player's trim preference (earlier slots win). */
  trim: number;
  name: string;
  arch: Arch;
  bot: boolean;
  tapJump: boolean;
  x: number; y: number; vx: number; vy: number;
  facing: 1 | -1;
  grounded: boolean;
  dropTimer: number;
  downHeld: number;
  jumps: number;
  airDashes: number;
  usedUpSpecial: boolean;
  /** A Duelist air slash whiffed since the last touchdown: the next landing is heavy (AIR_WHIFF_LAND). */
  airWhiff: boolean;
  usedSideSpecial: boolean;
  fastFall: boolean;
  mode: Mode;
  timer: number;
  jumpFromUp: boolean;
  pendingAirJump: number;
  // current attack
  move: string | null;
  moveFrame: number;
  mvStartup: number;
  mvActive: number;
  mvTotal: number;
  hitIds: number[];
  moveHit: boolean;
  // dash
  dashCd: number;
  dashX: number;
  dashY: number;
  // combat
  damage: number;
  lives: number;
  kills: number;
  /** KOs since your last death, capped at STREAK_T2 (kill-streak rewards). */
  streak: number;
  /** Hard-light shell from a 4-KO streak: absorbs the next clean hit, then shatters. */
  shell: boolean;
  lastHitBy: number;
  lastHitFrame: number;
  invuln: number;
  respawnInvuln: boolean;
  hitstop: number;
  shieldHp: number;
  shieldPressFrame: number;
  /** Frame a guard or parry that met an attack dropped into its GUARD_DROP recovery (-9999 if none). */
  guardDropAt: number;
  /** Duelist Blade Dance stacks (consecutive combo hits). */
  combo: number;
  comboTimer: number;
  // input
  btn: number;
  prev: number;
  buffer: number;
  /** Frames left on the buffer for every button except J and K, which count down on their own (inputHold.ts). */
  bufferTimer: number;
  /** J and K: [frames left, frames since the press] (inputHold.ts). */
  holdLight: [number, number];
  holdHeavy: [number, number];
  /** J/K bits pressed in the last inputBufferFrames frames of the block-stun you're in (inputHold.ts). */
  lateStun: number;
  respawnTimer: number;
  eliminated: boolean;
  placement: number;
  /** Frames left on a short flash for UI feedback (armour absorb, parry). */
  flash: number;
  /** Chosen move variants, perks and cosmetics (see progression.ts). */
  loadout: Loadout;
  /** Slot -> variant name, resolved from the loadout once at match start. */
  variants: Record<string, string>;
  /** Light attacks chained on hit so far (the Duelist's third one is the finisher). */
  chain: number;
  /** Duelist combo tree: the move queued by a press inside the current move's combo window ('' = none). */
  route: string;
  /** Frames left to cash a perfect parry into a riposte (a light press), and who was parried. */
  riposte: number;
  riposteTarget: number;
  /** Frame of the parry press before the current one (-999 if that one connected): anti-mash. */
  parryPrev: number;
  /** Something hit this player's guard since their last parry press (a parry or a block). */
  shieldContact: boolean;
  /** Parry chain stacks, 0 to PARRY_CHAIN_MAX, and the frame of the last parry that counted (parryChain.ts). */
  parryChain: number;
  parryChainAt: number;
  /** Duelist heavy out of a run: px of carried momentum still to spend as a lunge over the strike. */
  lunge: number;
  /** Feint sidegrade (feint.ts): feints left this life, and frames left of the current feint's recovery (0 = none). */
  feints: number;
  feintTimer: number;
  /** Guard meter (Ethan, 2026-12-07, Dueling Grounds style): pips filled by getting parried. Full = guard broken. */
  guardPips: number;
  /** Frames since the last pip was added; a pip drains every GUARD_PIP_DECAY frames after that. */
  guardPipTimer: number;
  /** Frames left with a broken guard: L does nothing (no guard, no parry). */
  guardBroken: number;
  /** Frames this swing was stretched for being blocked (blockEdge.ts; grows only, so every blocker gets the edge). */
  blockLag: number;
  /** Frames left to swing straight out of a held guard after block-stun (blockEdge.ts BLOCK_REVERSAL). */
  blockRev: number;
  /** Gravity of the current Leaping slash arc, px/frame^2 (leapArc.ts; 0 = not leaping). */
  leapG: number;
  /** Combo assist: the player you last hit, were blocked by or parried (-1 = none), and frames since that contact. */
  focus: number;
  focusAge: number;
  /** px the current swing closes toward the focus over its windup (eased, like the lunge). */
  nudge: number;
  /** px still to slide toward the player you just hit with a combo link, and px per frame. */
  stickPx: number;
  stickStep: number;
  /** The current swing has landed on someone (a light stops there: lights hit one fighter). */
  struck: boolean;
  /** Frames of continuous hit-stun so far, and frames since it last ended (burst.ts: the cap resets after STUN_RESET). */
  stunRun: number;
  /** Frames left in which no string ender can set this fighter up for another follow-up (enders.ts ENDER_LOCK). */
  enderLock: number;
  stunFree: number;
  /** Who owns the current hit-stun run: its only attacker's id, -1 none, RUN_MIXED once two have hit (burst.ts). */
  runBy: number;
  /** Hits taken since last actionable, and who landed the latest (-1 = none): a combo counts only one attacker's hits. */
  comboHits: number;
  comboBy: number;
  /** Counters for the results screen (matchStats.ts). */
  stats: MatchStats;
}

export type GameEvent =
  | { k: 'hit'; a: number; v: number; dmg: number; x: number; y: number; kb: number; riposte?: boolean; ender?: EnderKind }
  | { k: 'block'; a: number; v: number; x: number; y: number; /** A guard crush ender (enders.ts) was blocked. */ crush?: true }
  /** perfect: met in the first frames of the parry (full stagger + riposte); otherwise a late deflect. */
  | { k: 'parry'; a: number; v: number; x: number; y: number; perfect: boolean }
  /** Two live hitboxes met: both swings bounce and both fighters reset to neutral. */
  | { k: 'clash'; a: number; v: number; x: number; y: number }
  /** A parry whiffed within a second of the last one: the long recovery. */
  | { k: 'mash'; v: number }
  /** Something a fighter just did that has a sound (audio only; the sim never reads it). Emitted on the frame it happens. */
  | { k: 'act'; id: number; act: ActKind; x: number; y: number; soft?: true }
  | { k: 'armor'; a: number; v: number; x: number; y: number }
  | { k: 'shell'; a: number; v: number; x: number; y: number }
  | { k: 'streak'; id: number; tier: number; bounty: boolean }
  | { k: 'shieldbreak'; v: number; x: number; y: number }
  /** v's guard meter filled (the parry that did it was by a): v can't guard or parry for a while. */
  | { k: 'guardbreak'; a: number; v: number; x: number; y: number }
  /** v hit the hit-stun cap and burst out: a shockwave of radius r (px) pushed everyone near away. */
  | { k: 'burst'; v: number; x: number; y: number; r: number }
  | { k: 'kill'; killer: number; victim: number; x: number; y: number; lifeGained: boolean }
  | { k: 'selfdestruct'; victim: number; x: number; y: number }
  | { k: 'eliminated'; id: number }
  | { k: 'suddendeath' }
  | { k: 'end'; winner: number };

export interface GameState {
  frame: number;
  phase: 'playing' | 'ended';
  winner: number;
  players: Player[];
  suddenDeath: boolean;
  /** Which stage this match is on (picked from the player count when it starts). */
  stage: StageId;
  blast: { l: number; r: number; t: number; b: number };
  leader: number;
  config: GameConfig;
  events: GameEvent[];
}

export interface PlayerSetup {
  id: number;
  name: string;
  arch: Arch;
  bot?: boolean;
  tapJump?: boolean;
  loadout?: Loadout;
}

// ---------------------------------------------------------------- tuning

// Movement numbers come from the Duelist movement rig (preview-src/movement.ts MOVE, px/s there,
// px/frame here). They are not shrunk to the 70 px fighter: the stage's platforms and blast
// zones are laid out for these distances, so speeds stay 1:1 and the timing (frames to top
// speed, jump arc, dash length) matches what the animations were made for.
const GRAVITY = 0.75; // 2700 px/s^2
const HITSTUN_GRAVITY = 0.9; // knockback arcs keep the prototype's tuning
const MAX_FALL = 17; // 1020 px/s
const FAST_FALL = 26; // 1560 px/s
const MAX_FALL_HITSTUN = 30;
// Kill-streak rewards (Ethan, 2026-12-08: "momentum ladder + bounty"). Utility only, never damage.
export const STREAK_T1 = 2; // Overclock: +10% run speed, dash recharges 15% faster
export const STREAK_T2 = 4; // Hard-light shell (one hit); also the streak cap
const STREAK_RUN_MUL = 1.1;
const STREAK_DASH_CD_MUL = 0.85;
export const streakTier = (p: Player) => (p.streak >= STREAK_T2 ? 2 : p.streak >= STREAK_T1 ? 1 : 0);
const dashCdOf = (p: Player) => Math.round((DASH_COOLDOWN + modsOf(p).dashCdAdd) * (streakTier(p) >= 1 ? STREAK_DASH_CD_MUL : 1));
const RUN_SPEED = 6; // 360 px/s (Ethan, 2026-12-08: was 420, 15% slower)
const DASH_HEAVY_RUNUP = 0.5; // dash attack windup speed floor (Run-up Uppercut, Ghost Step), share of run speed (matches the Duelist preview)
const DASH_ATTACK_MIN = 3; // frames into a dash before J/K can turn it into a dash attack (ground) or an air attack (air)
const RUN_ACCEL = 0.25; // fraction of the gap to top speed closed per frame (~0.13 s to full run)
// Duelist attacking on the move (Ethan, 2026-12-07): lights move with you, heavies commit.
const LIGHT_MOVE = 0.7; // grounded lights keep up to 70% of run speed, either way, and A/D steers them
const ATTACK_CARRY = 0.4; // grounded heavies keep at most 40% of run speed, only along the swing...
const HEAVY_GLIDE = 0.92; // ...glide through the windup (speed kept per frame; other swings 0.8)...
const HEAVY_LUNGE = 13.2; // ...and spend the carried speed as a lunge over the strike: px = vx (px/frame) x 13.2 (= px/s x 0.22 s)
const RUN_STOP = 0.79; // speed kept per frame with no input (gives the brake skid time to read)
const AIR_SPEED = 5.42; // 325 px/s (was 380)
const AIR_ACCEL = 0.6;
const JUMP_V = -16; // 960 px/s
const SHORT_HOP_V = -11;
const HOP_CUT = 0.5; // letting go of jump while rising cuts the climb: tap = short hop
const DOUBLE_JUMP_V = -14.67; // 880 px/s
const JUMPSQUAT = 3;
const AIR_JUMP_DELAY = 3; // W in the air waits this long so W+attack can become an up-aerial
const DASH_FRAMES = 11;
const STEP_MIN_VX = 3; // px/frame: below this a fighter is walking out of a stop, not running, so no footstep
const STEP_FRAMES = 14; // frames between footsteps at run speed
const BODY_IMPACT_V = 5; // px/frame: a knocked-back fighter hitting a wall this hard makes a thud
const LAND_SOUND_VY = 4; // px/frame: softer touchdowns (tiny hops) stay silent
const DASH_SPEED_GROUND = 13.33; // 800 px/s (was 900): 147 px dash
const DASH_SPEED_AIR = 11.5; // 690 px/s (was 780)
const DASH_COOLDOWN = 20;
const DODGE_IFRAMES: [number, number] = [2, 8];
const SHIELD_MAX = 100;
const SHIELD_DRAIN = 100 / 270; // a full guard held with nothing hitting it lasts 4.5 s (Ethan, 2026-12-07)
const SHIELD_REGEN = 0.35;
// Easier parry (Ethan, 8 Dec, from the Duelist preview): every window ~33% wider, plus an early-press grace.
const PARRY_WINDOW = 11; // was 8
const DUELIST_PARRY_WINDOW = 16; // was 12; matches the rig's parry (live f2 to f18, then the grace to f22)
const WARDEN_PARRY_WINDOW = 19; // was 14; Warden keeps the widest window
const PARRY_GRACE = 4; // the window runs this much longer: a tap pressed a touch early still deflects (counts as late)
const PARRY_STUN = 36;
// Parry depth (Ethan, 2026-12-07), mirrored from the Duelist preview. Starting numbers, tune by feel.
const GUARD_DROP = 5; // frames of recovery after a guard or parry that met an attack ends
const LATE_PARRY_STUN = 16; // a late parry only deflects: short stagger, the parrier keeps guarding
const PARRY_IFRAMES = 4; // frames of i-frames after a parry (they hold through its hit-stop freeze)
const PARRY_STOP = 8; // frames of hit-stop on both sides of a perfect parry (a late parry holds half)
const LATE_PARRY_PUSH = 4;
const RIPOSTE_WINDOW = 20; // after a perfect parry, a light press within this many frames is the riposte
const MASH_WINDOW = 60; // a parry that whiffs within 1 s of the previous parry press...
const MASH_RECOVERY = 21; // ...recovers in 21 frames instead of the normal WHIFF_RECOVERY
const WHIFF_RECOVERY = 3; // a single missed tap (was 5): the longer window already costs time, so the stumble is shorter
const PARRY_TAP = 32; // (covers the widest window + grace + perk + a full parry chain) released this soon after the press with nothing hitting the guard = a whiffed parry
const CLASH_STUN = 16; // both fighters' recoil when their live hitboxes meet
const CLASH_STOP = 6;
const CLASH_PUSH = 4;
const DUELIST_FINISHER_CHAIN = 2; // lights already chained before the finisher comes out
const SHIELDBREAK_STUN = 150;
// Guard meter (Ethan, 2026-12-07, like Dueling Grounds): every parry you suffer fills a pip; a full meter breaks
// your guard and you can't guard or parry for a short time. Starting numbers, tune by feel.
export const GUARD_PIPS = 3;
export const GUARD_BROKEN_FRAMES = 90; // 1.5 s with no guard and no parry
const GUARD_PIP_DECAY = 180; // a pip drains 3 s after your last one, then one every 3 s (Ethan)
// Block cost (Ethan approved 8 Dec, halved 10 Dec): blocking keeps you alive, parrying wins. A blocked hit fills the
// BLOCKER's own meter (turtle too long and it breaks into a stagger) and pushes them back a bit. The block edge
// (blockEdge.ts) stretches the attacker's swing so the blocker moves first. No stagger or knockback on the attacker.
export const BLOCK_PIP_LIGHT = 0.125;
export const BLOCK_PIP_HEAVY = 0.25;
// All-round guard (Ethan, 8 Dec; replaced directional guard): block and parry work from every side. A block from
// behind costs this much more meter, so turtling in the middle of a crowd still breaks fast. 1.0 turns it off.
export const REAR_BLOCK_PIP_MULT = 1.5;
const BLOCK_PUSH = 2; // blocker slide, px/frame (was 4): the block edge recoils the attacker instead, so the punish reaches
// Combo assist (Ethan approved 2026-12-07/08, from the Duelist preview): stick to whoever you're comboing in a crowd.
const COMBO_KB = 0.5; // combo links push half as far and keep a grounded target on the ground (hit-stun still from full kb)
// Overheads (Ethan, 8 Dec): Duelist air attacks hit over a held guard (a parry still beats them). The air heavy
// (Leaping slash) arcs up and over from wherever it's pressed and drops onto the target (leapArc.ts), BREAKS a
// guard it meets, and links into a ground combo when it connects; a whiff lands into a long, punishable recovery.
export const LEAP_HIT_LAND = 4; // landing after a leap that connected (hit or guard break): act from f4
export const LEAP_WHIFF_LAND = 34; // landing after a whiffed leap
export const OVERHEAD_BREAK_STUN = 42; // guard-break stagger from a leap (the meter break's StaggerEnd)
const LEAP_KB = 0.45; // small push, no pop-up: the target stays in reach of the follow-up
// Ground vs air (10 Dec): miss with a Duelist air slash and your next touchdown is heavy (Rivals-style hit/whiff
// landing lag), whether the swing was still out or had finished on the way down, unless something connects before
// you land (a hit, block, parry, shell or armour; a dodge doesn't count). Hopping in and missing costs a beat; a hit
// keeps its short landing (landLag). An air dash into the floor skips it, at the price of the dash and its cooldown.
export const AIR_WHIFF_LAND = 12;
const AIR_LAND_LAG = 4; // landing mid air move, for moves with no landLag of their own
export const isOverhead = (p: Player, mv: Move) => p.arch === 'duelist' && mv.aerial && (mv.tier === 1 || mv.tier === 2);
export const isLeap = (p: Player, mv: Move) => p.arch === 'duelist' && mv.aerial && mv.tier === 2;
/** Duelist air light (Air slash / Aerial crescent, every direction). */
const isAirSlash = (p: Player, mv: Move) => p.arch === 'duelist' && mv.aerial && mv.tier === 1;
const STICKY_MOVES = new Set(['jab', 'sideLight', 'hl', 'ghostStep']); // the light links (Duelist L1, L2, Pommel, dash light)
// The Duelist's heavy links (Overhead chop H, Rising crescent H,H) hold the target too, so the H branch can carry on:
// they used to knock a grounded foe ~150 px away, out of reach of every follow-up. The opener (H) holds only below
// this much damage (%), so a lone heavy at kill percent still launches (and the H strings end there). H,H holds a
// grounded foe you already hold in hit-stun at any damage: it used to launch once the opener pushed them past 80%,
// dropping H,H,x from ~67%. On a fresh foe (the opener whiffed) it still launches above the cutoff.
const DUELIST_STICKY_HEAVIES = new Set(['sideHeavy', 'hh']);
export const HEAVY_LINK_MAX_DAMAGE = 80;
const HELD_AT_ANY_DAMAGE = new Set(['hh']);
// The Rising launcher (L,H) pops a foe you already hold in hit-stun to the height it does at 0%, whatever their
// damage: its knockback grew with damage, so from ~30% it threw them over L,H,L and L,H,H and the L,H branch dropped.
// Up + K on a fresh foe (alone, or after a whiffed jab) still scales: a kill move.
const FIXED_LAUNCH_LINKS = new Set(['upHeavy']);
const STICK_GAP = 46; // after a link the attacker slides toward this distance (feet to feet)...
const STICK_MAX = 16; // ...by at most this many px...
// ...or steps BACK by up to this many px when the hit landed with the bodies overlapping or the target behind you
// (no body collision: holding forward through a light string, or a foe running in, put you past them and the next
// link swung at air). A light on the move can't walk you closer than STICK_GAP to a target you hold in hit-stun.
const STICK_BACK_MAX = 60;
const STICK_BACK_FROM = PLAYER_HW; // ...only when the hit lands with the target closer than this (feet, px, signed)
const STICK_FRAMES = 6; // ...over this many frames once the hit-stop ends
const GROUND_HITSTUN_SLIDE = 1 / (1 - 0.82); // how far a grounded flinch slides, per px/frame of knockback
export const FOCUS_RANGE = 200; // (was 160) feet-to-feet distance within which your next swing turns to your focus
const FOCUS_DROP = 420; // focus is lost past this distance...
export const FOCUS_FRAMES = 240; // ...or 4 s after your last contact with them
const NUDGE_MAX = 36; // a swing at your focus closes up to this many px over its windup, if they're just out of reach
const CANCEL_WINDOW = 6;
const DUELIST_CANCEL_WINDOW = 12;
const BRAWLER_ARMOR = 8;
const COMBO_RESET = 60;
const HITSTUN_MAX = 60;
const DI_DEGREES = 15;

// ---------------------------------------------------------------- setup

export function createMatch(setups: PlayerSetup[], config: GameConfig = DEFAULT_CONFIG): GameState {
  const n = setups.length;
  const stage = stageFor(n);
  const main = stage.platforms[0];
  const trims = trimSlots(setups.map((s) => s.loadout?.cosmetics?.trim));
  const players = setups.map((s, i): Player => {
    const perks = sanitizePerks(s.loadout?.perks ?? [], s.arch);
    const shield = SHIELD_MAX * perkMods(perks, s.arch).shieldMul;
    const x = n === 1 ? stage.centerX : main.x1 + 100 + (i * (main.x2 - main.x1 - 200)) / (n - 1);
    return {
      id: s.id, slot: i, trim: trims[i], name: s.name, arch: s.arch, bot: !!s.bot, tapJump: s.tapJump !== false,
      x, y: main.y, vx: 0, vy: 0, facing: x < stage.centerX ? 1 : -1,
      grounded: true, dropTimer: 0, downHeld: 0, jumps: 1, airDashes: airDashesFor(s.arch),
      usedUpSpecial: false, usedSideSpecial: false, airWhiff: false, fastFall: false,
      mode: 'idle', timer: 0, jumpFromUp: false, pendingAirJump: 0,
      move: null, moveFrame: 0, mvStartup: 0, mvActive: 0, mvTotal: 0, hitIds: [], moveHit: false,
      dashCd: 0, dashX: 0, dashY: 0,
      damage: 0, lives: config.startingLives, kills: 0, streak: 0, shell: false, lastHitBy: -1, lastHitFrame: -9999,
      invuln: 0, respawnInvuln: false, hitstop: 0, shieldHp: shield, shieldPressFrame: -9999, guardDropAt: -9999,
      combo: 0, comboTimer: 0,
      btn: 0, prev: 0, buffer: 0, bufferTimer: 0, holdLight: [0, 0], holdHeavy: [0, 0], lateStun: 0, respawnTimer: 0, eliminated: false, placement: 0, flash: 0,
      loadout: { ...(s.loadout ?? emptyLoadout()), perks }, variants: moveVariants(s.arch, s.loadout), chain: 0, route: '',
      riposte: 0, riposteTarget: -1, parryPrev: -9999, shieldContact: false, parryChain: 0, parryChainAt: -PARRY_CHAIN_GAP - 1, lunge: 0,
      feints: FEINTS_PER_LIFE, feintTimer: 0,
      guardPips: 0, guardPipTimer: 0, guardBroken: 0, blockLag: 0, blockRev: 0, leapG: 0,
      focus: -1, focusAge: 0, nudge: 0, stickPx: 0, stickStep: 0, struck: false, stunRun: 0, stunFree: 0, runBy: -1, enderLock: 0, comboHits: 0, comboBy: -1, stats: emptyStats(),
    };
  });
  return {
    frame: 0, phase: 'playing', winner: -1, players,
    suddenDeath: false,
    stage: stage.id, blast: { ...stage.blast }, leader: -1, config: { ...config }, events: [],
  };
}

function airDashesFor(arch: Arch) {
  return arch === 'skirmisher' ? 2 : 1; // Skirmisher base trait: extra air-dash
}

export function cloneState(s: GameState): GameState {
  return structuredClone(s);
}

// ---------------------------------------------------------------- main step

/** Advance one frame. `inputs` maps player id to that player's button mask; missing ids keep their last mask. */
export function step(s: GameState, inputs: Record<number, number>): void {
  s.frame++;
  s.events = [];
  if (s.phase === 'ended') return;

  for (const p of s.players) {
    p.prev = p.btn;
    const next = inputs[p.id];
    if (next !== undefined) p.btn = next;
    if (p.guardBroken > 0) p.btn &= ~B.SHIELD; // broken guard: L does nothing
    const pressed = p.btn & ~p.prev;
    const bufferable = B.JUMP | B.LIGHT | B.HEAVY | B.SPECIAL | B.SHIELD | B.DASH | (p.tapJump ? B.UP : 0);
    if (pressed & bufferable) {
      p.buffer |= pressed & bufferable;
      p.bufferTimer = s.config.inputBufferFrames;
      notePress(p, pressed, s.config);
    }
    // A fresh tap of A/D pointing away from your focus moves the focus to the nearest fighter that way.
    const tap = pressed & (B.LEFT | B.RIGHT);
    if (tap === B.LEFT || tap === B.RIGHT) tapSwitch(s, p, tap === B.RIGHT ? 1 : -1);
    if (pressed & B.SHIELD) {
      // Anti-mash remembers the previous press, unless that one met an attack (a parry or a block).
      p.parryPrev = p.shieldContact ? -9999 : p.shieldPressFrame;
      p.shieldContact = false;
      p.shieldPressFrame = s.frame;
    }
  }

  for (const p of s.players) {
    if (p.mode === 'out') continue;
    if (p.mode === 'dead') {
      if (--p.respawnTimer <= 0) respawn(s, p);
      continue;
    }
    trackStun(p);
    if (p.hitstop > 0) {
      p.hitstop--;
      continue;
    }
    tickTimers(s, p);
    updatePlayer(s, p);
  }

  resolveHits(s);
  burstOuts(s);
  checkBlastZones(s);
  updateMatch(s);
}

function tickTimers(s: GameState, p: Player) {
  p.focusAge++;
  if (p.stickPx !== 0) {
    const step = Math.sign(p.stickPx) * Math.min(Math.abs(p.stickPx), Math.abs(p.stickStep));
    p.stickPx -= step;
    if (p.grounded) p.x += ledgeRoom(s, p, step);
  }
  if (p.invuln > 0 && --p.invuln === 0) p.respawnInvuln = false;
  if (p.dashCd > 0) p.dashCd--;
  if (p.dropTimer > 0) p.dropTimer--;
  if (p.flash > 0) p.flash--;
  if (p.riposte > 0) p.riposte--;
  if (p.feintTimer > 0) p.feintTimer--;
  if (p.enderLock > 0) p.enderLock--;
  if (p.blockRev > 0) p.blockRev--;
  decayChain(s, p);
  if (p.comboTimer > 0 && --p.comboTimer === 0) p.combo = 0;
  if (p.guardBroken > 0) p.guardBroken--;
  if (p.guardPips > 0 && ++p.guardPipTimer >= GUARD_PIP_DECAY) {
    p.guardPips = Math.max(0, p.guardPips - 1);
    p.guardPipTimer = 0;
  }
  if (p.bufferTimer > 0 && --p.bufferTimer === 0) p.buffer &= HOLD_BITS;
  tickHold(p, s.config);
  if (p.mode !== 'shield' && p.mode !== 'shieldbreak') p.shieldHp = Math.min(shieldMax(p), p.shieldHp + SHIELD_REGEN);
}

function consume(p: Player, bits: number): boolean {
  if (p.buffer & bits) {
    p.buffer &= ~bits;
    return true;
  }
  return false;
}

function held(p: Player, bit: number) {
  return (p.btn & bit) !== 0;
}

function dirX(p: Player) {
  return (held(p, B.RIGHT) ? 1 : 0) - (held(p, B.LEFT) ? 1 : 0);
}

function stickDir(p: Player): Dir {
  if (held(p, B.UP)) return 'up';
  if (held(p, B.DOWN)) return 'down';
  if (dirX(p) !== 0) return 'side';
  return 'neutral';
}

// ---------------------------------------------------------------- per-player update

function updatePlayer(s: GameState, p: Player) {
  switch (p.mode) {
    case 'idle':
    case 'air':
      actionable(s, p);
      if (p.mode === 'idle' && p.grounded && Math.abs(p.vx) > STEP_MIN_VX && s.frame % STEP_FRAMES === 0) emitAct(s, p, 'step');
      break;
    case 'jumpsquat':
      p.timer++;
      p.vx *= 0.8;
      // W+attack pressed together: the jump is cancelled into a grounded up-attack.
      if (p.jumpFromUp && tryAttack(s, p, false)) break;
      if (p.timer >= JUMPSQUAT) {
        const stillHeld = held(p, p.jumpFromUp ? B.UP : B.JUMP);
        p.vy = (stillHeld ? JUMP_V : SHORT_HOP_V) * modsOf(p).jumpMul;
        emitAct(s, p, 'jump');
        p.grounded = false;
        p.mode = 'air';
        p.timer = 0;
        const d = dirX(p);
        if (d) p.vx = d * RUN_SPEED * 0.9;
      }
      integrate(s, p);
      break;
    case 'dash':
      p.timer++;
      // Duelist dash attack: heavy during a ground dash (Run-up Uppercut, or Ghost Step if equipped).
      if (p.arch === 'duelist' && p.grounded && p.dashY === 0 && p.timer >= DASH_ATTACK_MIN && p.buffer & B.HEAVY) {
        consume(p, B.HEAVY);
        p.facing = (p.dashX >= 0 ? 1 : -1);
        p.dashCd = dashCdOf(p);
        p.chain = 0;
        startMove(s, p, slotMove(p, p.variants.dashAttack === 'ghostStep' ? 'ghostStep' : 'dashThrust'));
        break;
      }
      // Duelist air dash: J/K cuts it short into the air attack (Air slash, Leaping slash) with the dash's exit speed,
      // instead of the press waiting out the whole dash. A buffered special keeps the dash (it isn't held, see inputHold).
      if (p.arch === 'duelist' && !p.grounded && p.timer >= DASH_ATTACK_MIN && p.buffer & (B.LIGHT | B.HEAVY) && !(p.buffer & B.SPECIAL)) {
        endDash(p);
        tryAttack(s, p, true);
        break;
      }
      if (p.timer >= DODGE_IFRAMES[0] && p.timer <= DODGE_IFRAMES[1] + modsOf(p).dodgeIframeAdd && !p.respawnInvuln) p.invuln = Math.max(p.invuln, 1);
      if (p.grounded && p.dashY === 0) {
        p.vx = p.dashX * DASH_SPEED_GROUND * modsOf(p).dashSpeedMul;
      } else {
        p.vx = p.dashX * DASH_SPEED_AIR * modsOf(p).dashSpeedMul;
        p.vy = p.dashY * DASH_SPEED_AIR * modsOf(p).dashSpeedMul;
      }
      integrate(s, p, false);
      if (p.timer >= DASH_FRAMES) endDash(p);
      break;
    case 'attack':
      updateAttack(s, p);
      break;
    case 'parry':
      // Tap: the parry window stays live after L comes up (no guard behind it), then the whiff recovery.
      turnGuard(p);
      p.vx *= 0.7;
      integrate(s, p);
      if (s.frame - p.shieldPressFrame > parryWindow(p)) endGuard(s, p);
      break;
    case 'shield':
      if (!held(p, B.SHIELD)) {
        // Let go inside the parry window: a tap. The window keeps running as a parry, the guard drops.
        if (!p.shieldContact && s.frame - p.shieldPressFrame < parryWindow(p)) {
          setMode(p, 'parry', 0);
          break;
        }
        endGuard(s, p);
        break;
      }
      // Block reversal: just out of block-stun, an attack comes straight out of the held guard (no guard drop).
      if (p.blockRev > 0 && tryAttack(s, p, false)) break;
      p.timer++; // frames held: the client shows the guard bubble once it's clearly a hold
      turnGuard(p);
      p.shieldHp -= SHIELD_DRAIN;
      if (p.shieldHp <= 0) {
        shieldBreak(s, p);
        break;
      }
      if (consume(p, B.DASH)) {
        startDash(s, p);
        break;
      }
      if (consume(p, B.JUMP | (p.tapJump ? B.UP : 0))) {
        p.jumpFromUp = false;
        setMode(p, 'jumpsquat', 0);
        break;
      }
      p.vx *= 0.7;
      integrate(s, p);
      break;
    case 'hitstun':
    case 'shieldstun':
    case 'shieldbreak':
    case 'stunned':
    case 'clash':
    case 'landing':
      p.timer--;
      if (p.mode === 'hitstun' && !p.grounded) p.vx *= 0.985;
      else p.vx *= p.grounded ? 0.82 : 0.95;
      integrate(s, p, true, p.mode === 'hitstun' ? MAX_FALL_HITSTUN : MAX_FALL);
      if (p.timer <= 0) {
        if (p.mode === 'landing' && guardAfterDrop(s, p)) break;
        if (p.mode === 'shieldbreak') p.shieldHp = 40;
        // Still holding L after a blocked hit: stay in guard (a hold means a hold). The parry window
        // doesn't reopen: that needs a fresh press, and shieldContact stops a release from becoming a tap.
        const keepGuard = p.mode === 'shieldstun' && p.grounded && held(p, B.SHIELD) && p.guardBroken === 0 && p.shieldHp > 0;
        if (p.mode === 'shieldstun') p.blockRev = BLOCK_REVERSAL + 1; // tickTimers takes one before the first check
        p.mode = keepGuard ? 'shield' : p.grounded ? 'idle' : 'air';
        if (keepGuard) p.timer = 30; // already a clear hold: the client shows the guard bubble straight away
        p.move = null;
      }
      break;
  }
}

/** Guard facing locks when guard starts (nothing auto-turns it); A/D turns it to face the threat, so blocks cost the front rate. */
function turnGuard(p: Player) {
  const d = dirX(p);
  if (d !== 0) p.facing = d as 1 | -1;
}

/** A hit from the side the fighter faces away from. A hit from directly on top counts as the front. */
function fromBehind(vic: Player, fromX: number) {
  return (fromX - vic.x) * vic.facing < 0;
}

function parryWindow(p: Player) {
  const base = p.arch === 'warden' ? WARDEN_PARRY_WINDOW : p.arch === 'duelist' ? DUELIST_PARRY_WINDOW : PARRY_WINDOW;
  return Math.max(2, base + modsOf(p).parryWindowAdd) + p.parryChain * PARRY_CHAIN_WINDOW + PARRY_GRACE;
}

/**
 * A fresh L press made after your last parry, while that parry's brief invulnerability (and its hit-stop freeze)
 * still runs. A second attacker's blade landing then is parried instead of passing through you, so chaining
 * parries in a crowd works and the press isn't left to whiff. Not for respawn, burst or dash invulnerability.
 */
function queuedParry(s: GameState, p: Player) {
  if (p.respawnInvuln || p.guardBroken > 0) return false;
  if (s.frame - p.parryChainAt > PARRY_IFRAMES + PARRY_STOP) return false; // these i-frames aren't a parry's (burst, respawn)
  if (p.shieldPressFrame <= p.parryChainAt || s.frame - p.shieldPressFrame > parryWindow(p)) return false;
  // Idle covers the freeze after a perfect parry; never mid-attack, so a riposte already started isn't cancelled.
  return p.mode === 'shield' || p.mode === 'parry' || (p.mode === 'idle' && p.grounded && (p.buffer & B.SHIELD) !== 0);
}

/** Guard or tapped parry ends. A tap that met nothing, within a second of the previous parry press, is mashing: long recovery. */
function endGuard(s: GameState, p: Player) {
  const whiff = !p.shieldContact && s.frame - p.shieldPressFrame <= PARRY_TAP;
  if (whiff) breakChain(p);
  if (whiff && p.shieldPressFrame - p.parryPrev <= MASH_WINDOW) {
    setMode(p, 'landing', MASH_RECOVERY);
    s.events.push({ k: 'mash', v: p.id });
  } else setMode(p, 'landing', whiff ? WHIFF_RECOVERY : GUARD_DROP); // dropping a held guard keeps its 5f
  if (p.shieldContact) p.guardDropAt = s.frame;
}

/**
 * Out of a guard drop: an L pressed during those GUARD_DROP frames comes out now, as a guard if still held or a
 * tapped parry if not, timed from the press. The input buffer ran out a frame early here, and a tap released before
 * the recovery ended was dropped, so the next parry of a chain could vanish.
 */
function guardAfterDrop(s: GameState, p: Player) {
  if (!p.grounded || p.guardBroken > 0 || p.shieldPressFrame <= p.guardDropAt) return false;
  if (p.buffer & (B.LIGHT | B.HEAVY | B.SPECIAL | B.DASH)) return false; // an attack or dash pressed too goes first, as ever
  if (s.frame - p.guardDropAt > GUARD_DROP || s.frame - p.shieldPressFrame > parryWindow(p)) return false;
  consume(p, B.SHIELD);
  p.guardDropAt = -9999;
  setMode(p, held(p, B.SHIELD) ? 'shield' : 'parry', 0);
  p.blockRev = 0;
  p.move = null;
  return true;
}

function setMode(p: Player, mode: Mode, timer: number) {
  p.mode = mode;
  p.timer = timer;
  if (mode !== 'attack') p.move = null;
}

function actionable(s: GameState, p: Player) {
  const d = dirX(p);
  hopCut(p);

  // Pending W-jump in the air: an attack pressed in the window turns it into an up-aerial.
  if (p.pendingAirJump > 0) {
    if (tryAttack(s, p, true)) {
      p.pendingAirJump = 0;
      return;
    }
    if (--p.pendingAirJump === 0 && p.jumps > 0 && !p.grounded) doubleJump(s, p);
  }

  if (tryAttack(s, p, !p.grounded)) return;

  if (p.grounded && p.buffer & B.SHIELD && held(p, B.SHIELD)) {
    consume(p, B.SHIELD);
    setMode(p, 'shield', 0);
    p.blockRev = 0; // a fresh guard: the reversal is only for the guard that just blocked
    p.vx *= 0.5;
    integrate(s, p);
    return;
  }

  if (p.buffer & B.DASH && p.dashCd === 0 && (p.grounded || p.airDashes > 0)) {
    consume(p, B.DASH);
    startDash(s, p);
    return;
  }

  if (p.grounded) {
    if (consume(p, B.JUMP)) {
      p.jumpFromUp = false;
      setMode(p, 'jumpsquat', 0);
      return;
    }
    if (p.tapJump && consume(p, B.UP)) {
      p.jumpFromUp = true;
      setMode(p, 'jumpsquat', 0);
      return;
    }
  } else if (p.jumps > 0) {
    if (consume(p, B.JUMP)) doubleJump(s, p);
    else if (p.tapJump && p.pendingAirJump === 0 && consume(p, B.UP)) p.pendingAirJump = AIR_JUMP_DELAY;
  }

  if (p.grounded) {
    p.mode = 'idle';
    const crouch = held(p, B.DOWN);
    if (crouch) {
      p.downHeld++;
      const plat = platformUnder(s, p);
      if (plat && plat.soft && p.downHeld >= 4) {
        p.dropTimer = 12;
        p.grounded = false;
        p.y += 1;
      }
    } else p.downHeld = 0;
    if (d !== 0 && !crouch) {
      p.facing = d as 1 | -1;
      p.vx += (d * RUN_SPEED * (streakTier(p) >= 1 ? STREAK_RUN_MUL : 1) - p.vx) * RUN_ACCEL;
    } else {
      p.vx *= RUN_STOP;
      if (Math.abs(p.vx) < 0.2) p.vx = 0;
    }
  } else {
    p.mode = 'air';
    p.downHeld = 0;
    if (d !== 0) {
      const air = AIR_SPEED * modsOf(p).airSpeedMul;
      if (Math.abs(p.vx) > air) p.vx *= 0.96;
      else p.vx = Math.max(-air, Math.min(air, p.vx + d * AIR_ACCEL));
    } else p.vx *= 0.97;
    if (held(p, B.DOWN) && !(p.prev & B.DOWN) && p.vy > -2) p.fastFall = true;
  }
  integrate(s, p);
}

/** Releasing the jump key while still rising from a ground jump halves the climb (variable jump height). */
function hopCut(p: Player) {
  if (p.grounded || p.vy >= 0 || p.jumps < 1) return;
  const key = p.jumpFromUp ? B.UP : B.JUMP;
  if (p.prev & key && !(p.btn & key)) p.vy *= HOP_CUT;
}

function doubleJump(s: GameState, p: Player) {
  emitAct(s, p, 'doubleJump');
  p.jumps--;
  p.vy = DOUBLE_JUMP_V * modsOf(p).jumpMul;
  p.fastFall = false;
  const d = dirX(p);
  if (d) {
    p.vx = d * AIR_SPEED * modsOf(p).airSpeedMul;
    p.facing = d as 1 | -1;
  }
}

/** A dash ends (run out, or cut short by an air attack): most of its speed bleeds off and the cooldown starts. */
function endDash(p: Player) {
  p.vx *= 0.5;
  p.vy *= 0.4;
  p.mode = p.grounded ? 'idle' : 'air';
  p.timer = 0;
  p.dashCd = dashCdOf(p);
}

function startDash(s: GameState, p: Player) {
  emitAct(s, p, 'dash');
  let dx = dirX(p);
  let dy = (held(p, B.DOWN) ? 1 : 0) - (held(p, B.UP) ? 1 : 0);
  if (p.grounded) dy = 0; // ground dash is horizontal
  if (dx === 0 && dy === 0) dx = p.facing;
  if (!p.grounded) p.airDashes--;
  const len = Math.hypot(dx, dy);
  p.dashX = dx / len;
  p.dashY = dy / len;
  if (dx !== 0) p.facing = Math.sign(dx) as 1 | -1;
  p.fastFall = false;
  p.hitIds = [];
  setMode(p, 'dash', 0);
}

function tryAttack(s: GameState, p: Player, aerial: boolean, fromCancel = false): boolean {
  let tier: Tier | 0 = 0;
  if (p.buffer & B.SPECIAL) tier = 3;
  else if (p.buffer & B.HEAVY) tier = 2;
  else if (p.buffer & B.LIGHT) tier = 1;
  if (!tier) return false;
  const dir = stickDir(p);
  if (tier === 3) {
    if (dir === 'up' && p.usedUpSpecial) return false;
    if (dir !== 'up' && aerial && p.usedSideSpecial) return false;
  }
  consume(p, tier === 3 ? B.SPECIAL : tier === 2 ? B.HEAVY : B.LIGHT);
  // Perfect parry: the next light (on the ground, inside the window) is the riposte, turned toward whoever was parried.
  if (tier === 1 && !aerial && p.riposte > 0) {
    const t = s.players.find((q) => q.id === p.riposteTarget);
    if (t) p.facing = t.x >= p.x ? 1 : -1;
    p.chain = 0;
    startMove(s, p, slotMove(p, 'riposte'));
    return true;
  }
  const d = dirX(p);
  if (d !== 0 && !aerial) p.facing = d as 1 | -1;
  if (tier === 3 && d !== 0) p.facing = d as 1 | -1;
  // No direction held (or one toward them): a grounded light or heavy turns to your focus.
  if (tier !== 3 && !aerial && p.grounded) aimAtFocus(s, p, d);
  // Lights chained on hit count up; the Duelist's third grounded light is its finisher slot.
  const prevTier = fromCancel && p.move ? moveByName(p.move).tier : 0;
  const chain = tier === 1 && prevTier === 1 ? p.chain + 1 : 0;
  let mv = pickMove(tier, dir, aerial);
  if (p.arch === 'duelist' && !aerial && tier === 1 && (dir === 'neutral' || dir === 'side')) {
    // Combo tree: J always opens with l1; the rest of the string comes from routes (updateAttack).
    mv = slotMove(p, 'jab');
    p.chain = 0;
  } else if (p.arch === 'duelist' && tier === 1 && !aerial && chain >= DUELIST_FINISHER_CHAIN) {
    mv = finisherSlot(p);
    p.chain = -1; // the light after a finisher starts a fresh chain
  } else {
    p.chain = chain;
  }
  startMove(s, p, mv);
  return true;
}

/** The Duelist's finisher slot (Stepping Thrust, or the mastery sidegrade the player picked). */
function finisherSlot(p: Player): Move {
  const v = p.variants.finisher;
  return slotMove(p, v === 'finisherRise' || v === 'finisherRecoil' ? v : 'finisher');
}

/** A sim-picked move (a combo-tree slot or the mastery variant in it). */
function slotMove(_p: Player, name: string): Move {
  return moveByName(name);
}

/** Archetype twists that change a move's timing when it starts. */
function startMove(s: GameState, p: Player, mv: Move) {
  let startup = mv.startup;
  let active = mv.active;
  let recovery = mv.recovery;
  // Duelist: frame data from the combo tree, matching the rig (a route trims the windup a little).
  const node = p.arch === 'duelist' ? duelistNode(mv.name) : undefined;
  if (node) {
    [startup, active, recovery] = node.f;
    if (p.mode === 'attack') startup = Math.max(1, startup - node.link);
  }
  if (mv.name === 'riposte') startup = chainedRiposteStartup(p, startup);
  p.route = '';
  p.riposte = 0; // any attack spends the riposte window
  // Duelist grounded swings (not dash attacks). Facing was set from the held direction on the press
  // and stays locked until the attack ends (or a parry-cancel); a light route can turn it (updateAttack).
  // Lights keep up to 70% of run speed in either direction and steer through the swing.
  // Heavies keep at most 40%, only along the swing, and turn it into a lunge at the strike.
  const base = mv.name;
  p.lunge = 0;
  if (p.arch === 'duelist' && p.grounded && !mv.aerial && base !== 'dashThrust' && base !== 'ghostStep') {
    if (isDuelistLight(mv.name)) {
      const cap = LIGHT_MOVE * RUN_SPEED;
      p.vx = Math.max(-cap, Math.min(cap, p.vx)) || 0;
    } else {
      p.vx = p.facing * Math.max(0, Math.min(p.vx * p.facing, ATTACK_CARRY * RUN_SPEED)) || 0;
      if (Math.abs(p.vx) > 1) p.lunge = Math.abs(p.vx) * HEAVY_LUNGE;
    }
  }
  if (mv.tier === 2) startup += modsOf(p).heavyStartupAdd; // Iron Frame
  p.mode = 'attack';
  p.move = mv.name;
  p.moveFrame = 0;
  p.mvStartup = startup;
  p.mvActive = active;
  p.mvTotal = startup + active + recovery;
  p.hitIds = [];
  p.blockLag = 0;
  p.moveHit = false;
  p.struck = false;
  p.timer = 0;
  // Swinging at your focus from just out of reach: close the last few px over the windup.
  p.nudge = 0;
  const foe = liveFocus(s, p);
  if (foe && p.grounded && !mv.aerial && mv.tier !== 3 && base !== 'dashThrust' && base !== 'ghostStep' && mv.dmg > 0) {
    const gap = (foe.x - p.x) * p.facing;
    const hb = moveBox(p, mv);
    const reach = (hb.centred ? 0 : hb.x) + hb.w / 2 + PLAYER_HW - 4;
    if (gap > 0 && gap <= FOCUS_RANGE && Math.abs(foe.y - p.y) < PLAYER_H) p.nudge = Math.max(0, Math.min(NUDGE_MAX, gap - reach));
  }
  if (p.respawnInvuln) {
    p.invuln = 0; // respawn invincibility ends early if you attack
    p.respawnInvuln = false;
  }
  if (mv.name === 'upSpecial') p.usedUpSpecial = true;
  if (mv.name === 'sideSpecial' && !p.grounded) p.usedSideSpecial = true;
  if (isAirSlash(p, mv)) p.airWhiff = true; // until it connects (resolveHits)
  p.leapG = 0;
  p.blockRev = 0; // the reversal is spent once you swing
  if (isLeap(p, mv)) startLeap(s, p);
}

/**
 * Leaping slash: carried forward onto the fighter in front (your focus first), the current motion bends into one
 * arc that lands as the cut finishes (leapArc.ts). No floor under it (over a pit): plain air physics, no aim.
 */
function startLeap(s: GameState, p: Player) {
  p.fastFall = false;
  p.grounded = false;
  const platforms = stageOf(s).platforms;
  const under = floorBelow(platforms, p.x, p.y);
  const frames = p.mvStartup + p.mvActive - LEAP_LAND_EARLY;
  const fwd = p.vx * p.facing;
  const foe = under === undefined ? null : leapTarget(p, liveFocus(s, p), s.players, under);
  const air = AIR_SPEED * modsOf(p).airSpeedMul;
  p.vx = p.facing * leapCarry(foe ? (foe.x - p.x) * p.facing : undefined, frames, fwd, Math.max(air, fwd));
  const floor = floorBelow(platforms, p.x + p.vx * frames, p.y) ?? under;
  if (floor === undefined) return;
  const arc = leapArc(floor - p.y, p.vy, frames, p.mvStartup + LEAP_LAND_MIN);
  p.vy = arc.vy;
  p.leapG = arc.g;
}

/** How far (px, signed) a grounded player can move by dx without their feet leaving the platform they stand on. */
function ledgeRoom(s: GameState, p: Player, dx: number) {
  const pl = stageOf(s).platforms.find((q) => Math.abs(p.y - q.y) < 0.5 && p.x >= q.x1 && p.x <= q.x2);
  if (!pl) return dx;
  return Math.max(pl.x1 - p.x, Math.min(pl.x2 - p.x, dx));
}

/** Duelist light-input moves (rig clips l1, l2, l3, hl, lhl, hll, hhl): these move with you. */
const DUELIST_LIGHT_CLIPS = new Set(['l1', 'l2', 'l3', 'hl', 'lhl', 'hll', 'hhl']);
function isDuelistLight(moveName: string) {
  const n = duelistNode(moveName);
  return !!n && DUELIST_LIGHT_CLIPS.has(n.clip);
}

function moveArmor(p: Player, mv: Move): number {
  if (p.arch !== 'brawler' || mv.tier !== 2) return Math.max(mv.armor ?? 0, mv.tier === 2 ? modsOf(p).heavyArmor : 0);
  return BRAWLER_ARMOR; // Brawler base trait: super armour on heavy attacks
}

function moveShieldDmg(p: Player, mv: Move): number {
  return mv.shieldDmg ?? mv.dmg * 1.4;
}

function emitAct(s: GameState, p: Player, act: ActKind) {
  const under = act === 'step' || act === 'land' || act === 'bodyFloor' ? platformUnder(s, p) : undefined;
  s.events.push({ k: 'act', id: p.id, act, x: p.x, y: p.y - PLAYER_H / 2, soft: under?.soft || undefined });
}

function updateAttack(s: GameState, p: Player) {
  const mv = moveByName(p.move!);
  p.moveFrame++;
  const f = p.moveFrame;

  if (f === p.mvStartup) emitAct(s, p, mv.tier >= 2 ? 'heavySwing' : 'swing');

  // Duelist combo tree: J/K inside the window queues the next move; it comes out at the cancel frame, hit or whiff.
  const node = p.arch === 'duelist' && p.grounded ? duelistNode(mv.name) : undefined;

  // Duelist parry-cancel: L during your own grounded attack turns it into a parry, either as a feint
  // before the hitbox comes out, or in recovery from the cancel frame (string enders: 4 frames after
  // the hitbox ends). Active frames always commit, and the parry beats a queued route.
  if (p.arch === 'duelist' && p.grounded && p.buffer & B.SHIELD && held(p, B.SHIELD)) {
    const from = node?.win ? node.win[1] + (p.mvStartup - node.f[0]) : p.mvStartup + p.mvActive + 4;
    if (f <= p.mvStartup || f >= from + p.blockLag) {
      consume(p, B.SHIELD);
      p.route = '';
      setMode(p, 'shield', 0);
      p.vx *= 0.5;
      return;
    }
  }
  // Feint (mastery sidegrade, feint.ts): a fresh I press in a heavy's windup cancels it into a fake glint and a short
  // recovery. A fresh press only, so an I buffered before the swing never feints it. The parry-cancel above wins.
  const heavyInput = mv.tier === 2 && !mv.aerial && !isDuelistLight(mv.name);
  if ((p.btn & ~p.prev & B.SPECIAL) !== 0 && canFeint(p, f, heavyInput, mv.name === 'dashThrust' || mv.name === 'ghostStep')) {
    consume(p, B.SPECIAL);
    p.feints--;
    p.feintTimer = FEINT_RECOVERY;
    p.route = '';
    p.lunge = p.nudge = 0;
    p.vx *= 0.5;
    emitAct(s, p, 'feint');
    setMode(p, 'landing', FEINT_RECOVERY);
    return;
  }
  if (node?.win && node.routes) {
    const shift = p.mvStartup - node.f[0]; // the window moves with the hitbox (route links, Blade Dance, perks)
    const [open, cancel, close] = node.win.map((x) => x + shift);
    if (!p.route && f >= open && f <= close + modsOf(p).cancelWindowAdd) {
      if (node.routes.heavy && consume(p, B.HEAVY)) p.route = node.routes.heavy;
      else if (node.routes.light && consume(p, B.LIGHT)) p.route = node.routes.light;
    }
    if (p.route && f >= cancel + p.blockLag) {
      const next = p.route === 'finisher' ? finisherSlot(p) : slotMove(p, p.route);
      // Links keep the current facing, except a light link with a direction held: it turns that
      // way, so a string can switch targets in a crowd.
      const d = dirX(p);
      if (d !== 0 && isDuelistLight(next.name)) p.facing = d as 1 | -1;
      else aimAtFocus(s, p, d); // a link turns to your focus if they ended up behind you
      startMove(s, p, next);
      updateAttack(s, p);
      return;
    }
  }

  // Cancels: on hit, a higher-tier attack can interrupt the rest of this move.
  // Duelist combo-tree moves only cancel into specials this way; their strings use the routes above.
  // In the air, a Duelist air attack has no same-tier cancel: every direction's air heavy is the Leaping slash (and
  // every air light the Air slash), so a re-press on hit restarted the same swing, re-armed the leap's arc beside the
  // target and looped. Touched down early, the ground cancel still applies.
  const window = (p.arch === 'duelist' ? DUELIST_CANCEL_WINDOW : CANCEL_WINDOW) + modsOf(p).cancelWindowAdd;
  const cancelFrom = p.blockLag ? blockedActionFrame(p) : p.mvStartup; // on block, not before the blocker's edge
  if (p.moveHit && f > cancelFrom && f <= (p.blockLag ? cancelFrom : p.mvStartup + p.mvActive) + window) {
    const next: Tier | 0 = p.buffer & B.SPECIAL ? 3 : p.buffer & B.HEAVY ? 2 : p.buffer & B.LIGHT ? 1 : 0;
    const inString = !!node && (!!node.routes || !!node.ends);
    // Duelist down/up + J (hits on f12) don't cancel into another light: they cancelled into J and skipped the 14f
    // string opener (PR 39), a faster way into the light strings than pressing J.
    const quickLight = p.arch === 'duelist' && (mv.name === 'downLight' || mv.name === 'upLight') && next === 1;
    const allowed = inString ? next === 3 : next > mv.tier || (p.arch === 'duelist' && next === mv.tier && next < 3 && !quickLight && !(mv.aerial && !p.grounded));
    if (next && allowed && tryAttack(s, p, !p.grounded, true)) {
      updateAttack(s, p);
      return;
    }
  }

  // Move-specific motion.
  const base = mv.name;
  if (base === 'upSpecial' && f === mv.startup) {
    p.vy = -19;
    p.vx = dirX(p) * 4;
    p.grounded = false;
    p.fastFall = false;
  }
  if ((base === 'finisher' || base === 'dashThrust') && f === p.mvStartup) p.vx = p.facing * (base === 'finisher' ? 7 : 12);
  if (base === 'finisherRecoil' && f === 1) p.vx = -p.facing * 8;
  if (base === 'riposte' && f === 5) p.vx = p.facing * 8; // the lunge in (rig root motion f5-f11)
  const ghostLive = base === 'ghostStep' && f > p.mvStartup && f <= p.mvStartup + p.mvActive;
  if (ghostLive) p.vx = p.facing * 13; // passes through them
  // Duelist string moves that travel: Passing moon-cut slides through, Sky-piercer and Rending leap hop.
  if (p.arch === 'duelist' && p.grounded) {
    if (base === 'hlh' && f === p.mvStartup) p.vx = p.facing * 11;
    if ((base === 'lhl' && f === p.mvStartup - 2) || (base === 'hhh' && f === p.mvStartup - 8)) {
      p.vy = base === 'lhl' ? -8 : -7;
      p.vx = p.facing * 3;
      p.grounded = false;
    }
  }
  if (base === 'sideSpecial' && f === p.mvStartup) {
    p.vx = p.facing * 13;
    if (!p.grounded) p.vy = Math.min(p.vy, -3);
  }

  if (mv.aerial && !p.grounded) {
    const d = dirX(p);
    const air = AIR_SPEED * modsOf(p).airSpeedMul;
    if (d) p.vx = Math.max(-air, Math.min(air, p.vx + d * AIR_ACCEL * 0.6));
  } else if (p.grounded && base !== 'sideSpecial' && !ghostLive) {
    const d = dirX(p);
    if (p.arch === 'duelist' && isDuelistLight(mv.name) && !mv.aerial) {
      // light on the move: A/D drives the body up to 70% of run speed, no plant
      if (d) p.vx += (d * LIGHT_MOVE * RUN_SPEED - p.vx) * RUN_ACCEL;
      else p.vx *= RUN_STOP;
      p.vx = stringSpacing(s, p, p.vx);
      const room = ledgeRoom(s, p, p.vx);
      if (Math.abs(room) < Math.abs(p.vx)) p.vx = room; // a swing never carries you off a ledge
    } else if (p.lunge > 0 && f < p.mvStartup) {
      p.vx *= HEAVY_GLIDE; // carried heavy: glide through the windup instead of a dead stop
    } else if ((base === 'dashThrust' && f < p.mvStartup) || (base === 'ghostStep' && f <= p.mvStartup)) {
      // Dash attack windup (Run-up Uppercut strides, Ghost Step glide): the dash bleeds off as usual but never
      // drops below half-run (no dead stop), then the cut surges at the strike. Never off a ledge. At full dash
      // speed through the windup, Ghost Step slid past anyone in close range before the cut came out.
      // Ghost Step's surge starts the frame after its strike frame, so that frame stays in the windup (no dip).
      p.vx = p.facing * Math.max(p.vx * p.facing * 0.8, RUN_SPEED * DASH_HEAVY_RUNUP);
      const room = ledgeRoom(s, p, p.vx);
      if (Math.abs(room) < Math.abs(p.vx)) p.vx = room;
    } else p.vx *= 0.8;
  }
  // swing at your focus: the nudge eases in over the windup
  if (p.nudge > 0 && p.grounded && f <= p.mvStartup) {
    const ease = (k: number) => { const u = Math.max(0, Math.min(1, k / p.mvStartup)); return u * u * (3 - 2 * u); };
    p.x += ledgeRoom(s, p, p.facing * p.nudge * (ease(f) - ease(f - 1)));
  }
  // carried heavy: the lunge eases in from 2 frames before the hitbox to its last active frame
  if (p.lunge > 0 && p.grounded) {
    const a = p.mvStartup - 2;
    const n = p.mvActive + 2;
    const ease = (k: number) => { const u = Math.max(0, Math.min(1, k / n)); return u * u * (3 - 2 * u); };
    const step = p.lunge * (ease(f - a) - ease(f - 1 - a));
    if (step > 0) p.x += ledgeRoom(s, p, p.facing * step);
  }

  const duelAir = p.arch === 'duelist' && mv.aerial;
  const wasGrounded = p.grounded;
  if (p.leapG > 0) integrate(s, p, true, LEAP_MAX_FALL, p.leapG / GRAVITY);
  else integrate(s, p, true, MAX_FALL, base === 'upSpecial' && f < mv.startup + mv.active ? 0.5 : 1);
  if (!wasGrounded && p.grounded && mv.aerial && f > 1 && !(duelAir && f < p.mvStartup + p.mvActive)) {
    landFromAttack(p, mv);
    return;
  }
  // Duelist air swing that touched down early: it finishes its live frames on the floor, then lands
  if (duelAir && p.grounded && f >= p.mvStartup + p.mvActive) {
    landFromAttack(p, mv);
    return;
  }
  if (f >= p.mvTotal) {
    setMode(p, p.grounded ? 'idle' : 'air', 0);
  }
}

function landFromAttack(p: Player, mv: Move) {
  setMode(p, 'landing', airLandLag(p, mv));
  p.airWhiff = false;
}

/** Landing lag (frames) for an air attack that touches down mid-move: the Duelist's air swings land heavier on a whiff. */
function airLandLag(p: Player, mv: Move): number {
  if (isLeap(p, mv)) return p.moveHit ? LEAP_HIT_LAND : LEAP_WHIFF_LAND;
  if (isAirSlash(p, mv) && p.airWhiff) return AIR_WHIFF_LAND;
  return mv.landLag ?? AIR_LAND_LAG;
}

function shieldBreak(s: GameState, p: Player) {
  setMode(p, 'shieldbreak', SHIELDBREAK_STUN);
  p.shieldHp = 0;
  p.vy = -9;
  p.grounded = false;
  s.events.push({ k: 'shieldbreak', v: p.id, x: p.x, y: p.y - PLAYER_H / 2 });
}

// ---------------------------------------------------------------- physics

/** The stage a match is on. */
export function stageOf(s: GameState): Stage {
  return STAGES[s.stage] ?? STAGES.foundry;
}

function platformUnder(s: GameState, p: Player): Platform | undefined {
  return stageOf(s).platforms.find((pl) => p.x + PLAYER_HW > pl.x1 && p.x - PLAYER_HW < pl.x2 && Math.abs(p.y - pl.y) < 0.5);
}

function integrate(s: GameState, p: Player, gravity = true, maxFall = MAX_FALL, gravityScale = 1) {
  const prevY = p.y;
  if (gravity) {
    const cap = p.fastFall && p.mode !== 'hitstun' ? FAST_FALL : maxFall;
    const g = p.mode === 'hitstun' ? HITSTUN_GRAVITY : GRAVITY;
    p.vy = Math.min(cap, p.vy + g * gravityScale * (p.fastFall ? 1.6 : 1));
    if (p.fastFall && p.vy < cap && p.vy > 0) p.vy = cap;
  }
  p.x += p.vx;
  p.y += p.vy;
  const wasGrounded = p.grounded;
  p.grounded = false;
  for (const pl of stageOf(s).platforms) {
    if (p.x + PLAYER_HW <= pl.x1 || p.x - PLAYER_HW >= pl.x2) continue;
    const crossedTop = p.vy >= 0 && prevY <= pl.y + 0.01 && p.y >= pl.y;
    if (crossedTop && !(pl.soft && p.dropTimer > 0)) {
      land(s, p, pl, wasGrounded);
      continue;
    }
    if (!pl.soft && p.y > pl.y && p.y - PLAYER_H < pl.y + pl.h) {
      if (prevY - PLAYER_H >= pl.y + pl.h - 0.01) {
        p.y = pl.y + pl.h + PLAYER_H; // bumped head on the underside
        p.vy = Math.max(0, -p.vy * 0.3);
      } else {
        p.x = p.x < (pl.x1 + pl.x2) / 2 ? pl.x1 - PLAYER_HW : pl.x2 + PLAYER_HW;
        if (p.mode === 'hitstun' && Math.abs(p.vx) > BODY_IMPACT_V) emitAct(s, p, 'bodyWall');
        p.vx = p.mode === 'hitstun' ? -p.vx * 0.4 : 0;
      }
    }
  }
}

function land(s: GameState, p: Player, pl: Platform, wasGrounded: boolean) {
  // A hard spike onto solid ground bounces instead of sticking.
  if (p.mode === 'hitstun' && p.vy > 12 && !pl.soft) {
    p.y = pl.y;
    emitAct(s, p, 'bodyFloor');
    p.vy = -p.vy * 0.45;
    return;
  }
  p.y = pl.y;
  if (!wasGrounded && p.vy >= LAND_SOUND_VY) emitAct(s, p, 'land');
  p.vy = 0;
  p.grounded = true;
  p.fastFall = false;
  p.jumps = 1;
  p.airDashes = airDashesFor(p.arch);
  p.usedUpSpecial = false;
  p.usedSideSpecial = false;
  p.pendingAirJump = 0;
  // A touchdown spends a whiffed air slash; mid-attack, updateAttack's landing does it (airLandLag reads it first).
  const heavy = p.airWhiff && !wasGrounded && p.mode === 'air';
  if (p.mode !== 'attack') p.airWhiff = false;
  if (heavy) setMode(p, 'landing', AIR_WHIFF_LAND);
  else if (!wasGrounded && p.mode === 'air') p.mode = 'idle';
}

// ---------------------------------------------------------------- hits

interface Rect { x1: number; y1: number; x2: number; y2: number }

function hurtbox(p: Player): Rect {
  return { x1: p.x - PLAYER_HW, y1: p.y - PLAYER_H, x2: p.x + PLAYER_HW, y2: p.y };
}

/** A move's hitbox for this player: the Duelist's tree can override it to match the clip's blade path. */
function moveBox(p: Player, mv: Move): { x: number; y: number; w: number; h: number; centred: boolean } {
  const o = p.arch === 'duelist' ? duelistNode(mv.name)?.hb : undefined;
  return o ? { ...o, centred: !!o.centred } : { ...mv.hb, centred: !!mv.centred };
}

export function hitboxRect(p: Player, mv: Move): Rect {
  const hb = moveBox(p, mv);
  const cx = p.x + (hb.centred ? 0 : hb.x * p.facing);
  const cy = p.y + hb.y;
  return { x1: cx - hb.w / 2, y1: cy - hb.h / 2, x2: cx + hb.w / 2, y2: cy + hb.h / 2 };
}

function overlap(a: Rect, b: Rect) {
  return a.x1 < b.x2 && a.x2 > b.x1 && a.y1 < b.y2 && a.y2 > b.y1;
}

/** The move whose hitbox is live this frame, if any. Used by the renderer too. */
export function activeHit(p: Player): Move | null {
  if (p.mode === 'attack' && p.move) {
    const f = p.moveFrame;
    if (f > p.mvStartup && f <= p.mvStartup + p.mvActive) return moveByName(p.move);
  }
  return null;
}

interface PendingHit { att: Player; vic: Player; mv: Move; dir: number }

/** Two live hitboxes meet (or would trade on the same frame) between fighters swinging at each other: a clash. */
function resolveClashes(s: GameState) {
  const live = s.players.filter((p) => p.hitstop === 0 && p.mode !== 'dead' && p.mode !== 'out' && (activeHit(p)?.dmg ?? 0) > 0);
  const faces = (p: Player, mv: Move, q: Player) => !!mv.centred || (q.x >= p.x ? 1 : -1) === p.facing;
  for (let i = 0; i < live.length; i++)
    for (let j = i + 1; j < live.length; j++) {
      const A = live[i], B = live[j];
      const ma = activeHit(A), mb = activeHit(B);
      if (!ma || !mb || A.hitIds.includes(B.id) || B.hitIds.includes(A.id)) continue;
      if (!faces(A, ma, B) || !faces(B, mb, A)) continue;
      const ra = hitboxRect(A, ma), rb = hitboxRect(B, mb);
      const trade = overlap(ra, hurtbox(B)) && overlap(rb, hurtbox(A));
      if (!overlap(ra, rb) && !trade) continue;
      for (const [P, Q] of [[A, B], [B, A]]) {
        P.hitIds.push(Q.id);
        P.airWhiff = false; // a clash is contact, not a whiff
        P.facing = Q.x >= P.x ? 1 : -1;
        setMode(P, 'clash', CLASH_STUN);
        P.route = '';
        P.vx = -P.facing * CLASH_PUSH;
        P.hitstop = CLASH_STOP;
      }
      const x = (Math.max(ra.x1, rb.x1) + Math.min(ra.x2, rb.x2)) / 2;
      const y = (Math.max(ra.y1, rb.y1) + Math.min(ra.y2, rb.y2)) / 2;
      s.events.push({ k: 'clash', a: A.id, v: B.id, x: overlap(ra, rb) ? x : (A.x + B.x) / 2, y: overlap(ra, rb) ? y : A.y - PLAYER_H / 2 });
    }
}

function resolveHits(s: GameState) {
  resolveClashes(s); // blade meets blade before blade meets body
  const pending: PendingHit[] = [];
  for (const att of s.players) {
    if (att.hitstop > 0 || att.mode === 'dead' || att.mode === 'out') continue;
    const mv = activeHit(att);
    if (!mv || mv.dmg === 0) continue;
    const box = hitboxRect(att, mv);
    const touching = s.players
      .filter((vic) => vic !== att && vic.mode !== 'dead' && vic.mode !== 'out' && !att.hitIds.includes(vic.id) && overlap(box, hurtbox(vic)))
      .sort((a, b) => focusDist(att, a) - focusDist(att, b));
    // Lights hit one fighter, the closest in the arc (a fighter with i-frames doesn't stop the swing, unless they parry it).
    // Heavies, specials and the riposte (it cleaves, so a parry can answer a crowd) hit everyone they touch.
    const single = mv.tier === 1 && mv.name !== 'riposte';
    for (const vic of touching) {
      if (single && att.struck) break;
      const dir = mv.centred ? (vic.x >= att.x ? 1 : -1) : att.facing;
      pending.push({ att, vic, mv, dir });
      if (single && (vic.invuln <= 0 || queuedParry(s, vic))) att.struck = true; // a queued parry stops it too
    }
  }
  for (const h of pending) {
    h.att.hitIds.push(h.vic.id);
    if (applyHit(s, h.att, h.vic, h.mv, h.dir, h.att.id) !== 'miss') h.att.airWhiff = false; // any contact clears a whiffed air slash
  }
  holdForEnderFreeze(s, pending);
}

/**
 * A landed ender's confirm freeze (enders.ts) holds everyone its swing touched this frame, not only its foe: a crowd
 * clear's second foe, or someone who blocked it, would otherwise spend the attacker's freeze as free frames.
 */
function holdForEnderFreeze(s: GameState, pending: PendingHit[]) {
  for (const e of s.events) {
    if (e.k !== 'hit' || !e.ender) continue;
    for (const h of pending) {
      if (h.att.id !== e.a || (h.vic.mode !== 'hitstun' && h.vic.mode !== 'shieldstun')) continue;
      const add = h.att.hitstop - h.vic.hitstop;
      if (add <= 0) continue;
      h.vic.hitstop += add;
      if (h.vic.mode === 'hitstun') h.vic.stunRun -= add; // not hit-stun the cap should count
    }
  }
}

const focusDist = (a: Player, b: Player) => Math.abs(b.x - a.x) + Math.abs(b.y - a.y) * 0.5;

/** p's focus, if still valid: recent contact, alive, not too far. Used by the renderer for the focus ring. */
export function liveFocus(s: GameState, p: Player): Player | null {
  if (p.focus < 0 || p.focusAge > FOCUS_FRAMES) return null;
  const f = s.players.find((q) => q.id === p.focus);
  if (!f || f.mode === 'dead' || f.mode === 'out' || Math.abs(f.x - p.x) > FOCUS_DROP) return null;
  return f;
}

/** Caps a light-on-the-move's speed so it stops STICK_GAP short of a grounded foe you hold in hit-stun in front of you. */
function stringSpacing(s: GameState, p: Player, vx: number): number {
  const t = liveFocus(s, p);
  if (!t || t.mode !== 'hitstun' || !t.grounded || t.lastHitBy !== p.id || vx * p.facing <= 0) return vx;
  const ahead = (t.x - p.x) * p.facing;
  if (ahead <= 0) return vx; // they're behind you: this swing turned to someone else
  const room = ahead - STICK_GAP;
  return p.facing * Math.max(0, Math.min(vx * p.facing, room));
}

function setFocus(p: Player, target: Player) {
  p.focus = target.id;
  p.focusAge = 0;
}

/** Tap-to-switch: works mid-swing too (the next link or swing then turns to the new focus). */
function tapSwitch(s: GameState, p: Player, dir: number) {
  if (p.mode === 'dead' || p.mode === 'out') return;
  const f = liveFocus(s, p);
  if (!f || f.x === p.x || (f.x > p.x ? 1 : -1) === dir) return;
  let best: Player | null = null;
  let bd = FOCUS_DROP;
  for (const q of s.players) {
    const d = (q.x - p.x) * dir;
    if (q !== p && q.mode !== 'dead' && q.mode !== 'out' && d > 0 && d < bd) { bd = d; best = q; }
  }
  if (best) setFocus(p, best);
}

/** Turn p to face their focus for a new swing, unless a held direction points away from them. */
function aimAtFocus(s: GameState, p: Player, d: number) {
  const f = liveFocus(s, p);
  if (!f || Math.abs(f.y - p.y) > PLAYER_H || Math.abs(f.x - p.x) > FOCUS_RANGE || f.x === p.x) return;
  const toward = f.x > p.x ? 1 : -1;
  if (d !== 0 && d !== toward) return;
  p.facing = toward;
}

/** Returns what happened (hit, block, parry or miss). */
function applyHit(s: GameState, att: Player | null, vic: Player, mv: Move, dir: number, creditId: number, fromX = att ? att.x : vic.x): 'miss' | 'block' | 'parry' | 'armor' | 'hit' {
  const queued = vic.invuln > 0 && queuedParry(s, vic);
  if (vic.invuln > 0 && !queued) return 'miss';
  if (queued) consume(vic, B.SHIELD); // this press is spent on the parry; no guard pops up after the freeze
  const cx = (vic.x + (att ? att.x : vic.x)) / 2;
  const cy = vic.y - PLAYER_H / 2;

  const inParry = queued || ((vic.mode === 'shield' || vic.mode === 'parry') && s.frame - vic.shieldPressFrame <= parryWindow(vic));
  // overhead air slash: comes down over a held guard as a normal hit (a parry still catches it)
  const overGuard = !!att && isOverhead(att, mv) && !isLeap(att, mv) && !inParry;
  const heldGuard = vic.mode === 'shield' || vic.mode === 'shieldstun';
  if (!overGuard && (vic.mode === 'shield' || vic.mode === 'shieldstun' || inParry)) {
    if (inParry) {
      // Melee parries report where the blade met the body (the hitbox centre, clamped to the
      // hurtbox), so the clash flash sits there and the rig can pick a low or high deflect.
      let py = cy;
      if (att && activeHit(att) === mv) {
        const hb = hitboxRect(att, mv);
        py = Math.min(vic.y, Math.max(vic.y - PLAYER_H, (hb.y1 + hb.y2) / 2));
      }
      parry(s, vic, att, cx, py, s.frame - vic.shieldPressFrame <= perfectWindow(vic));
      return 'parry';
    }
    if (att && isLeap(att, mv)) {
      // Leaping slash meets a held guard: the guard shatters (same as the meter break) into a stagger
      vic.guardPips = 0;
      vic.guardPipTimer = 0;
      vic.guardBroken = GUARD_BROKEN_FRAMES;
      setMode(vic, 'shieldbreak', OVERHEAD_BREAK_STUN);
      vic.vx = dir * 2;
      att.hitstop = 6;
      vic.hitstop = 6;
      att.moveHit = true;
      setFocus(att, vic);
      att.stats.guardBreaks++;
      att.stats.overheads++;
      s.events.push({ k: 'guardbreak', a: att.id, v: vic.id, x: vic.x, y: vic.y - PLAYER_H / 2 });
      return 'block';
    }
    vic.shieldContact = true;
    vic.shieldHp -= att ? moveShieldDmg(att, mv) : mv.dmg * 1.4;
    if (att) {
      att.hitstop = 3;
      if (att.arch === 'duelist') att.moveHit = true; // Duelist can cancel on block
    }
    vic.hitstop = 3;
    if (att) {
      setFocus(att, vic);
      setFocus(vic, att); // the blocker's punish turns to whoever they blocked
    }
    if (vic.shieldHp <= 0) shieldBreak(s, vic);
    else {
      setMode(vic, 'shieldstun', Math.floor(mv.dmg * 0.7) + 3);
      vic.vx = dir * BLOCK_PUSH;
    }
    vic.stats.blocks++;
    // blocking fills your own guard meter; if that breaks it, you're knocked out of guard into a stagger
    const by = att ?? s.players.find((q) => q.id === creditId);
    const crush = att?.arch === 'duelist' && duelistEnder(mv.name)?.kind === 'guardCrush' ? GUARD_CRUSH_PIPS : 0;
    const pips = vic.mode !== 'shieldbreak' && !!by;
    s.events.push({ k: 'block', a: att ? att.id : creditId, v: vic.id, x: cx, y: cy, crush: (pips && crush > 0) || undefined });
    if (pips && by && addGuardPip(s, vic, by, blockPips(vic, att, mv, fromX) + crush)) {
      setMode(vic, 'shieldbreak', OVERHEAD_BREAK_STUN);
    }
    if (att && att.mode === 'attack' && vic.mode === 'shieldstun') blockEdge(s, att, vic, dir);
    return 'block';
  }

  // Kill-streak shell: the next clean hit shatters it instead of landing (no damage, no knockback).
  if (vic.shell) {
    vic.shell = false;
    vic.flash = 8;
    vic.hitstop = 4;
    if (att) att.hitstop = 4;
    s.events.push({ k: 'shell', a: creditId, v: vic.id, x: cx, y: cy });
    return 'armor';
  }

  const src = att ?? s.players.find((q) => q.id === creditId) ?? null;
  // a Duelist string hit on a foe this attacker already holds in hit-stun (not a fresh hit after a whiffed link)
  const inCombo = att?.arch === 'duelist' && vic.mode === 'hitstun' && vic.lastHitBy === creditId;
  const dmg = perkDamage(src, vic, mv);
  const prevDamage = vic.damage;
  vic.damage = Math.min(999, vic.damage + dmg);
  vic.lastHitBy = creditId;
  vic.lastHitFrame = s.frame;

  if (vic.mode === 'attack' && vic.move && vic.moveFrame <= vic.mvStartup + vic.mvActive) {
    const armor = moveArmor(vic, moveByName(vic.move));
    if (armor >= mv.dmg) {
      vic.flash = 8;
      vic.hitstop = 4;
      if (att) att.hitstop = 4;
      s.events.push({ k: 'armor', a: creditId, v: vic.id, x: cx, y: cy });
      return 'armor';
    }
  }

  const fixedLaunch = inCombo && FIXED_LAUNCH_LINKS.has(mv.name);
  const kb = (mv.base + (fixedLaunch ? 0 : vic.damage * mv.growth)) * modsOf(vic).kbTakenMul * (src ? (vic.id === s.leader ? modsOf(src).leaderKbMul : modsOf(src).otherKbMul) : 1);
  const rad = (mv.angle * Math.PI) / 180;
  const [lx, ly] = influence(vic, Math.cos(rad) * dir, Math.sin(rad)); // y-up
  // Combo links push only a little and keep a grounded target on the ground; the attacker slides after them.
  const heavyLink = att?.arch === 'duelist' && DUELIST_STICKY_HEAVIES.has(mv.name) && (prevDamage < HEAVY_LINK_MAX_DAMAGE || (inCombo && HELD_AT_ANY_DAMAGE.has(mv.name)));
  const link = STICKY_MOVES.has(mv.name) || heavyLink;
  const sticky = !!att && att.grounded && vic.grounded && link;
  if (sticky) {
    // a heavy link pushes as if at 0% (perks still scale it), so the string still reaches at any damage
    const push = heavyLink ? (kb * mv.base) / (mv.base + vic.damage * mv.growth) : kb;
    vic.vx = lx * push * COMBO_KB;
    vic.vy = 0;
    const drift = Math.abs(vic.vx) * GROUND_HITSTUN_SLIDE;
    const ahead = (vic.x - att!.x) * dir;
    const px = Math.max(ahead < STICK_BACK_FROM ? -STICK_BACK_MAX : 0, Math.min(STICK_MAX, ahead + drift - STICK_GAP));
    att!.stickPx = dir * px;
    att!.stickStep = px / STICK_FRAMES;
  } else if (att && isLeap(att, mv)) {
    vic.vx = dir * kb * LEAP_KB;
    vic.vy = vic.grounded ? 0 : -kb * LEAP_KB * 0.5;
  } else {
    vic.vx = lx * kb;
    vic.vy = -ly * kb;
  }
  if (att) setFocus(att, vic);
  noteRunHit(vic, creditId);
  const ender = inCombo && att ? enderEffect(s, att, vic, mv, dir, kb) : undefined;
  if (vic.grounded && vic.vy < 0) vic.grounded = false;
  // Duelist string moves hold the target for at least the rig's stun, so strings combo at low damage.
  const minStun = att && att.arch === 'duelist' ? duelistNode(mv.name)?.stun ?? 0 : 0;
  // A held heavy link stuns for exactly its string stun: enough for the follow-up, no free combo near the 80% cutoff.
  const stun = ender?.stun ?? (sticky && heavyLink ? minStun : Math.max(minStun, Math.floor(kb * 1.6) + 4));
  setMode(vic, 'hitstun', Math.min(HITSTUN_MAX, stun));
  vic.fastFall = false;
  vic.pendingAirJump = 0;
  vic.usedUpSpecial = false; // getting hit gives your recovery back
  vic.airWhiff = false; // ...and wipes a whiffed air slash: no heavy landing after a knock
  vic.usedSideSpecial = false;
  vic.jumps = 1;
  vic.combo = 0;
  vic.comboTimer = 0;
  vic.riposte = 0;
  breakChain(vic);
  if (src) {
    vic.comboHits = vic.comboBy === src.id ? vic.comboHits + 1 : 1;
    vic.comboBy = src.id;
    src.stats.bestCombo = Math.max(src.stats.bestCombo, vic.comboHits);
  }
  // an ender whose job landed adds its confirm freeze to both sides (enderStunRun keeps it off the cap's count)
  const freeze = ender?.kind ? ENDER_FREEZE[ender.kind] : 0;
  const stop = Math.min(12, 3 + Math.floor(mv.dmg / 3)) + freeze;
  vic.hitstop = Math.max(vic.hitstop, stop); // max: a plain hit landing on the same frame mustn't cut the freeze short
  if (ender) enderStunRun(vic, creditId, !!ender.followUp, vic.timer + vic.hitstop);
  if (att) {
    // max: a crowd clear can land its ender and a plain hit on the same frame, and the attacker must stay frozen as
    // long as the ender's foe (or the confirm freeze would hand the attacker free frames)
    att.hitstop = Math.max(att.hitstop, stop);
    att.moveHit = true;
    att.combo++;
    att.comboTimer = COMBO_RESET;
  }
  if (att && overGuard && heldGuard) att.stats.overheads++;
  if (att && mv.name.endsWith('riposte')) att.stats.ripostes++;
  s.events.push({ k: 'hit', a: creditId, v: vic.id, dmg, x: cx, y: cy, kb, riposte: mv.name.endsWith('riposte') || undefined, ender: ender?.kind });
  return 'hit';
}

/** Directional influence: holding a direction bends a launch (lx, ly: unit vector, y-up) a little. */
function influence(vic: Player, lx: number, ly: number): [number, number] {
  const hx = dirX(vic);
  const hy = (held(vic, B.UP) ? 1 : 0) - (held(vic, B.DOWN) ? 1 : 0);
  if (!hx && !hy) return [lx, ly];
  const hl = Math.hypot(hx, hy);
  const rot = (DI_DEGREES * Math.PI / 180) * ((lx * hy - ly * hx) / hl);
  return [lx * Math.cos(rot) - ly * Math.sin(rot), lx * Math.sin(rot) + ly * Math.cos(rot)];
}

/**
 * A Duelist string ender landing as a combo hit (enders.ts): sets the foe's launch for the ender's job. Returns its
 * kind, the hit-stun to use, and whether it set up a follow-up (the caller fixes the stun cap: enderStunRun). Follow-up
 * enders (Launcher, Floor splat) lock out the next follow-up for ENDER_LOCK frames; inside the lock they knock back as
 * usual and return no kind (the job didn't happen, so the hit isn't tagged and gets no confirm).
 */
function enderEffect(s: GameState, att: Player, vic: Player, mv: Move, dir: number, kb: number): { kind?: EnderKind; stun?: number; followUp?: boolean } | undefined {
  const info = duelistEnder(mv.name);
  if (!info) return undefined;
  // never minus on hit: the foe stays in hit-stun at least until the attacker can act (Rending leap was -12)
  const safe = Math.max(duelistNode(mv.name)?.stun ?? 0, Math.floor(kb * 1.6) + 4, att.mvTotal - att.moveFrame + ENDER_SAFE_PLUS);
  const followUp = info.kind === 'launcher' || info.kind === 'splat';
  if (followUp && vic.enderLock > 0) return { stun: safe };
  if (info.kind === 'switch') {
    // thrown behind you on SWITCH_ANGLE; the foe's DI still bends it like any other launch
    const rad = (SWITCH_ANGLE * Math.PI) / 180;
    const [sx, sy] = influence(vic, Math.cos(rad) * dir, Math.sin(rad));
    vic.vx = sx * kb;
    vic.vy = -sy * kb;
  }
  if (!followUp) return { kind: info.kind, stun: safe };
  vic.enderLock = ENDER_LOCK;
  const stun = info.kind === 'launcher' ? LAUNCH_STUN : SPLAT_STUN;
  if (info.kind === 'launcher') {
    vic.vx = dir * LAUNCH_VX;
    vic.vy = -LAUNCH_VY;
  } else if (vic.grounded) {
    vic.vx = dir * SPLAT_VX;
    vic.vy = -SPLAT_BOUNCE_VY;
    emitAct(s, vic, 'bodyFloor');
  } else {
    // caught in the air: slammed down, and the floor bounces them up into the follow-up (land() in this file)
    vic.vx = dir * SPLAT_VX;
    vic.vy = SPLAT_SLAM_VY;
  }
  return { kind: info.kind, stun, followUp: true };
}

/** Damage after loadout perks: flat changes first, then the attacker's and victim's multipliers. */
function perkDamage(src: Player | null, vic: Player, mv: Move): number {
  let d = mv.dmg;
  if (src) {
    const m = modsOf(src);
    if (mv.tier === 1) d += m.lightDmgAdd;
    d = Math.max(1, d) * m.dmgDealtMul;
  }
  return Math.max(1, d * modsOf(vic).dmgTakenMul);
}

// Perk ids travel in snapshots (in the loadout); their combined numbers are rebuilt locally and cached.
const modsCache = new Map<string, PerkMods>();
function modsOf(p: Player): PerkMods {
  const perks = p.loadout.perks;
  if (perks.length === 0) return NEUTRAL_MODS;
  const key = p.arch + '|' + perks.join(',');
  let m = modsCache.get(key);
  if (!m) modsCache.set(key, (m = perkMods(perks, p.arch)));
  return m;
}

function shieldMax(p: Player) {
  return SHIELD_MAX * modsOf(p).shieldMul;
}

/** Getting parried fills a pip of your guard meter (blocking fills part of one); a full meter breaks your guard.
 *  Returns true when this broke it. */
function addGuardPip(s: GameState, p: Player, by: Player, n = 1) {
  p.guardPipTimer = 0;
  if ((p.guardPips += n) < GUARD_PIPS - 1e-6) return false;
  p.guardPips = 0;
  p.guardBroken = GUARD_BROKEN_FRAMES;
  by.stats.guardBreaks++;
  s.events.push({ k: 'guardbreak', a: by.id, v: p.id, x: p.x, y: p.y - PLAYER_H / 2 });
  return true;
}

/**
 * A held block hands the blocker the next move: the attacker's swing is stretched and they recoil a little. This
 * hit just reset the blocker's stun, so anyone else this guard blocked this frame is stretched to match it too.
 */
function blockEdge(s: GameState, att: Player, vic: Player, dir: number) {
  stretchBlocked(att, vic.timer);
  for (const e of s.events) {
    if (e.k !== 'block' || e.v !== vic.id || e.a === att.id) continue;
    const other = s.players.find((q) => q.id === e.a);
    if (other && other.mode === 'attack') stretchBlocked(other, vic.timer);
  }
  att.stickPx = -dir * BLOCK_RECOIL_PX;
  att.stickStep = BLOCK_RECOIL_PX / BLOCK_RECOIL_FRAMES;
}

/** Stretch a blocked swing so its owner acts BLOCK_EDGE frames after `stun` runs out; it only ever grows. */
function stretchBlocked(att: Player, stun: number) {
  const lag = blockLagFor(att, stun);
  if (lag <= att.blockLag) return;
  att.mvTotal += lag - att.blockLag;
  att.blockLag = lag;
}

/** Meter a block costs: BLOCK_PIP_HEAVY for a heavy, BLOCK_PIP_LIGHT for a light (or a projectile), more from behind. */
function blockPips(vic: Player, att: Player | null, mv: Move, fromX: number) {
  const base = blockedHeavy(att, mv) ? BLOCK_PIP_HEAVY : BLOCK_PIP_LIGHT;
  return fromBehind(vic, fromX) ? base * REAR_BLOCK_PIP_MULT : base;
}

/** True for a hit that costs the heavy block rate. */
function blockedHeavy(att: Player | null, mv: Move) {
  if (!att) return false;
  return att.arch === 'duelist' && !mv.aerial ? !isDuelistLight(mv.name) : mv.tier >= 2;
}

/**
 * Two tiers. Perfect (met in the first PERFECT_PARRY frames after the press): the attacker gets the full
 * stagger and the parrier a riposte window. Late: a deflect only, a short stagger and a push, and the
 * parrier stays in guard, so neither side gets a free hit. Either way only the attacker staggers.
 */
function parry(s: GameState, vic: Player, att: Player | null, x: number, y: number, perfect: boolean) {
  s.events.push({ k: 'parry', a: att ? att.id : -1, v: vic.id, x, y, perfect });
  chainParry(s, vic);
  vic.stats.parries++;
  if (perfect) vic.stats.perfectParries++;
  if (att) addGuardPip(s, att, vic);
  if (att) setFocus(vic, att); // you're in a duel with whoever you parried
  vic.flash = perfect ? 10 : 6;
  vic.invuln = Math.max(vic.invuln, PARRY_IFRAMES);
  vic.shieldContact = true;
  if (att) {
    const stop = perfect ? PARRY_STOP : PARRY_STOP / 2; // the clash holds a beat; equal on both sides so frame advantage is unchanged
    att.hitstop = Math.max(att.hitstop, stop);
    vic.hitstop = Math.max(vic.hitstop, stop);
  }
  if (att && !perfect) {
    setMode(att, 'stunned', LATE_PARRY_STUN);
    att.vx = (att.x >= vic.x ? 1 : -1) * LATE_PARRY_PUSH;
    return;
  }
  setMode(vic, vic.grounded ? 'idle' : 'air', 0);
  if (!att) return;
  setMode(att, 'stunned', PARRY_STUN);
  att.vx = 0;
  vic.riposte = RIPOSTE_WINDOW;
  vic.riposteTarget = att.id;
}

// ---------------------------------------------------------------- deaths and match flow

function checkBlastZones(s: GameState) {
  const bz = s.blast;
  for (const p of s.players) {
    if (p.mode === 'dead' || p.mode === 'out') continue;
    const out = p.x < bz.l || p.x > bz.r || p.y - PLAYER_H > bz.b || p.y < bz.t;
    if (out) kill(s, p);
  }
}

function kill(s: GameState, p: Player) {
  const x = Math.max(s.blast.l, Math.min(s.blast.r, p.x));
  const y = Math.max(s.blast.t, Math.min(s.blast.b, p.y));
  p.lives--;
  const bounty = p.streak >= STREAK_T2; // ending a full streak pays out
  p.streak = 0;
  p.shell = false;
  p.combo = 0;
  const killer = s.players.find((k) => k.id === p.lastHitBy && k !== p);
  if (killer && s.frame - p.lastHitFrame <= s.config.killCreditFrames) {
    killer.kills++;
    const before = streakTier(killer);
    killer.streak = Math.min(STREAK_T2, Math.max(killer.streak + 1, bounty ? STREAK_T1 : 0));
    const tier = streakTier(killer);
    if (tier === 2 && before < 2) killer.shell = true;
    if (tier > before) s.events.push({ k: 'streak', id: killer.id, tier, bounty });
    // A kill restores one life, up to the cap. Lives stop recharging in sudden death.
    // A kill at full lives is wasted (for now).
    const gain = !s.suddenDeath && !killer.eliminated && killer.lives < s.config.maxLives;
    if (gain) killer.lives++;
    s.events.push({ k: 'kill', killer: killer.id, victim: p.id, x, y, lifeGained: gain });
  } else {
    s.events.push({ k: 'selfdestruct', victim: p.id, x, y }); // no credit
  }
  p.lastHitBy = -1;
  p.vx = p.vy = 0;
  p.move = null;
  if (p.lives <= 0) {
    p.eliminated = true;
    p.mode = 'out';
    p.placement = s.players.filter((o) => !o.eliminated).length + 1;
    s.events.push({ k: 'eliminated', id: p.id });
  } else {
    p.mode = 'dead';
    p.respawnTimer = s.config.respawnDelayFrames;
  }
}

function respawn(s: GameState, p: Player) {
  const spots = stageOf(s).respawn;
  const sp = spots[(p.slot + s.frame) % spots.length];
  p.x = sp.x;
  p.y = sp.y;
  p.vx = p.vy = 0;
  p.damage = 0;
  p.grounded = true;
  p.jumps = 1;
  p.airDashes = airDashesFor(p.arch);
  p.usedUpSpecial = p.usedSideSpecial = p.airWhiff = false;
  p.shieldHp = shieldMax(p);
  p.guardPips = p.guardPipTimer = p.guardBroken = 0;
  p.stunRun = p.stunFree = 0;
  p.enderLock = 0;
  p.runBy = -1;
  p.feints = FEINTS_PER_LIFE;
  p.feintTimer = 0;
  p.invuln = s.config.respawnInvulnFrames;
  p.respawnInvuln = true;
  p.hitstop = 0;
  setMode(p, 'idle', 0);
}

/** Removes a player who left mid-match. */
export function forfeit(s: GameState, id: number) {
  const p = s.players.find((q) => q.id === id);
  if (!p || p.eliminated) return;
  p.lives = 0;
  p.eliminated = true;
  p.mode = 'out';
  p.placement = s.players.filter((o) => !o.eliminated).length + 1;
  s.events.push({ k: 'eliminated', id: p.id });
  updateMatch(s);
}

function updateMatch(s: GameState) {
  if (s.phase === 'ended') return;
  const c = s.config;

  // Leader glow: the single player ahead on the chosen stat. Ties mean nobody glows.
  s.leader = -1;
  if (c.leaderRule !== 'off') {
    const alive = s.players.filter((p) => !p.eliminated);
    const score = (p: Player) => (c.leaderRule === 'kills' ? p.kills : p.lives);
    const best = Math.max(0, ...alive.map(score));
    const top = alive.filter((p) => score(p) === best);
    const meaningful = c.leaderRule === 'kills' ? best > 0 : alive.some((p) => score(p) < best);
    if (top.length === 1 && meaningful) s.leader = top[0].id;
  }

  // Sudden death: lives stop recharging and the blast zones close in.
  if (c.suddenDeathSeconds > 0) {
    const start = c.suddenDeathSeconds * 60;
    if (!s.suddenDeath && s.frame >= start) {
      s.suddenDeath = true;
      s.events.push({ k: 'suddendeath' });
    }
    if (s.suddenDeath) {
      const t = Math.min(1, (s.frame - start) / Math.max(1, c.suddenDeathShrinkSeconds * 60));
      const a = stageOf(s).blast;
      const b = stageOf(s).blastMin;
      s.blast = { l: a.l + (b.l - a.l) * t, r: a.r + (b.r - a.r) * t, t: a.t + (b.t - a.t) * t, b: a.b + (b.b - a.b) * t };
    }
  }

  // Last player standing. A solo room is practice and never ends.
  if (s.players.length < 2) return;
  const alive = s.players.filter((p) => !p.eliminated);
  if (alive.length <= 1) {
    s.phase = 'ended';
    if (alive.length === 1) s.winner = alive[0].id;
    else {
      // Everyone left died on the same frame: most kills wins, otherwise a draw.
      const lastOut = s.players.filter((p) => p.placement === 1 || p.placement === 2);
      const best = Math.max(...lastOut.map((p) => p.kills));
      const top = lastOut.filter((p) => p.kills === best);
      s.winner = top.length === 1 ? top[0].id : -1;
    }
    for (const p of s.players) if (p.id === s.winner) p.placement = 1;
    s.events.push({ k: 'end', winner: s.winner });
  }
}
