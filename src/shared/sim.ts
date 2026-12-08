// Deterministic fixed-tick game simulation shared by the server (authoritative)
// and the client (prediction). No Math.random, no wall-clock time: the next state
// depends only on the current state and the input masks for this frame.

import { B } from './input';
import { DEFAULT_CONFIG, FEATURES, GameConfig } from './config';
import { STAGES, StageId, stageFor, PLAYER_H, PLAYER_HW, Platform, Stage } from './stage';
import { Dir, Move, Tier, moveByName, pickMove, SPECIAL_HITS } from './moves';
import { duelistNode } from './duelistTree';
import { NEUTRAL_MODS, PerkMods, perkMods, sanitizePerks } from './perks';
import { emptyLoadout, Loadout, moveVariants } from './progression';
import { trimSlots } from './cosmetics';

export type Arch = 'duelist' | 'brawler' | 'skirmisher' | 'warden';
export const ARCHETYPES: Arch[] = ['duelist', 'brawler', 'skirmisher', 'warden'];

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
  weapon: 'sword' | null;
  /** Duelist Blade Dance stacks (consecutive combo hits). */
  combo: number;
  comboTimer: number;
  // input
  btn: number;
  prev: number;
  buffer: number;
  bufferTimer: number;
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
  /** Duelist heavy out of a run: px of carried momentum still to spend as a lunge over the strike. */
  lunge: number;
  /** Guard meter (Ethan, 2026-12-07, Dueling Grounds style): pips filled by getting parried. Full = guard broken. */
  guardPips: number;
  /** Frames since the last pip was added; a pip drains every GUARD_PIP_DECAY frames after that. */
  guardPipTimer: number;
  /** Frames left with a broken guard: L does nothing (no guard, no parry). */
  guardBroken: number;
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
}

export interface Item {
  id: number;
  kind: 'sword';
  x: number; y: number; vx: number; vy: number;
  grounded: boolean;
  /** Player id while it is flying as a thrown projectile, otherwise -1. */
  thrownBy: number;
  flyTimer: number;
}

export type GameEvent =
  | { k: 'hit'; a: number; v: number; dmg: number; x: number; y: number; kb: number; riposte?: boolean }
  | { k: 'block'; a: number; v: number; x: number; y: number }
  /** perfect: met in the first frames of the parry (full stagger + riposte); otherwise a late deflect. */
  | { k: 'parry'; a: number; v: number; x: number; y: number; perfect: boolean }
  /** Two live hitboxes met: both swings bounce and both fighters reset to neutral. */
  | { k: 'clash'; a: number; v: number; x: number; y: number }
  /** A parry whiffed within a second of the last one: the long recovery. */
  | { k: 'mash'; v: number }
  | { k: 'armor'; a: number; v: number; x: number; y: number }
  | { k: 'shell'; a: number; v: number; x: number; y: number }
  | { k: 'streak'; id: number; tier: number; bounty: boolean }
  | { k: 'shieldbreak'; v: number; x: number; y: number }
  /** v's guard meter filled (the parry that did it was by a): v can't guard or parry for a while. */
  | { k: 'guardbreak'; a: number; v: number; x: number; y: number }
  | { k: 'kill'; killer: number; victim: number; x: number; y: number; lifeGained: boolean }
  | { k: 'selfdestruct'; victim: number; x: number; y: number }
  | { k: 'eliminated'; id: number }
  | { k: 'pickup'; id: number }
  | { k: 'suddendeath' }
  | { k: 'end'; winner: number };

export interface GameState {
  frame: number;
  phase: 'playing' | 'ended';
  winner: number;
  players: Player[];
  items: Item[];
  nextItemId: number;
  itemSpawnTimer: number;
  itemSpawnIdx: number;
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
const DASH_HEAVY_RUNUP = 0.5; // Run-up Uppercut windup speed, share of run speed (matches the Duelist preview)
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
const DASH_SPEED_GROUND = 13.33; // 800 px/s (was 900): 147 px dash
const DASH_SPEED_AIR = 11.5; // 690 px/s (was 780)
const DASH_COOLDOWN = 20;
const DODGE_IFRAMES: [number, number] = [2, 8];
const SHIELD_MAX = 100;
const SHIELD_DRAIN = 100 / 270; // a full guard held with nothing hitting it lasts 4.5 s (Ethan, 2026-12-07)
const SHIELD_REGEN = 0.35;
const PARRY_WINDOW = 8;
const DUELIST_PARRY_WINDOW = 12; // matches the rig's parry (active f2 to f14)
const WARDEN_PARRY_WINDOW = 14; // Warden keeps the widest window
const PARRY_STUN = 36;
// Parry depth (Ethan, 2026-12-07), mirrored from the Duelist preview. Starting numbers, tune by feel.
const PERFECT_PARRY = 3; // frames after the press (0-3, so 4 frames) that count as a perfect parry
const LATE_PARRY_STUN = 16; // a late parry only deflects: short stagger, the parrier keeps guarding
const LATE_PARRY_PUSH = 4;
const RIPOSTE_WINDOW = 20; // after a perfect parry, a light press within this many frames is the riposte
const MASH_WINDOW = 60; // a parry that whiffs within 1 s of the previous parry press...
const MASH_RECOVERY = 21; // ...recovers in 21 frames instead of the normal 5
const PARRY_TAP = 24; // released this soon after the press with nothing hitting the guard = a whiffed parry
const CLASH_STUN = 16; // both fighters' recoil when their live hitboxes meet
const CLASH_STOP = 6;
const CLASH_PUSH = 4;
const DISARM_STUN = 18; // Duelist 'Disarm' riposte: their sword goes flying, but the stun is short
const DUELIST_FINISHER_CHAIN = 2; // lights already chained before the finisher comes out
const SHIELDBREAK_STUN = 150;
// Guard meter (Ethan, 2026-12-07, like Dueling Grounds): every parry you suffer fills a pip; a full meter breaks
// your guard and you can't guard or parry for a short time. Starting numbers, tune by feel.
export const GUARD_PIPS = 3;
export const GUARD_BROKEN_FRAMES = 90; // 1.5 s with no guard and no parry
const GUARD_PIP_DECAY = 180; // a pip drains 3 s after your last one, then one every 3 s (Ethan)
// Combo assist (Ethan approved 2026-12-07/08, from the Duelist preview): stick to whoever you're comboing in a crowd.
const COMBO_KB = 0.5; // combo links push half as far and keep a grounded target on the ground (hit-stun still from full kb)
const STICKY_MOVES = new Set(['jab', 'sideLight', 'hl', 'ghostStep']); // the light links (Duelist L1, L2, Pommel, dash light)
const STICK_GAP = 46; // after a link the attacker slides toward this distance (feet to feet)...
const STICK_MAX = 16; // ...by at most this many px...
const STICK_FRAMES = 6; // ...over this many frames once the hit-stop ends
const GROUND_HITSTUN_SLIDE = 1 / (1 - 0.82); // how far a grounded flinch slides, per px/frame of knockback
export const FOCUS_RANGE = 160; // feet-to-feet distance within which your next swing turns to your focus
const FOCUS_DROP = 420; // focus is lost past this distance...
export const FOCUS_FRAMES = 180; // ...or 3 s after your last contact with them
const NUDGE_MAX = 24; // a swing at your focus closes up to this many px over its windup, if they're just out of reach
const CANCEL_WINDOW = 6;
const DUELIST_CANCEL_WINDOW = 12;
const BRAWLER_ARMOR = 8;
const COMBO_RESET = 60;
const HITSTUN_MAX = 60;
const DI_DEGREES = 15;
const SWORD_THROW_SPEED = 20;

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
      usedUpSpecial: false, usedSideSpecial: false, fastFall: false,
      mode: 'idle', timer: 0, jumpFromUp: false, pendingAirJump: 0,
      move: null, moveFrame: 0, mvStartup: 0, mvActive: 0, mvTotal: 0, hitIds: [], moveHit: false,
      dashCd: 0, dashX: 0, dashY: 0,
      damage: 0, lives: config.startingLives, kills: 0, streak: 0, shell: false, lastHitBy: -1, lastHitFrame: -9999,
      invuln: 0, respawnInvuln: false, hitstop: 0, shieldHp: shield, shieldPressFrame: -9999,
      weapon: null, combo: 0, comboTimer: 0,
      btn: 0, prev: 0, buffer: 0, bufferTimer: 0, respawnTimer: 0, eliminated: false, placement: 0, flash: 0,
      loadout: { ...(s.loadout ?? emptyLoadout()), perks }, variants: moveVariants(s.arch, s.loadout), chain: 0, route: '',
      riposte: 0, riposteTarget: -1, parryPrev: -9999, shieldContact: false, lunge: 0,
      guardPips: 0, guardPipTimer: 0, guardBroken: 0,
      focus: -1, focusAge: 0, nudge: 0, stickPx: 0, stickStep: 0, struck: false,
    };
  });
  return {
    frame: 0, phase: 'playing', winner: -1, players, items: [], nextItemId: 1,
    itemSpawnTimer: 120, itemSpawnIdx: 0, suddenDeath: false,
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
    const bufferable = B.JUMP | B.LIGHT | B.HEAVY | B.SPECIAL | B.SHIELD | B.DASH | B.PICKUP | (p.tapJump ? B.UP : 0);
    if (pressed & bufferable) {
      p.buffer |= pressed & bufferable;
      p.bufferTimer = s.config.inputBufferFrames;
    }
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
    if (p.hitstop > 0) {
      p.hitstop--;
      continue;
    }
    tickTimers(s, p);
    updatePlayer(s, p);
  }

  resolveHits(s);
  updateItems(s);
  checkBlastZones(s);
  updateMatch(s);
}

function tickTimers(s: GameState, p: Player) {
  p.focusAge++;
  if (p.stickPx !== 0) {
    const step = Math.sign(p.stickPx) * Math.min(Math.abs(p.stickPx), p.stickStep);
    p.stickPx -= step;
    if (p.grounded) p.x += ledgeRoom(s, p, step);
  }
  if (p.invuln > 0 && --p.invuln === 0) p.respawnInvuln = false;
  if (p.dashCd > 0) p.dashCd--;
  if (p.dropTimer > 0) p.dropTimer--;
  if (p.flash > 0) p.flash--;
  if (p.riposte > 0) p.riposte--;
  if (p.comboTimer > 0 && --p.comboTimer === 0) p.combo = 0;
  if (p.guardBroken > 0) p.guardBroken--;
  if (p.guardPips > 0 && ++p.guardPipTimer >= GUARD_PIP_DECAY) {
    p.guardPips--;
    p.guardPipTimer = 0;
  }
  if (p.bufferTimer > 0 && --p.bufferTimer === 0) p.buffer = 0;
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
      break;
    case 'jumpsquat':
      p.timer++;
      p.vx *= 0.8;
      // W+attack pressed together: the jump is cancelled into a grounded up-attack.
      if (p.jumpFromUp && tryAttack(s, p, false)) break;
      if (p.timer >= JUMPSQUAT) {
        const stillHeld = held(p, p.jumpFromUp ? B.UP : B.JUMP);
        p.vy = (stillHeld ? JUMP_V : SHORT_HOP_V) * modsOf(p).jumpMul;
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
      if (p.arch === 'duelist' && p.grounded && p.dashY === 0 && p.timer >= 3 && p.buffer & B.HEAVY) {
        consume(p, B.HEAVY);
        p.facing = (p.dashX >= 0 ? 1 : -1);
        p.dashCd = dashCdOf(p);
        p.chain = 0;
        startMove(s, p, slotMove(p, p.variants.dashAttack === 'ghostStep' ? 'ghostStep' : 'dashThrust'));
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
      if (p.timer >= DASH_FRAMES) {
        p.vx *= 0.5;
        p.vy *= 0.4;
        p.mode = p.grounded ? 'idle' : 'air';
        p.timer = 0;
        p.dashCd = dashCdOf(p);
      }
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
      p.timer++; // frames held: the client shows the guard bubble once it's clearly a hold
      turnGuard(p);
      p.shieldHp -= SHIELD_DRAIN;
      if (p.shieldHp <= 0) {
        shieldBreak(s, p);
        break;
      }
      if (consume(p, B.DASH)) {
        startDash(p);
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
        if (p.mode === 'shieldbreak') p.shieldHp = 40;
        // Still holding L after a blocked hit: stay in guard (a hold means a hold). The parry window
        // doesn't reopen: that needs a fresh press, and shieldContact stops a release from becoming a tap.
        const keepGuard = p.mode === 'shieldstun' && p.grounded && held(p, B.SHIELD) && p.guardBroken === 0 && p.shieldHp > 0;
        p.mode = keepGuard ? 'shield' : p.grounded ? 'idle' : 'air';
        if (keepGuard) p.timer = 30; // already a clear hold: the client shows the guard bubble straight away
        p.move = null;
      }
      break;
  }
}

/** Directional guard: facing locks when guard starts (nothing auto-turns it); A/D turns it to cover the other side. */
function turnGuard(p: Player) {
  const d = dirX(p);
  if (d !== 0) p.facing = d as 1 | -1;
}

/** Guard and parry cover only the side the fighter faces. A hit from directly on top counts as the front. */
export function guardCovers(vic: Player, fromX: number) {
  return (fromX - vic.x) * vic.facing >= 0;
}

function parryWindow(p: Player) {
  return Math.max(2, (p.arch === 'warden' ? WARDEN_PARRY_WINDOW : p.arch === 'duelist' ? DUELIST_PARRY_WINDOW : PARRY_WINDOW) + modsOf(p).parryWindowAdd);
}

/** Guard or tapped parry ends. A tap that met nothing, within a second of the previous parry press, is mashing: long recovery. */
function endGuard(s: GameState, p: Player) {
  const whiff = !p.shieldContact && s.frame - p.shieldPressFrame <= PARRY_TAP;
  if (whiff && p.shieldPressFrame - p.parryPrev <= MASH_WINDOW) {
    setMode(p, 'landing', MASH_RECOVERY);
    s.events.push({ k: 'mash', v: p.id });
  } else setMode(p, 'landing', 5);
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
    if (--p.pendingAirJump === 0 && p.jumps > 0 && !p.grounded) doubleJump(p);
  }

  if (tryAttack(s, p, !p.grounded)) return;

  if (p.buffer & B.PICKUP) {
    if (p.weapon) {
      consume(p, B.PICKUP);
      // Throwing off: U with a sword in hand does nothing.
      if (FEATURES.throwing) {
        startMove(s, p, moveByName('throw'));
        return;
      }
    }
    const it = p.weapon ? undefined : s.items.find((i) => i.thrownBy < 0 && Math.abs(i.x - p.x) < PLAYER_HW + 34 && i.y > p.y - PLAYER_H - 20 && i.y < p.y + 24);
    if (it) {
      consume(p, B.PICKUP);
      p.weapon = it.kind;
      s.items = s.items.filter((i) => i !== it);
      s.events.push({ k: 'pickup', id: p.id });
    }
  }

  if (p.grounded && p.buffer & B.SHIELD && held(p, B.SHIELD)) {
    consume(p, B.SHIELD);
    setMode(p, 'shield', 0);
    p.vx *= 0.5;
    integrate(s, p);
    return;
  }

  if (p.buffer & B.DASH && p.dashCd === 0 && (p.grounded || p.airDashes > 0)) {
    consume(p, B.DASH);
    startDash(p);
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
    if (consume(p, B.JUMP)) doubleJump(p);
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

function doubleJump(p: Player) {
  p.jumps--;
  p.vy = DOUBLE_JUMP_V * modsOf(p).jumpMul;
  p.fastFall = false;
  const d = dirX(p);
  if (d) {
    p.vx = d * AIR_SPEED * modsOf(p).airSpeedMul;
    p.facing = d as 1 | -1;
  }
}

function startDash(p: Player) {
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
  let mv = pickMove(tier, dir, aerial, p.weapon === 'sword');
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

/** A sim-picked move, in its sword form if the player is holding one. */
function slotMove(p: Player, name: string): Move {
  return moveByName(p.weapon === 'sword' ? 'sword_' + name : name);
}

/** Archetype and weapon twists that change a move's timing when it starts. */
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
  p.route = '';
  p.riposte = 0; // any attack spends the riposte window
  // Duelist grounded swings (not dash attacks). Facing was set from the held direction on the press
  // and stays locked until the attack ends (or a parry-cancel); a light route can turn it (updateAttack).
  // Lights keep up to 70% of run speed in either direction and steer through the swing.
  // Heavies keep at most 40%, only along the swing, and turn it into a lunge at the strike.
  const base = mv.name.replace('sword_', '');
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
  // Duelist + Sword, Blade Dance: each hit in the current combo makes the next attack faster.
  if (p.arch === 'duelist' && p.weapon === 'sword' && p.combo > 0) {
    const bonus = Math.min(3, p.combo);
    startup = Math.max(1, startup - bonus);
    recovery = Math.max(2, recovery - bonus * 2);
  }
  // Brawler + Sword, Greatsword Grip: heavy swings are slower.
  if (p.arch === 'brawler' && p.weapon === 'sword' && mv.tier === 2) startup += 4;
  if (mv.tier === 2) startup += modsOf(p).heavyStartupAdd; // Iron Frame
  p.mode = 'attack';
  p.move = mv.name;
  p.moveFrame = 0;
  p.mvStartup = startup;
  p.mvActive = active;
  p.mvTotal = startup + active + recovery;
  p.hitIds = [];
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
  if (p.weapon === 'sword') return 999; // Greatsword Grip: fully armoured heavy swings
  return BRAWLER_ARMOR; // Brawler base trait: super armour on heavy attacks
}

function moveShieldDmg(p: Player, mv: Move): number {
  if (p.arch === 'brawler' && p.weapon === 'sword' && mv.tier === 2) return 999; // breaks shields
  return mv.shieldDmg ?? mv.dmg * 1.4;
}

function updateAttack(s: GameState, p: Player) {
  const mv = moveByName(p.move!);
  p.moveFrame++;
  const f = p.moveFrame;

  // Duelist combo tree: J/K inside the window queues the next move; it comes out at the cancel frame, hit or whiff.
  const node = p.arch === 'duelist' && p.grounded ? duelistNode(mv.name) : undefined;

  // Duelist parry-cancel: L during your own grounded attack turns it into a parry, either as a feint
  // before the hitbox comes out, or in recovery from the cancel frame (string enders: 4 frames after
  // the hitbox ends). Active frames always commit, and the parry beats a queued route.
  if (p.arch === 'duelist' && p.grounded && mv.name !== 'throw' && p.buffer & B.SHIELD && held(p, B.SHIELD)) {
    const from = node?.win ? node.win[1] + (p.mvStartup - node.f[0]) : p.mvStartup + p.mvActive + 4;
    if (f <= p.mvStartup || f >= from) {
      consume(p, B.SHIELD);
      p.route = '';
      setMode(p, 'shield', 0);
      p.vx *= 0.5;
      return;
    }
  }
  if (node?.win && node.routes) {
    const shift = p.mvStartup - node.f[0]; // the window moves with the hitbox (route links, Blade Dance, perks)
    const [open, cancel, close] = node.win.map((x) => x + shift);
    if (!p.route && f >= open && f <= close + modsOf(p).cancelWindowAdd) {
      if (node.routes.heavy && consume(p, B.HEAVY)) p.route = node.routes.heavy;
      else if (node.routes.light && consume(p, B.LIGHT)) p.route = node.routes.light;
    }
    if (p.route && f >= cancel) {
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
  const window = (p.arch === 'duelist' ? DUELIST_CANCEL_WINDOW : CANCEL_WINDOW) + modsOf(p).cancelWindowAdd;
  if (p.moveHit && f > p.mvStartup && f <= p.mvStartup + p.mvActive + window && mv.name !== 'throw') {
    const next: Tier | 0 = p.buffer & B.SPECIAL ? 3 : p.buffer & B.HEAVY ? 2 : p.buffer & B.LIGHT ? 1 : 0;
    const inString = !!node && (!!node.routes || !!node.ends);
    const allowed = inString ? next === 3 : next > mv.tier || (p.arch === 'duelist' && next === mv.tier && next < 3);
    if (next && allowed && tryAttack(s, p, !p.grounded, true)) {
      updateAttack(s, p);
      return;
    }
  }

  // Move-specific motion.
  const base = mv.name.replace('sword_', '');
  if (base === 'upSpecial' && f === mv.startup) {
    p.vy = -19;
    p.vx = dirX(p) * 4;
    p.grounded = false;
    p.fastFall = false;
  }
  if ((base === 'finisher' || base === 'dashThrust') && f === p.mvStartup) p.vx = p.facing * (base === 'finisher' ? 7 : 12);
  if (base === 'finisherRecoil' && f === 1) p.vx = -p.facing * 8;
  if (base === 'riposte' && f === 5) p.vx = p.facing * 8; // the lunge in (rig root motion f5-f11)
  if (base === 'ghostStep' && f > p.mvStartup && f <= p.mvStartup + p.mvActive) p.vx = p.facing * 13; // passes through them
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
  if (base === 'throw' && f === p.mvStartup && p.weapon) {
    const up = held(p, B.UP);
    s.items.push({
      id: s.nextItemId++, kind: p.weapon, x: p.x + p.facing * 24, y: p.y - 40,
      vx: up ? p.facing * 6 : p.facing * SWORD_THROW_SPEED * modsOf(p).throwSpeedMul, vy: up ? -18 : -2,
      grounded: false, thrownBy: p.id, flyTimer: 45,
    });
    p.weapon = null;
  }

  if (mv.aerial && !p.grounded) {
    const d = dirX(p);
    const air = AIR_SPEED * modsOf(p).airSpeedMul;
    if (d) p.vx = Math.max(-air, Math.min(air, p.vx + d * AIR_ACCEL * 0.6));
  } else if (p.grounded && base !== 'sideSpecial' && !(base === 'ghostStep' && f <= p.mvStartup + p.mvActive)) {
    const d = dirX(p);
    if (p.arch === 'duelist' && isDuelistLight(mv.name) && !mv.aerial) {
      // light on the move: A/D drives the body up to 70% of run speed, no plant
      if (d) p.vx += (d * LIGHT_MOVE * RUN_SPEED - p.vx) * RUN_ACCEL;
      else p.vx *= RUN_STOP;
      const room = ledgeRoom(s, p, p.vx);
      if (Math.abs(room) < Math.abs(p.vx)) p.vx = room; // a swing never carries you off a ledge
    } else if (p.lunge > 0 && f < p.mvStartup) {
      p.vx *= HEAVY_GLIDE; // carried heavy: glide through the windup instead of a dead stop
    } else if (base === 'dashThrust' && f < p.mvStartup) {
      // Run-up Uppercut: the dash bleeds off as usual, but the two strides of the windup never drop below
      // half-run (no dead stop), then the cut surges at the strike. Never off a ledge.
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

  const wasGrounded = p.grounded;
  integrate(s, p, true, MAX_FALL, base === 'upSpecial' && f < mv.startup + mv.active ? 0.5 : 1);
  if (!wasGrounded && p.grounded && mv.aerial && f > 1) {
    setMode(p, 'landing', mv.landLag ?? 4);
    return;
  }
  if (f >= p.mvTotal) {
    setMode(p, p.grounded ? 'idle' : 'air', 0);
  }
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
      land(p, pl, wasGrounded);
      continue;
    }
    if (!pl.soft && p.y > pl.y && p.y - PLAYER_H < pl.y + pl.h) {
      if (prevY - PLAYER_H >= pl.y + pl.h - 0.01) {
        p.y = pl.y + pl.h + PLAYER_H; // bumped head on the underside
        p.vy = Math.max(0, -p.vy * 0.3);
      } else {
        p.x = p.x < (pl.x1 + pl.x2) / 2 ? pl.x1 - PLAYER_HW : pl.x2 + PLAYER_HW;
        p.vx = p.mode === 'hitstun' ? -p.vx * 0.4 : 0;
      }
    }
  }
}

function land(p: Player, pl: Platform, wasGrounded: boolean) {
  // A hard spike onto solid ground bounces instead of sticking.
  if (p.mode === 'hitstun' && p.vy > 12 && !pl.soft) {
    p.y = pl.y;
    p.vy = -p.vy * 0.45;
    return;
  }
  p.y = pl.y;
  p.vy = 0;
  p.grounded = true;
  p.fastFall = false;
  p.jumps = 1;
  p.airDashes = airDashesFor(p.arch);
  p.usedUpSpecial = false;
  p.usedSideSpecial = false;
  p.pendingAirJump = 0;
  if (!wasGrounded && p.mode === 'air') p.mode = 'idle';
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
  if (p.mode === 'dash' && p.arch === 'skirmisher' && p.weapon === 'sword' && p.timer >= 1 && p.timer <= 9) {
    return SPECIAL_HITS.dashSlash; // Dash-Slash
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
    // Lights hit one fighter, the closest in the arc (a fighter with i-frames doesn't stop the swing).
    // Heavies and specials still hit everyone they touch.
    const single = mv.tier === 1;
    for (const vic of touching) {
      if (single && att.struck) break;
      const dir = mv.centred ? (vic.x >= att.x ? 1 : -1) : att.facing;
      pending.push({ att, vic, mv, dir });
      if (single && vic.invuln <= 0) att.struck = true;
    }
  }
  for (const h of pending) {
    h.att.hitIds.push(h.vic.id);
    applyHit(s, h.att, h.vic, h.mv, h.dir, h.att.id);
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

function setFocus(p: Player, target: Player) {
  p.focus = target.id;
  p.focusAge = 0;
}

/** Turn p to face their focus for a new swing, unless a held direction points away from them. */
function aimAtFocus(s: GameState, p: Player, d: number) {
  const f = liveFocus(s, p);
  if (!f || Math.abs(f.y - p.y) > PLAYER_H || Math.abs(f.x - p.x) > FOCUS_RANGE || f.x === p.x) return;
  const toward = f.x > p.x ? 1 : -1;
  if (d !== 0 && d !== toward) return;
  p.facing = toward;
}

/** Returns what happened so callers (thrown weapons) can react. */
function applyHit(s: GameState, att: Player | null, vic: Player, mv: Move, dir: number, creditId: number, fromX = att ? att.x : vic.x): 'miss' | 'block' | 'parry' | 'armor' | 'hit' {
  if (vic.invuln > 0) return 'miss';
  const covered = guardCovers(vic, fromX); // attacks from behind go straight through guard and parry
  const cx = (vic.x + (att ? att.x : vic.x)) / 2;
  const cy = vic.y - PLAYER_H / 2;

  const inParry = (vic.mode === 'shield' || vic.mode === 'parry') && s.frame - vic.shieldPressFrame <= parryWindow(vic);
  if (covered && (vic.mode === 'shield' || vic.mode === 'shieldstun' || inParry)) {
    if (inParry) {
      // Melee parries report where the blade met the body (the hitbox centre, clamped to the
      // hurtbox), so the clash flash sits there and the rig can pick a low or high deflect.
      let py = cy;
      if (att && activeHit(att) === mv) {
        const hb = hitboxRect(att, mv);
        py = Math.min(vic.y, Math.max(vic.y - PLAYER_H, (hb.y1 + hb.y2) / 2));
      }
      parry(s, vic, att, cx, py, s.frame - vic.shieldPressFrame <= PERFECT_PARRY);
      return 'parry';
    }
    vic.shieldContact = true;
    vic.shieldHp -= att ? moveShieldDmg(att, mv) : mv.dmg * 1.4;
    if (att) {
      att.hitstop = 3;
      if (att.arch === 'duelist') att.moveHit = true; // Duelist can cancel on block
    }
    vic.hitstop = 3;
    if (att) setFocus(att, vic);
    if (vic.shieldHp <= 0) shieldBreak(s, vic);
    else {
      setMode(vic, 'shieldstun', Math.floor(mv.dmg * 0.7) + 3);
      vic.vx = dir * 3;
    }
    s.events.push({ k: 'block', a: att ? att.id : creditId, v: vic.id, x: cx, y: cy });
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
  const dmg = perkDamage(src, vic, mv);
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

  const kb = (mv.base + vic.damage * mv.growth) * modsOf(vic).kbTakenMul * (src ? (vic.id === s.leader ? modsOf(src).leaderKbMul : modsOf(src).otherKbMul) : 1);
  const rad = (mv.angle * Math.PI) / 180;
  let lx = Math.cos(rad) * dir;
  let ly = Math.sin(rad); // y-up
  // Directional influence: holding a direction bends the launch angle a little.
  const hx = dirX(vic);
  const hy = (held(vic, B.UP) ? 1 : 0) - (held(vic, B.DOWN) ? 1 : 0);
  if (hx || hy) {
    const hl = Math.hypot(hx, hy);
    const cross = (lx * hy - ly * hx) / hl;
    const rot = (DI_DEGREES * Math.PI / 180) * cross;
    const nx = lx * Math.cos(rot) - ly * Math.sin(rot);
    const ny = lx * Math.sin(rot) + ly * Math.cos(rot);
    lx = nx;
    ly = ny;
  }
  // Combo links push only a little and keep a grounded target on the ground; the attacker slides after them.
  const sticky = !!att && att.grounded && vic.grounded && STICKY_MOVES.has(mv.name.replace('sword_', ''));
  if (sticky) {
    vic.vx = lx * kb * COMBO_KB;
    vic.vy = 0;
    const drift = Math.abs(vic.vx) * GROUND_HITSTUN_SLIDE;
    const px = Math.max(0, Math.min(STICK_MAX, Math.abs(vic.x - att!.x) + drift - STICK_GAP));
    att!.stickPx = dir * px;
    att!.stickStep = px / STICK_FRAMES;
  } else {
    vic.vx = lx * kb;
    vic.vy = -ly * kb;
  }
  if (att) setFocus(att, vic);
  if (vic.grounded && vic.vy < 0) vic.grounded = false;
  // Duelist string moves hold the target for at least the rig's stun, so strings combo at low damage.
  const minStun = att && att.arch === 'duelist' ? duelistNode(mv.name)?.stun ?? 0 : 0;
  setMode(vic, 'hitstun', Math.min(HITSTUN_MAX, Math.max(minStun, Math.floor(kb * 1.6) + 4)));
  vic.fastFall = false;
  vic.pendingAirJump = 0;
  vic.usedUpSpecial = false; // getting hit gives your recovery back
  vic.usedSideSpecial = false;
  vic.jumps = 1;
  vic.combo = 0;
  vic.comboTimer = 0;
  vic.riposte = 0;
  const stop = Math.min(12, 3 + Math.floor(mv.dmg / 3));
  vic.hitstop = stop;
  if (att) {
    att.hitstop = stop;
    att.moveHit = true;
    att.combo++;
    att.comboTimer = COMBO_RESET;
  }
  s.events.push({ k: 'hit', a: creditId, v: vic.id, dmg, x: cx, y: cy, kb, riposte: mv.name.endsWith('riposte') || undefined });
  return 'hit';
}

/** Damage after loadout perks: flat changes first, then the attacker's and victim's multipliers. */
function perkDamage(src: Player | null, vic: Player, mv: Move): number {
  let d = mv.dmg;
  if (src) {
    const m = modsOf(src);
    if (mv.tier === 1) d += m.lightDmgAdd;
    if (mv.name.startsWith('sword_')) d += m.swordDmgAdd;
    if (mv === SPECIAL_HITS.thrownSword) d += m.thrownDmgAdd;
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

/** Getting parried fills a pip of your guard meter; the last one breaks your guard. */
function addGuardPip(s: GameState, p: Player, by: Player) {
  p.guardPipTimer = 0;
  if (++p.guardPips < GUARD_PIPS) return;
  p.guardPips = 0;
  p.guardBroken = GUARD_BROKEN_FRAMES;
  s.events.push({ k: 'guardbreak', a: by.id, v: p.id, x: p.x, y: p.y - PLAYER_H / 2 });
}

/**
 * Two tiers. Perfect (met in the first PERFECT_PARRY frames after the press): the attacker gets the full
 * stagger and the parrier a riposte window. Late: a deflect only, a short stagger and a push, and the
 * parrier stays in guard, so neither side gets a free hit. Either way only the attacker staggers.
 */
function parry(s: GameState, vic: Player, att: Player | null, x: number, y: number, perfect: boolean) {
  s.events.push({ k: 'parry', a: att ? att.id : -1, v: vic.id, x, y, perfect });
  if (att) addGuardPip(s, att, vic);
  if (att) setFocus(vic, att); // you're in a duel with whoever you parried
  vic.flash = perfect ? 10 : 6;
  vic.invuln = Math.max(vic.invuln, 4);
  vic.shieldContact = true;
  if (att) {
    const stop = perfect ? 8 : 4; // the clash holds a beat; equal on both sides so frame advantage is unchanged
    att.hitstop = Math.max(att.hitstop, stop);
    vic.hitstop = Math.max(vic.hitstop, stop);
  }
  if (att && !perfect && !(vic.arch === 'warden' && vic.weapon === 'sword')) {
    setMode(att, 'stunned', LATE_PARRY_STUN);
    att.vx = (att.x >= vic.x ? 1 : -1) * LATE_PARRY_PUSH;
    return;
  }
  setMode(vic, vic.grounded ? 'idle' : 'air', 0);
  if (!att) return;
  if (vic.arch === 'warden' && vic.weapon === 'sword') {
    // Counter-Edge: parrying with the sword triggers a guaranteed punish (any parry tier: the Warden's trait).
    vic.facing = att.x >= vic.x ? 1 : -1;
    att.invuln = 0;
    setMode(att, 'idle', 0);
    applyHit(s, vic, att, SPECIAL_HITS.counterEdge, vic.facing, vic.id);
    vic.mode = 'attack';
    vic.move = 'counterEdge';
    vic.moveFrame = 1;
    vic.mvStartup = 0;
    vic.mvActive = 1;
    vic.mvTotal = 13;
    vic.hitIds = [att.id];
    return;
  }
  let stun = PARRY_STUN;
  if (vic.arch === 'duelist' && vic.variants.riposte === 'disarm' && att.weapon) {
    // Disarm: their sword flies away from you; trade most of the punish window for it.
    const away = att.x >= vic.x ? 1 : -1;
    s.items.push({ id: s.nextItemId++, kind: att.weapon, x: att.x, y: att.y - 50, vx: away * 7, vy: -12, grounded: false, thrownBy: -1, flyTimer: 0 });
    att.weapon = null;
    stun = DISARM_STUN;
  }
  setMode(att, 'stunned', stun);
  att.vx = 0;
  vic.riposte = RIPOSTE_WINDOW;
  vic.riposteTarget = att.id;
}

// ---------------------------------------------------------------- items

function updateItems(s: GameState) {
  const held = s.players.filter((p) => p.weapon === 'sword').length;
  const alive = s.players.filter((p) => !p.eliminated).length;
  const cap = Math.max(1, Math.floor(alive / 2));
  if (held + s.items.length < cap) {
    if (--s.itemSpawnTimer <= 0) {
      const spawns = stageOf(s).weaponSpawns;
      const sp = spawns[s.itemSpawnIdx++ % spawns.length];
      s.items.push({ id: s.nextItemId++, kind: 'sword', x: sp.x, y: sp.y, vx: 0, vy: 0, grounded: false, thrownBy: -1, flyTimer: 0 });
      s.itemSpawnTimer = 360;
    }
  }

  for (const it of s.items) {
    const prevY = it.y;
    if (it.thrownBy >= 0) {
      it.vy += 0.25;
      if (--it.flyTimer <= 0) it.thrownBy = -1;
    } else {
      it.vy = Math.min(14, it.vy + 0.6);
      if (it.grounded) it.vx *= 0.8;
    }
    it.x += it.vx;
    it.y += it.vy;
    it.grounded = false;
    for (const pl of stageOf(s).platforms) {
      if (it.x < pl.x1 || it.x > pl.x2) continue;
      if (it.vy >= 0 && prevY <= pl.y && it.y >= pl.y) {
        it.y = pl.y;
        it.vy = 0;
        it.grounded = true;
        it.thrownBy = -1;
      }
    }
    if (it.thrownBy >= 0) {
      const box: Rect = { x1: it.x - 24, y1: it.y - 12, x2: it.x + 24, y2: it.y + 12 };
      for (const vic of s.players) {
        if (vic.id === it.thrownBy || vic.mode === 'dead' || vic.mode === 'out') continue;
        if (!overlap(box, hurtbox(vic))) continue;
        const thrower = s.players.find((p) => p.id === it.thrownBy) ?? null;
        const r = applyHit(s, null, vic, SPECIAL_HITS.thrownSword, Math.sign(it.vx) || 1, it.thrownBy, vic.x - (Math.sign(it.vx) || 1));
        if (r === 'miss') continue;
        if (r === 'parry' && thrower) {
          it.vx = -it.vx; // parried projectiles fly back
          it.thrownBy = vic.id;
          it.flyTimer = 45;
        } else {
          it.vx *= -0.2;
          it.vy = -6;
          it.thrownBy = -1;
        }
        break;
      }
    }
  }
  s.items = s.items.filter((it) => it.y < s.blast.b && it.x > s.blast.l && it.x < s.blast.r);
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
  p.weapon = null;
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
  p.usedUpSpecial = p.usedSideSpecial = false;
  p.shieldHp = shieldMax(p);
  p.guardPips = p.guardPipTimer = p.guardBroken = 0;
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
  p.weapon = null;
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
