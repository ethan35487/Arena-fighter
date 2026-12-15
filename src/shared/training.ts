// Beginner Training: twelve short drills and a spar, played as a local solo match against scripted bots.
//
// Nothing here touches the network. The client runs the real sim (createMatch + step) at 60 Hz with
// your keyboard mask, this file supplies the bots' masks, turns the sim's events and state changes into
// drill signals, and ticks goals off. Training earns no XP. Ethan approved the design on 8 Dec
// (preview: fighters/duelist/tutorial in the project files).

import { B } from './input';
import { createMatch, step, GameState, GameEvent, Player, PlayerSetup } from './sim';
import { DEFAULT_CONFIG, GameConfig } from './config';
import { STAGE } from './stage';
import { duelistNode } from './duelistTree';
import { emptyLoadout } from './progression';
import { PARRY_CHAIN_MAX } from './parryChain';
import { FEINT_VARIANT, FEINTS_PER_LIFE } from './feint';
import { BLOCK_REVERSAL } from './blockEdge';
import { botInput, BotBrain } from '../../server/bot';

export const ME = 1;
export const CYAN = 2;
export const AMBER = 3;
const MAIN = STAGE.platforms[0];

export const TRAINING_CONFIG: GameConfig = {
  ...DEFAULT_CONFIG,
  startingLives: 9,
  maxLives: 9,
  suddenDeathSeconds: 0,
  leaderRule: 'off',
  perks: false,
  respawnDelayFrames: 45,
  respawnInvulnFrames: 60,
};

/** Left and right gates of the first drill (close to the middle, so nobody runs off the edge). */
export const GATES = [MAIN.x1 + 150, MAIN.x2 - 150];
/** The two low floating platforms: they glow until you've stood on one. */
export const LOW_PLATFORMS = STAGE.platforms.filter((p) => p.soft && p.y > 400);

export interface GoalDef { id: string; text: string; need?: number; after?: string }
/**
 * stand: a dummy. attack: walks in and swings `btn` every `every` frames. guard: holds L facing you.
 * leap: jumps at you and throws the Leaping slash (air heavy). spar: the online bot brain.
 * baitParry: taps L the moment your heavy starts winding up, then lets go (so a feint leaves it whiffing).
 */
export interface BotSpec {
  id: number; x: number; mode: 'stand' | 'attack' | 'guard' | 'leap' | 'spar' | 'baitParry'; btn?: 'light' | 'heavy'; every?: number; gap?: number;
  /** Frames an attacking bot waits after you get hit or parry before it may swing again (default BOT_REST). */
  rest?: number;
  /** attack: mash `btn` through the combo windows for up to this many hits (a string, not one swing). */
  string?: number;
  /** guard: swing J straight out of the guard after blocking you (the block reversal). */
  reverse?: boolean;
}
/**
 * A demo step: wait, then hold buttons. The wait is frames, 'chain' (your current move's combo window opens),
 * 'blade' (an attacker's hitbox is BLADE_WAIT frames away: parry timing) or 'guard' (your block-stun just ended).
 */
export interface DemoStep { wait: number | 'chain' | 'blade' | 'guard'; btn: number; hold?: number }

/** Normalised things that happened this frame, for goals and coach lines. */
export type Signal =
  | { k: 'jump' } | { k: 'doubleJump' } | { k: 'drop' } | { k: 'dash'; air: boolean } | { k: 'dashJump' }
  /** fromGuard: the swing came straight out of a held guard (the block reversal). */
  | { k: 'start'; btn: 'L' | 'H'; running: boolean; chained: boolean; swing: number; fromGuard: boolean }
  | { k: 'hit'; v: number; move: string; btn: 'L' | 'H'; chained: boolean; riposte: boolean; broken: boolean; swing: number; stringLen: number; ender: string; reversal: boolean }
  /** Your swing was blocked by `v`. */
  | { k: 'blocked'; v: number }
  | { k: 'gotHit'; a: number }
  | { k: 'block'; a: number }
  | { k: 'parry'; a: number; perfect: boolean }
  | { k: 'guardbreak'; v: number }
  /** Your own guard broke: the guard meter filled, or the shield ran dry. */
  | { k: 'guardbroken' }
  | { k: 'mash' }
  /** You cancelled a heavy's windup with Feint. */
  | { k: 'feint' };

export interface DrillDef {
  id: string;
  chapter: string;
  title: string;
  why: string;
  keys: string[];
  goals: GoalDef[];
  me: number;
  bots: BotSpec[];
  hint?: string;
  /** Show the closing timing ring on attackers' swings. */
  ring?: boolean;
  /** No invisible walls at the stage edges (the recovery drill, and the spar). */
  openEdges?: boolean;
  /** Keep damage and open edges (the spar). Drills reset everyone to 0% every frame and wall off the stage edges. */
  keepDamage?: boolean;
  /** Equip the Feint sidegrade with unlimited feints (the feint drill). */
  feint?: boolean;
  demo?: DemoStep[];
  on?(run: TrainingRun, s: Signal): void;
  update?(run: TrainingRun): void;
}

const L = B.LIGHT, H = B.HEAVY, SH = B.SHIELD;
/** A block counts as answered if you hit the attacker back within this many frames (1 s) of it. */
const PUNISH_FRAMES = 60;
/** The leaping bot jumps when it's this close (px, feet to feet)... */
const LEAP_RANGE = 120;
/** ...and presses heavy this many frames into the jump. */
const LEAP_PRESS = 9;
/** A guarding bot raises its shield when you're this close (px). */
const GUARD_RANGE = 240;
/** The baiting bot holds its parry this many frames (about one parry window) before letting go. */
const BAIT_HOLD = 14;
/** A hit counts as a feint punish if it lands within this many frames (1.5 s) of the feint. */
const FEINT_PUNISH_FRAMES = 90;
/** Training chapter for optional drills: they don't count toward the completion reward. */
export const ADVANCED = 'Advanced';
/**
 * Optional chapters, in menu order, with the line the drill list shows above each. Their drills sit after the core
 * drills and don't count toward the reward. A new optional section (Combos) adds its chapter here and appends its
 * drills to DRILLS.
 */
export const OPTIONAL_CHAPTERS: Record<string, string> = {
  [ADVANCED]: 'Optional. These don’t count toward the reward.',
};
/** Misses since your last goal progress before the coach shows the drill's hint (and offers the demo). */
export const STUCK_FAILS = 3;
/** A 'blade' demo step fires this many frames before the attacker's hitbox: inside the perfect-parry window. */
const BLADE_WAIT = 2;
/** A string bot presses its button again every this many frames inside a swing (a masher). */
const MASH_EVERY = 4;
/** A reversing guard bot swings out of its guard this many frames after its block-stun ends (a human reaction). */
const REVERSE_DELAY = 3;
/** The chain drill's bot swings every this many frames, so parries land well inside the 1 s chain window. */
const CHAIN_EVERY = 30;
/** Breathing room (frames) an attacking bot gives you after you get hit or parry. */
const BOT_REST = 40;
/**
 * The chain drill's shorter breathing room. With BOT_REST the next swing after a perfect parry landed exactly 60
 * frames later, right on the edge of the 1 s chain window, so a chain could drop with no mistake from you.
 */
const CHAIN_REST = 16;
const isAirMove = (move: string) => move.startsWith('air') || move.includes('Air');

export const DRILLS: DrillDef[] = [
  {
    id: 'move', chapter: 'Move', title: 'Run and jump', keys: ['A', 'D', 'W', 'S'],
    why: 'Whoever controls the space picks when the fight starts.',
    me: 800, bots: [],
    goals: [
      { id: 'gates', text: 'Run to both glowing gates (A / D)', need: 2 },
      { id: 'jump', text: 'Jump (W)' },
      { id: 'double', text: 'Jump again in the air (W, then W)' },
      { id: 'plat', text: 'Double-jump up through a glowing platform and land on it', after: 'double' },
      { id: 'drop', text: 'Hold S to drop back down through it', after: 'plat' },
    ],
    update(run) {
      const me = run.me;
      if (me.mode === 'dead') return;
      if (me.x < GATES[0] && !run.flags.gateL) { run.flags.gateL = true; run.bump('gates'); }
      if (me.x > GATES[1] && !run.flags.gateR) { run.flags.gateR = true; run.bump('gates'); }
      if (me.grounded && me.y < MAIN.y - 40) run.bump('plat');
    },
    on(run, s) {
      if (s.k === 'jump') run.bump('jump');
      if (s.k === 'doubleJump') { run.bump('jump'); run.bump('double'); }
      if (s.k === 'drop') run.bump('drop');
    },
    demo: [
      { wait: 0, btn: B.RIGHT, hold: 14 }, { wait: 2, btn: B.UP, hold: 12 },
      { wait: 20, btn: B.UP, hold: 10 }, { wait: 80, btn: B.DOWN, hold: 12 },
    ],
  },
  {
    id: 'dash', chapter: 'Move', title: 'Dash', keys: ['Shift', 'W', 'A', 'D'],
    why: 'Dash is your fastest way in and out of a fight, and it can carry you back to the stage.',
    me: 700, bots: [],
    goals: [
      { id: 'dash', text: 'Dash along the ground (Shift)', need: 2 },
      { id: 'air', text: 'Air dash: jump, then Shift' },
      { id: 'djump', text: 'Dash, then jump the moment it ends (Shift, then W)' },
    ],
    on(run, s) {
      if (s.k === 'dash') run.bump(s.air ? 'air' : 'dash');
      if (s.k === 'dashJump') run.bump('djump');
    },
    demo: [
      { wait: 0, btn: B.RIGHT | B.DASH, hold: 3 }, { wait: 40, btn: B.LEFT | B.DASH, hold: 3 },
      { wait: 40, btn: B.UP, hold: 14 }, { wait: 16, btn: B.RIGHT | B.DASH, hold: 3 },
      { wait: 60, btn: B.LEFT | B.DASH, hold: 3 }, { wait: 9, btn: B.UP, hold: 14 },
    ],
  },
  {
    id: 'recover', chapter: 'Move', title: 'Get back on stage', keys: ['W', 'Shift', 'I', 'A', 'D'], openEdges: true,
    why: 'Fall too far off the stage and you lose a life. Save the up special for last: it only works once per trip.',
    hint: 'Hold A/D toward the stage the whole time',
    me: 800, bots: [],
    goals: [
      { id: 'jump', text: 'Off the edge: jump again in the air (W)' },
      { id: 'dash', text: 'Off the edge: air dash up toward the stage (W + Shift)' },
      { id: 'special', text: 'Off the edge: up special (W + I)' },
      { id: 'land', text: 'Land back on the stage (any platform)', need: 3 },
    ],
    update(run) {
      const me = run.me;
      const off = me.x < MAIN.x1 || me.x > MAIN.x2;
      if (me.mode === 'dead') { run.flags.launch = 0; run.flags.away = false; return; }
      // put you off the edge (alternating sides) once you're standing, and again after each recovery
      if (!run.flags.away && run.frames > 70 && me.grounded && run.state.frame >= ((run.flags.launch as number) || 0)) {
        const side = (run.flags.side = run.flags.side === 1 ? -1 : 1) as number;
        run.place(me, side > 0 ? MAIN.x2 + 150 : MAIN.x1 - 150);
        Object.assign(me, { y: MAIN.y - 40, grounded: false, mode: 'air', vy: 2, facing: -side, jumps: 1, airDashes: 1, usedUpSpecial: false });
        run.flags.away = true;
        run.flags.byDemo = false;
      }
      if (run.demoOn) run.flags.byDemo = true; // a trip the demo flew doesn't count
      if (run.flags.away && !run.flags.byDemo && !me.grounded) { // any time before you land counts
        if (me.jumps < (run.flags.jumps as number ?? 1)) run.bump('jump');
        if (me.airDashes < (run.flags.dashes as number ?? 1)) run.bump('dash');
        if (me.usedUpSpecial) run.bump('special');
      }
      run.flags.jumps = me.jumps;
      run.flags.dashes = me.airDashes;
      if (run.flags.away && me.grounded && !off) { // any platform counts
        run.flags.away = false;
        run.flags.launch = run.state.frame + 50;
        if (!run.flags.byDemo) { run.bump('land'); run.toast('Back on stage. Again!'); }
      }
    },
    demo: [
      { wait: 0, btn: B.LEFT, hold: 90 }, { wait: 10, btn: B.UP, hold: 6 },
      { wait: 26, btn: B.LEFT | B.UP | B.DASH, hold: 3 }, { wait: 22, btn: B.UP | B.SPECIAL, hold: 4 },
    ],
  },
  {
    id: 'strike', chapter: 'Fight', title: 'Light and heavy', keys: ['J', 'K', 'A', 'D'],
    why: 'Lights are quick and keep you moving. Heavies hit harder and hit everyone they touch, but you are committed.',
    me: 640, bots: [{ id: CYAN, x: 860, mode: 'stand' }],
    goals: [
      { id: 'light', text: 'Hit {Cyan} with a light (J)', need: 3 },
      { id: 'heavy', text: 'Hit {Cyan} with a heavy (K)', need: 2 },
      { id: 'run', text: 'Hit with a light while running (hold A/D, tap J)' },
    ],
    on(run, s) {
      if (s.k !== 'hit' || s.v !== CYAN) return;
      if (s.btn === 'L' && !s.chained) run.bump('light');
      if (s.btn === 'H' && !s.chained) run.bump('heavy');
      if (s.btn === 'L' && run.lastStartRunning) run.bump('run');
    },
    demo: [{ wait: 0, btn: B.RIGHT, hold: 26 }, { wait: 0, btn: L, hold: 3 }, { wait: 50, btn: H, hold: 3 }],
  },
  {
    id: 'combo', chapter: 'Fight', title: 'Strings', keys: ['J', 'K'],
    why: 'The order of J and K picks the move. Press the next button as the blade lands. Lights keep your target close; heavies send them flying.',
    me: 730, bots: [{ id: CYAN, x: 790, mode: 'stand' }],
    goals: [
      { id: 'lll', text: 'Land a full 3-hit string: J J J' },
      { id: 'llh', text: 'End a string with a heavy: J J K' },
      { id: 'run3', text: 'Run at {Cyan} and land J J J straight off the run', after: 'lll' },
    ],
    on(run, s) {
      if (s.k === 'start' && !s.chained && (run.stringLen === 1 || run.stringLen === 2)) run.fail('Dropped: press the next button as soon as the blade connects');
      if (s.k === 'hit' && s.stringLen >= 3 && s.ender === 'LLL') { if (run.done('lll') && run.stringRunning) run.bump('run3'); run.bump('lll'); }
      if (s.k === 'hit' && s.stringLen >= 3 && s.ender === 'LLH') run.bump('llh');
    },
    demo: [{ wait: 0, btn: L, hold: 3 }, { wait: 'chain', btn: L, hold: 3 }, { wait: 'chain', btn: L, hold: 3 }],
  },
  {
    id: 'block', chapter: 'Defend', title: 'Block', keys: ['L'],
    why: 'Holding L blocks hits from any side, but a block from behind costs more guard, so face the threat (A/D). You can’t attack while you hold it. Let go to punish.',
    me: 700, bots: [{ id: CYAN, x: 800, mode: 'attack', btn: 'light', every: 90, gap: 62 }],
    goals: [
      { id: 'block', text: 'Hold L and block {Cyan}’s lights', need: 3 },
      { id: 'heavy', text: '{Cyan} switches to heavies: block 2 of those', need: 2, after: 'block' },
    ],
    update(run) {
      if (run.done('block') && !run.flags.heavies) {
        run.flags.heavies = true;
        run.bots.get(CYAN)!.spec.btn = 'heavy';
        run.bots.get(CYAN)!.spec.every = 100;
        run.toast('{Cyan} switches to heavies');
      }
    },
    on(run, s) {
      if (s.k === 'block' && s.a === CYAN) run.bump(run.done('block') ? 'heavy' : 'block');
      if (s.k === 'gotHit') run.fail('Hold L before the blade lands');
    },
    demo: [{ wait: 0, btn: SH, hold: 150 }],
  },
  {
    id: 'parry', chapter: 'Defend', title: 'Parry and riposte', keys: ['L', 'J'],
    why: 'A parry staggers the attacker and opens a riposte that hits everyone in front of you. Chain parries within 1 s for up to 3 stacks: wider window, faster riposte. Mashing L leaves you wide open.',
    hint: 'Tap L when the ring turns white and the blade glints',
    ring: true,
    me: 700, bots: [{ id: CYAN, x: 800, mode: 'attack', btn: 'heavy', every: 125, gap: 62 }],
    goals: [
      { id: 'parry', text: 'Parry {Cyan} (tap L as the blade comes)', need: 2 },
      { id: 'perfect', text: 'Land a perfect parry (white flash)' },
      { id: 'riposte', text: 'Riposte: tap J straight after a perfect parry' },
    ],
    on(run, s) {
      if (s.k === 'parry') {
        run.bump('parry');
        if (s.perfect) run.bump('perfect');
        else run.toast('Late parry: it only deflects. Tap a touch earlier for a perfect');
      }
      if (s.k === 'hit' && s.riposte) run.bump('riposte');
      if (s.k === 'gotHit') run.fail('Too late: tap L just as the ring turns white');
      if (s.k === 'mash') run.fail('Mashed: one clean tap, or you stay open for longer');
    },
    demo: [{ wait: 'blade', btn: SH, hold: 4 }, { wait: 10, btn: L, hold: 3 }],
  },
  {
    id: 'break', chapter: 'Defend', title: 'Guard break', keys: ['L', 'J', 'K'],
    why: 'Every parry you suffer fills a pip. The third shatters your guard for 1.5 s. It works on you too.',
    me: 700, bots: [{ id: CYAN, x: 800, mode: 'attack', btn: 'heavy', every: 96, gap: 62 }],
    goals: [
      { id: 'break', text: 'Parry {Cyan} 3 times to break their guard' },
      { id: 'punish', text: 'Hit {Cyan} while their guard is broken', after: 'break' },
    ],
    on(run, s) {
      if (s.k === 'guardbreak' && s.v === CYAN) { run.bump('break'); run.toast('Guard broken: hit them now!', true); }
      if (s.k === 'hit' && s.v === CYAN && s.broken) run.bump('punish');
      if (s.k === 'gotHit') run.fail('Tap L as the blade comes. Pips drain if you wait too long');
    },
    demo: [{ wait: 'blade', btn: SH, hold: 4 }, { wait: 'blade', btn: SH, hold: 4 }, { wait: 'blade', btn: SH, hold: 4 }, { wait: 16, btn: L, hold: 3 }],
  },
  {
    id: 'turtle', chapter: 'Defend', title: 'Don’t turtle', keys: ['L', 'J'],
    why: 'A blocked swing recovers late, so the blocker moves first. But every block wears your guard down, and hold it too long and it breaks.',
    me: 700, bots: [{ id: CYAN, x: 800, mode: 'attack', btn: 'heavy', every: 60, gap: 62 }],
    goals: [
      { id: 'punish', text: 'Block {Cyan}, then let go of L, step in and hit back at once: you’re free first', need: 2 },
      { id: 'turtle', text: 'Now just hold L and keep blocking until your own guard breaks', after: 'punish' },
    ],
    on(run, s) {
      if (s.k === 'block' && s.a === CYAN) run.flags.blockAt = run.frames;
      if (s.k === 'hit' && s.v === CYAN && run.frames - ((run.flags.blockAt as number) || -999) <= PUNISH_FRAMES) run.bump('punish');
      if (s.k === 'guardbroken' && run.done('punish')) {
        run.bump('turtle');
        run.toast('Broken by your own blocks. Mix in parries and let go of L', true);
      }
      if (s.k === 'gotHit' && !run.done('punish')) run.fail('Hold L until the blade lands, then let go and hit');
    },
  },
  {
    id: 'overhead', chapter: 'Fight', title: 'Overheads', keys: ['W', 'J', 'K', 'L'],
    why: 'Air attacks come down over a block. The air light hits through it; the air heavy, the Leaping slash, breaks it. Both can still be parried.',
    hint: 'Jump from just outside sword reach, swing as you come down',
    ring: true,
    me: 680, bots: [{ id: CYAN, x: 800, mode: 'guard' }],
    goals: [
      { id: 'air', text: 'Jump at {Cyan} and hit their block with an air light (W, then J)', need: 2 },
      { id: 'leap', text: 'Break {Cyan}’s block with an air heavy (W, then K)', after: 'air' },
      { id: 'parry', text: '{Cyan} leaps at you now: parry the Leaping slash (tap L)', after: 'leap' },
    ],
    update(run) {
      if (run.done('leap') && !run.flags.leaping) {
        run.flags.leaping = true;
        run.bots.get(CYAN)!.spec.mode = 'leap';
        run.bots.get(CYAN)!.cool = 70;
        run.toast('Your turn to defend: {Cyan} leaps in');
      }
    },
    on(run, s) {
      if (s.k === 'hit' && s.v === CYAN && s.btn === 'L' && isAirMove(s.move)) run.bump('air');
      if (s.k === 'guardbreak' && s.v === CYAN) { run.bump('leap'); run.toast('Guard broken!', true); }
      if (s.k === 'parry' && s.a === CYAN) run.bump('parry');
      if (s.k === 'gotHit' && run.flags.leaping) run.fail('Watch the hop: tap L as the ring turns white');
    },
    demo: [{ wait: 0, btn: B.UP | B.RIGHT, hold: 6 }, { wait: 14, btn: L | B.RIGHT, hold: 3 }], // swings on the way down, where the blade reaches
  },
  {
    id: 'crowd', chapter: 'Crowd', title: 'Focus and cleave', keys: ['J', 'K', 'A', 'D'],
    why: 'Lights hit one fighter, so your combo stays clean. Heavies hit everyone they touch.',
    me: 800, bots: [{ id: CYAN, x: 940, mode: 'stand' }, { id: AMBER, x: 660, mode: 'stand' }],
    goals: [
      { id: 'focus', text: 'Hit {Cyan}: the ring under them is your focus' },
      { id: 'switch', text: 'Switch: hold A/D toward {Amber} and swing', after: 'focus' },
      { id: 'cleave', text: 'Hit both with one heavy (K)', after: 'switch' },
    ],
    update(run) {
      if (run.flags.lineUpAt && run.state.frame >= (run.flags.lineUpAt as number)) {
        run.flags.lineUpAt = 0;
        // Amber blinks in beside Cyan (hard-light, no walking through you) so one heavy can catch both
        const cy = run.player(CYAN), am = run.player(AMBER), me = run.me;
        const side = cy.x >= me.x ? 1 : -1;
        let x = cy.x + side * 46;
        if (x < MAIN.x1 + 40 || x > MAIN.x2 - 40) x = cy.x - side * 46;
        run.place(am, x);
        run.bots.get(AMBER)!.home = x;
        run.bots.get(CYAN)!.home = cy.x;
        run.toast('{Amber} blinks in beside {Cyan}. Catch both with K');
      }
    },
    on(run, s) {
      if (s.k !== 'hit') return;
      if (s.v === CYAN) run.bump('focus');
      if (s.v === AMBER && run.done('focus') && !run.done('switch')) {
        run.bump('switch');
        run.flags.lineUpAt = run.state.frame + 40;
      }
      if (s.btn === 'H' && run.swingVictims.size >= 2) run.bump('cleave');
    },
  },
  {
    id: 'switch', chapter: 'Crowd', title: 'Switch targets', keys: ['A', 'D', 'J'],
    why: 'Your swings turn to your focus. A quick tap of A or D toward someone else moves the focus to them, even mid-string.',
    me: 800, bots: [{ id: CYAN, x: 860, mode: 'stand' }, { id: AMBER, x: 740, mode: 'stand' }],
    goals: [
      { id: 'focus', text: 'Hit {Cyan} with a light (J) to focus them' },
      { id: 'tap', text: 'Tap A/D toward {Amber}: the ring jumps to them', after: 'focus' },
      { id: 'hit', text: 'Now hit {Amber}', after: 'tap' },
      { id: 'mid', text: 'In one string: hit one, tap toward the other, hit them', after: 'hit' },
    ],
    update(run) {
      const f = run.me.focus;
      const hitAmber = run.state.events.some((e) => e.k === 'hit' && e.a === ME && e.v === AMBER);
      if (f === AMBER && run.flags.focus === CYAN && !hitAmber) run.bump('tap');
      run.flags.focus = f;
    },
    on(run, s) {
      if (s.k !== 'hit') return;
      if (s.v === CYAN) run.bump('focus');
      if (s.v === AMBER && run.done('tap')) run.bump('hit');
      if (s.chained && s.stringLen >= 2 && run.flags.lastV !== s.v) run.bump('mid');
      run.flags.lastV = s.v;
    },
  },
  {
    id: 'spar', chapter: 'Crowd', title: 'Spar', keys: ['J', 'K', 'L', 'Shift'],
    why: 'Everything at once. The bots fight each other too.',
    me: 800, keepDamage: true,
    bots: [{ id: CYAN, x: 1080, mode: 'spar' }, { id: AMBER, x: 520, mode: 'spar' }],
    goals: [
      { id: 'hits', text: 'Land 12 hits', need: 12 },
      { id: 'parry', text: 'Parry anyone' },
      { id: 'string', text: 'Land a 3-hit string' },
    ],
    on(run, s) {
      if (s.k === 'hit') { run.bump('hits'); if (s.stringLen >= 3) run.bump('string'); }
      if (s.k === 'parry') run.bump('parry');
    },
  },
  {
    id: 'feint', chapter: ADVANCED, title: 'Feint', keys: ['K', 'I', 'J'], feint: true,
    why: 'Tap I while a heavy winds up and it cancels into a fake. A bot that parries on the windup swings its parry at nothing, and you get 8 frames with no guard of your own to cash in before it recovers. You have 3 per life in a match.',
    hint: 'Start a heavy (K), tap I mid-windup, then hit {Cyan} once their parry whiffs',
    me: 700, bots: [{ id: CYAN, x: 790, mode: 'baitParry', gap: 62 }],
    goals: [
      { id: 'feint', text: 'Start a heavy (K) and cancel it with I' },
      { id: 'punish', text: 'Punish: hit {Cyan} right after their parry whiffs', need: 2, after: 'feint' },
    ],
    on(run, s) {
      if (s.k === 'feint') { run.bump('feint'); run.flags.feintAt = run.frames; }
      if (s.k === 'hit' && s.v === CYAN && run.frames - Number(run.flags.feintAt ?? -999) <= FEINT_PUNISH_FRAMES) {
        run.flags.feintAt = -999;
        run.bump('punish');
      }
      if (s.k === 'gotHit') run.fail('Tap I during the windup, before the blade comes out');
    },
    demo: [{ wait: 0, btn: H, hold: 3 }, { wait: 6, btn: B.SPECIAL, hold: 3 }, { wait: 18, btn: L, hold: 3 }],
    update(run) { run.me.feints = FEINTS_PER_LIFE; },
  },
  {
    id: 'chain', chapter: ADVANCED, title: 'Parry chain', keys: ['L', 'J'],
    why: 'Parries within 1 s of each other stack: each stack widens your window and speeds up your riposte. A whiff or a hit taken clears the chain. Three stacks need four parries in a row. Any parry keeps the chain, but only a perfect one (tapped as the ring turns white) opens the riposte.',
    hint: 'Parry each blade, both sides. At 3 stacks wait for white, tap L, then J straight away',
    ring: true,
    me: 700, bots: [{ id: CYAN, x: 770, mode: 'attack', btn: 'light', every: CHAIN_EVERY, gap: 62, rest: CHAIN_REST }, { id: AMBER, x: 630, mode: 'attack', btn: 'light', every: CHAIN_EVERY, gap: 62, rest: CHAIN_REST }],
    goals: [
      { id: 'two', text: 'Chain 2 parries inside 1 s (1 stack)' },
      { id: 'three', text: 'Build the chain to 3 stacks (4 parries in a row)', after: 'two' },
      { id: 'riposte', text: 'Cash it in at 3 stacks: perfect parry (tap on white), then J at once', after: 'three' },
    ],
    on(run, s) {
      if (s.k === 'parry') {
        const stacks = run.me.parryChain;
        if (stacks >= 1) run.bump('two');
        if (stacks >= PARRY_CHAIN_MAX) run.bump('three');
        if (stacks >= 1) run.toast(`Chain x${stacks}`);
        run.flags.ripArmed = s.perfect && stacks >= PARRY_CHAIN_MAX;
      }
      if (s.k === 'hit' && s.riposte && run.flags.ripArmed) { run.flags.ripArmed = false; run.bump('riposte'); }
      if (s.k === 'gotHit') run.toast('Chain broken: tap L as the ring turns white');
      if (s.k === 'mash') run.toast('Mashed: one clean tap per swing');
    },
  },
  {
    id: 'reversal', chapter: ADVANCED, title: 'Swing out of a block', keys: ['L', 'J'],
    why: 'A block hands you the next move: the blocked attacker is stuck for a beat after your block-stun ends. Keep holding L and press J as the block spark fades, and your swing comes straight out of the guard. Against a mashed string you must be quick: their next hit is coming. Let go of L first and you lose the head start.',
    hint: 'Hold L. As the spark fades (not before), press J with L still down',
    me: 700, bots: [{ id: CYAN, x: 790, mode: 'attack', btn: 'light', string: 1, every: 100, gap: 62 }],
    goals: [
      { id: 'block', text: 'Hold L and block {Cyan}’s swing (L)' },
      { id: 'rev', text: 'Keep L held and press J as the block ends: your swing comes out of the guard (L + J)', need: 2, after: 'block' },
      { id: 'string', text: '{Cyan} mashes J J J now: swing out of the guard before their second hit, quick', after: 'rev' },
    ],
    update(run) {
      if (run.done('rev') && !run.flags.mashing) {
        run.flags.mashing = true;
        run.bots.get(CYAN)!.spec.string = 3;
        run.toast('{Cyan} mashes strings now');
      }
    },
    on(run, s) {
      if (s.k === 'block' && s.a === CYAN) { run.bump('block'); run.flags.blockAt = run.frames; }
      if (s.k === 'hit' && s.v === CYAN && s.reversal) run.bump(run.flags.mashing ? 'string' : 'rev');
      const afterBlock = run.frames - Number(run.flags.blockAt ?? -999) <= PUNISH_FRAMES;
      if (s.k === 'start' && !s.fromGuard && afterBlock && run.done('block')) run.fail('You let go of L first. Keep it held and press J');
      if (s.k === 'gotHit') run.fail(afterBlock ? 'Too slow: press J the moment the block spark fades' : 'Hold L before the blade lands');
    },
    demo: [{ wait: 0, btn: SH, hold: 400 }, { wait: 'guard', btn: SH | L, hold: 4 }],
  },
  {
    id: 'overguard', chapter: ADVANCED, title: 'Beat a turtle', keys: ['W', 'J', 'K', 'L', 'Shift'],
    why: 'A held block stops ground swings, and the blocker swings back first. Go over it: an air light hits over a block, and the Leaping slash breaks it. The leap can’t be feinted, so once it’s in the air it’s coming. When someone leaps at you, don’t hold L: parry it or dash away.',
    hint: 'Jump from just outside sword reach, swing as you come down',
    ring: true,
    me: 680, bots: [{ id: CYAN, x: 800, mode: 'guard', reverse: true }],
    goals: [
      { id: 'see', text: 'Swing at {Cyan}’s guard on the ground (J): they block and hit straight back' },
      { id: 'air', text: 'Go over it: hit the guard with an air light (W, then J)', need: 2, after: 'see' },
      { id: 'crack', text: 'Break the guard with a Leaping slash (W, then K), then hit {Cyan} while it’s down', after: 'air' },
      { id: 'dodge', text: '{Cyan} leaps at you: don’t hold L. Parry it (tap L) or dash away (Shift)', need: 2, after: 'crack' },
    ],
    update(run) {
      if (run.done('crack') && !run.flags.leaping) {
        run.flags.leaping = true;
        Object.assign(run.bots.get(CYAN)!, { cool: 70 });
        run.bots.get(CYAN)!.spec.mode = 'leap';
        run.toast('Your turn to defend: {Cyan} leaps in');
      }
      if (!run.flags.leaping) return;
      // a leap you came through clean (parried, dodged or out-ran) counts once it's over
      const cy = run.player(CYAN);
      const leap = cy.mode === 'attack' && !!cy.move && isAirMove(cy.move) && cy.move.includes('Heavy');
      if (leap && !run.flags.inLeap) Object.assign(run.flags, { inLeap: true, leapHurt: false });
      if (!leap && run.flags.inLeap) {
        run.flags.inLeap = false;
        if (!run.flags.leapHurt) { run.bump('dodge'); run.toast('Clean!'); }
      }
    },
    on(run, s) {
      if (s.k === 'blocked' && s.v === CYAN) run.bump('see');
      if (s.k === 'gotHit' && !run.flags.leaping && run.done('see')) run.fail('The blocker moves first: go over the guard instead (W, then J)');
      if (s.k === 'hit' && s.v === CYAN && s.btn === 'L' && isAirMove(s.move)) run.bump('air');
      if (s.k === 'guardbreak' && s.v === CYAN && run.done('air')) { run.flags.brokeSwing = run.swing; run.toast('Guard broken: hit them now!', true); }
      if (s.k === 'hit' && s.v === CYAN && s.broken && run.flags.brokeSwing && s.swing > Number(run.flags.brokeSwing)) run.bump('crack');
      if (run.flags.inLeap && (s.k === 'gotHit' || s.k === 'guardbroken')) {
        run.flags.leapHurt = true;
        run.fail(s.k === 'guardbroken' ? 'A held block can’t stop the leap: tap L to parry it, or dash' : 'Tap L as the ring turns white, or dash away');
      }
    },
    demo: [{ wait: 0, btn: B.UP | B.RIGHT, hold: 6 }, { wait: 14, btn: L | B.RIGHT, hold: 3 }], // swings on the way down, where the blade reaches
  },
];

const BOT_NAMES: Record<number, { name: string; trim: string }> = { [CYAN]: { name: 'Cyan', trim: 'cyan' }, [AMBER]: { name: 'Amber', trim: 'orange' } };

/** Which tree string a move ends: LLL (any finisher), LLH, or another depth-3 move, or '' if it doesn't end one. */
export function enderOf(move: string): string {
  const name = move;
  const node = duelistNode(name);
  if (!node?.ends) return '';
  if (name.startsWith('finisher')) return 'LLL';
  if (name === 'downHeavy') return 'LLH';
  return 'other';
}
/** Is `next` a combo route out of `prev` in the Duelist tree? */
function routesTo(prev: string, next: string) {
  const r = duelistNode(prev)?.routes;
  if (!r) return false;
  const n = next;
  return [r.light, r.heavy].some((x) => x === n || (x === 'finisher' && n.startsWith('finisher')));
}

/** air: frames since a leaping bot left the ground (0 = grounded). */
/** links: swings so far in a string bot's current string; move: the swing it was in last frame; mash: frame counter. */
interface BotState {
  spec: BotSpec; home: number; cool: number; idle: number; last: number; air: number; brain: BotBrain;
  links: number; move: string | null; mash: number;
}

export class TrainingRun {
  readonly drill: DrillDef;
  state: GameState;
  prog: Record<string, number> = {};
  /** Goals finished this frame (for the HUD's tick animation). */
  justDone: string[] = [];
  /** Coach lines raised this frame. */
  toasts: { msg: string; big: boolean }[] = [];
  cleared = false;
  /** Frames since the drill started, and since the last goal progress (for the "Press F" nudge). */
  frames = 0;
  idleFrames = 0;
  /** Misses since the last goal progress (see fail()). */
  fails = 0;
  flags: Record<string, number | boolean> = {};
  bots = new Map<number, BotState>();
  // what the drill knows about your swings
  stringLen = 0;
  swing = 0;
  swingVictims = new Set<number>();
  lastStartRunning = false;
  /** The current string began straight out of a held guard (a block reversal). */
  reversal = false;
  /** The current string began with a light swung on the run. */
  stringRunning = false;
  private lastHitMove = '';
  private lastBtn: 'L' | 'H' = 'L';
  private chained = false;
  private prevMask = 0;
  private dashEnd = -999;
  private prev: Pick<Player, 'mode' | 'grounded' | 'jumps' | 'dropTimer' | 'move' | 'moveFrame' | 'vx' | 'airDashes'>;
  // demo
  private demo: DemoStep[] = [];
  private demoWait = 0;
  private demoChain = '';
  private demoBlade = '';
  private demoHolds: { btn: number; left: number }[] = [];
  demoOn = false;

  constructor(public readonly index: number, opts: { tapJump?: boolean } = {}) {
    this.drill = DRILLS[index];
    const setups: PlayerSetup[] = [
      { id: ME, name: 'You', arch: 'duelist', tapJump: opts.tapJump !== false, loadout: { ...emptyLoadout(), cosmetics: { trim: 'pink' } } },
      ...this.drill.bots.map((b): PlayerSetup => ({ id: b.id, name: BOT_NAMES[b.id].name, arch: 'duelist', bot: true, tapJump: true, loadout: { ...emptyLoadout(), cosmetics: { trim: BOT_NAMES[b.id].trim } } })),
    ];
    this.state = createMatch(setups, TRAINING_CONFIG);
    if (this.drill.feint) this.me.variants.feint = FEINT_VARIANT;
    this.place(this.me, this.drill.me);
    for (const b of this.drill.bots) {
      this.place(this.player(b.id), b.x);
      this.bots.set(b.id, { spec: { ...b }, home: b.x, cool: 60, idle: 0, last: 0, air: 0, brain: { last: 0, cooldown: 0 }, links: 0, move: null, mash: 0 });
    }
    this.prev = this.snap(this.me);
  }

  get me() { return this.player(ME); }
  player(id: number) { return this.state.players.find((p) => p.id === id)!; }
  place(p: Player, x: number) {
    Object.assign(p, { x, y: MAIN.y, vx: 0, vy: 0, grounded: true, mode: 'idle', timer: 0, move: null });
    const others = this.state.players.filter((q) => q !== p);
    const avg = others.length ? others.reduce((a, q) => a + q.x, 0) / others.length : 800;
    p.facing = avg >= x ? 1 : -1;
  }
  goal(id: string) { return this.drill.goals.find((g) => g.id === id); }
  need(g: GoalDef) { return g.need ?? 1; }
  done(id: string) { const g = this.goal(id); return !!g && (this.prog[id] ?? 0) >= this.need(g); }
  unlocked(g: GoalDef) { return !g.after || this.done(g.after); }
  bump(id: string, n = 1) {
    const g = this.goal(id);
    if (!g || this.cleared || this.demoOn || !this.unlocked(g) || this.done(id)) return;
    this.prog[id] = Math.min(this.need(g), (this.prog[id] ?? 0) + n);
    this.idleFrames = 0;
    this.fails = 0;
    if (this.done(id)) this.justDone.push(id);
    else this.justDone.push(''); // progress without finishing: still a tick sound
    if (this.drill.goals.every((x) => this.done(x.id))) this.cleared = true;
  }
  toast(msg: string, big = false) { this.toasts.push({ msg, big }); }
  /** A miss: a coach line now, and after STUCK_FAILS misses without progress the client shows the hint. */
  fail(msg: string) {
    if (this.demoOn || this.cleared) return;
    this.fails++;
    this.toast(msg);
  }
  /** Missed STUCK_FAILS times since the last goal progress. */
  get stuck() { return this.fails >= STUCK_FAILS; }

  startDemo() {
    if (!this.drill.demo) return;
    this.demo = this.drill.demo.map((d) => ({ ...d }));
    this.demoWait = 0;
    this.demoChain = '';
    this.demoBlade = '';
    this.demoHolds = [];
    this.demoOn = true;
  }
  stopDemo() { this.demoOn = false; this.demo = []; this.demoHolds = []; }

  private demoMask(): number {
    const me = this.me;
    while (this.demo.length) {
      const d = this.demo[0];
      const node = me.mode === 'attack' && me.move ? duelistNode(me.move) : undefined;
      const tag = `${me.move}@${this.swing}`;
      const close = this.incoming().find((i) => i.left <= BLADE_WAIT);
      const blade = close ? `${close.p.id}@${this.state.frame - close.p.moveFrame}` : ''; // one tap per swing
      const ready = d.wait === 'chain' ? !!node?.win && me.moveFrame >= node.win[0] && this.demoChain !== tag
        : d.wait === 'blade' ? !!blade && blade !== this.demoBlade
        : d.wait === 'guard' ? me.mode === 'shield' && me.blockRev > 0
        : this.demoWait >= d.wait;
      if (!ready) break;
      this.demo.shift();
      if (d.wait === 'chain') this.demoChain = tag;
      if (d.wait === 'blade') this.demoBlade = blade;
      if (d.wait === 'guard') this.demoHolds = []; // the step says what to hold from here (L stays down for a reversal)
      this.demoWait = 0;
      this.demoHolds.push({ btn: d.btn, left: Math.max(2, d.hold ?? 2) });
    }
    this.demoWait++;
    let m = 0;
    for (const h of this.demoHolds) { m |= h.btn; h.left--; }
    this.demoHolds = this.demoHolds.filter((h) => h.left > 0);
    if (!this.demo.length && !this.demoHolds.length && (me.mode === 'idle' || me.mode === 'air')) this.demoOn = false;
    return m;
  }

  private botMask(b: BotState, p: Player): number {
    if (p.mode === 'dead' || p.mode === 'out') return 0;
    if (b.spec.mode === 'spar') return botInput(this.state, p, b.brain);
    const me = this.me;
    const toward = me.x > p.x ? B.RIGHT : B.LEFT;
    if (b.spec.mode === 'guard') {
      // a guard only goes up on a fresh press, so let go for a frame after a hit or a break
      // and only guard while you're close, because a held shield drains
      const close = Math.abs(me.x - p.x) < GUARD_RANGE;
      b.last = !close || (p.mode === 'idle' && b.last & SH) ? 0 : SH | (p.facing !== (me.x > p.x ? 1 : -1) ? toward : 0);
      // the reversal: still holding L, swing J straight out of the guard a beat after the block-stun ends
      if (b.spec.reverse && p.mode === 'shield' && p.blockRev > 0 && p.blockRev <= BLOCK_REVERSAL + 1 - REVERSE_DELAY && !(b.last & L)) b.last |= L;
      return b.last;
    }
    if (b.spec.mode === 'baitParry') return this.baitMask(b, p);
    b.cool--;
    if (b.spec.mode === 'leap') return this.leapMask(b, p, toward);
    let m = 0;
    if (p.mode === 'attack' && b.spec.string) {
      // a masher: keeps pressing through the combo windows until the string is spent
      if (p.move !== b.move) { b.move = p.move; b.links++; }
      b.last = b.links < b.spec.string && b.mash++ % MASH_EVERY === 0 ? (b.spec.btn === 'heavy' ? H : L) : 0;
      return b.last;
    }
    if (p.mode !== 'idle') { b.idle = 0; b.last = 0; b.links = 0; b.move = null; return 0; }
    b.idle++;
    const tap = (bit: number) => { if (!(b.last & bit)) m |= bit; };
    const dx = me.x - p.x;
    const meBusy = me.mode === 'hitstun' || me.mode === 'dead' || me.invuln > 0;
    if (b.spec.mode === 'stand' || meBusy || Math.abs(me.y - p.y) > 40) {
      if (meBusy) b.cool = Math.max(b.cool, b.spec.rest ?? BOT_REST); // breathing room after you get hit or parry
      // a dummy walks back to its spot once things calm down, so drills never end up pinned to an edge
      if (b.idle > 50 && Math.abs(p.x - b.home) > 14) m |= b.home > p.x ? B.RIGHT : B.LEFT;
    } else if (Math.abs(dx) > (b.spec.gap ?? 62) + 18) m |= toward;
    else if (b.cool <= 0) {
      if (p.facing !== (dx > 0 ? 1 : -1)) m |= toward; // turn first, swing next frame
      else { tap(b.spec.btn === 'heavy' ? H : L); b.cool = b.spec.every ?? 90; }
    }
    b.last = m;
    return m;
  }

  /** Parry the moment your heavy winds up, hold briefly, then let go and stand there. */
  private baitMask(b: BotState, p: Player): number {
    const me = this.me;
    const winding = me.mode === 'attack' && this.lastBtn === 'H' && me.moveFrame < me.mvStartup;
    if (b.air > 0) { b.air--; b.last = b.air > 0 ? SH : 0; return b.last; }
    if (p.mode !== 'idle') { b.last = 0; return 0; }
    if (winding && !(b.last & SH)) { b.air = BAIT_HOLD; b.last = SH; return SH; }
    b.last = 0;
    return 0;
  }

  /** Walk in, jump at you, and throw the Leaping slash near the top of the jump. */
  private leapMask(b: BotState, p: Player, toward: number): number {
    if (b.air > 0) {
      if (p.mode === 'jumpsquat') return 0;
      if (p.grounded && b.air > 1) { b.air = 0; return 0; }
      return ++b.air === LEAP_PRESS ? H : 0;
    }
    if (p.mode !== 'idle' || this.me.mode === 'hitstun' || this.me.invuln > 0) return 0;
    if (Math.abs(this.me.x - p.x) > LEAP_RANGE) return toward;
    if (b.cool > 0) return 0;
    b.cool = b.spec.every ?? 110;
    b.air = 1;
    return B.JUMP;
  }

  private snap(p: Player) {
    return { mode: p.mode, grounded: p.grounded, jumps: p.jumps, dropTimer: p.dropTimer, move: p.move, moveFrame: p.moveFrame, vx: p.vx, airDashes: p.airDashes };
  }

  /** One 60 Hz frame. Returns the sim's events (for effects). */
  tick(myMask: number): GameEvent[] {
    this.justDone = [];
    this.toasts = [];
    if (this.demoOn && myMask) this.stopDemo(); // any key takes over
    const mask = this.demoOn ? this.demoMask() : myMask; // controls stay live through the CLEAR banner
    const pressed = mask & ~this.prevMask;
    if (pressed & L) this.lastBtn = 'L';
    if (pressed & H) this.lastBtn = 'H';
    this.prevMask = mask;
    const inputs: Record<number, number> = { [ME]: mask };
    for (const [id, b] of this.bots) inputs[id] = this.botMask(b, this.player(id));
    step(this.state, inputs);
    this.frames++;
    this.idleFrames++;
    for (const p of this.state.players) p.lives = TRAINING_CONFIG.startingLives; // Training never eliminates anyone
    if (!this.drill.keepDamage) for (const p of this.state.players) p.damage = 0;
    if (!this.drill.keepDamage && !this.drill.openEdges) {
      // nobody gets knocked (or walks) off the stage in a drill: an invisible wall at each edge of the main floor
      for (const p of this.state.players) {
        const x = Math.max(MAIN.x1 + 24, Math.min(MAIN.x2 - 24, p.x));
        if (x !== p.x) { p.x = x; p.vx = 0; }
      }
    }

    const sig: Signal[] = [];
    const me = this.me, pv = this.prev;
    if (pv.mode === 'dash' && me.mode !== 'dash') this.dashEnd = this.frames;
    if (pv.grounded && !me.grounded && me.vy < 0) sig.push(this.frames - this.dashEnd <= 14 ? { k: 'dashJump' } : { k: 'jump' });
    else if (!me.grounded && me.jumps < pv.jumps) sig.push({ k: 'doubleJump' });
    if (me.dropTimer > 0 && pv.dropTimer === 0) sig.push({ k: 'drop' });
    if (me.mode === 'dash' && pv.mode !== 'dash') sig.push({ k: 'dash', air: !me.grounded || me.airDashes < pv.airDashes });
    if (me.mode === 'attack' && me.move && (me.move !== pv.move || me.moveFrame < pv.moveFrame || pv.mode !== 'attack')) {
      this.chained = pv.mode === 'attack' && !!pv.move && routesTo(pv.move, me.move);
      this.swing++;
      this.swingVictims = new Set();
      this.lastStartRunning = me.grounded && Math.abs(pv.vx) > 3.5 && !this.chained;
      const fromGuard = pv.mode === 'shield';
      if (!this.chained && this.drill.on) this.drill.on(this, { k: 'start', btn: this.lastBtn, running: this.lastStartRunning, chained: false, swing: this.swing, fromGuard });
      if (!this.chained) { this.stringLen = 0; this.stringRunning = this.lastStartRunning; this.reversal = fromGuard; }
    }
    for (const e of this.state.events) {
      if (e.k === 'hit' && e.a === ME) {
        const move = me.move ?? '';
        this.stringLen = this.lastHitMove && routesTo(this.lastHitMove, move) && this.stringLen > 0 ? this.stringLen + 1 : 1;
        this.lastHitMove = move;
        this.swingVictims.add(e.v);
        const v = this.player(e.v);
        sig.push({ k: 'hit', v: e.v, move, btn: this.chained ? (move.includes('Heavy') || move.startsWith('hh') || move.startsWith('lhh') || move === 'hlh' ? 'H' : 'L') : this.lastBtn, chained: this.chained, riposte: !!e.riposte, broken: !!v && v.guardBroken > 0, swing: this.swing, stringLen: this.stringLen, ender: enderOf(move), reversal: this.reversal });
        if (enderOf(move)) { this.lastHitMove = ''; }
      }
      if (e.k === 'hit' && e.v === ME) sig.push({ k: 'gotHit', a: e.a });
      if (e.k === 'block' && e.v === ME) sig.push({ k: 'block', a: e.a });
      if (e.k === 'block' && e.a === ME) sig.push({ k: 'blocked', v: e.v });
      if (e.k === 'parry' && e.v === ME) sig.push({ k: 'parry', a: e.a, perfect: e.perfect });
      if (e.k === 'guardbreak' && e.a === ME) sig.push({ k: 'guardbreak', v: e.v });
      if ((e.k === 'guardbreak' || e.k === 'shieldbreak') && e.v === ME) sig.push({ k: 'guardbroken' });
      if (e.k === 'mash' && e.v === ME) sig.push({ k: 'mash' });
      if (e.k === 'act' && e.id === ME && e.act === 'feint') sig.push({ k: 'feint' });
    }
    if (me.mode === 'idle' && pv.mode === 'attack') this.lastHitMove = this.stringLen >= 1 ? this.lastHitMove : '';
    for (const s of sig) this.drill.on?.(this, s);
    this.drill.update?.(this);
    this.prev = this.snap(me);
    return this.state.events;
  }

  /** Frames until each attacker's hitbox comes out, for the parry drill's timing ring. */
  incoming(): { p: Player; left: number }[] {
    const out: { p: Player; left: number }[] = [];
    for (const p of this.state.players) {
      if (p.id === ME || p.mode !== 'attack' || p.moveFrame >= p.mvStartup) continue;
      out.push({ p, left: p.mvStartup - p.moveFrame });
    }
    return out;
  }
}

/** The core drills, which earn the completion reward. */
export const CORE_DRILLS = DRILLS.filter((d) => !(d.chapter in OPTIONAL_CHAPTERS));
