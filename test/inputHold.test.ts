// Input hold (src/shared/inputHold.ts): J and K pressed while you're locked in your own move (a swing before its combo
// window, a dash, a parry, a landing) wait until you can use them, for up to inputHoldFrames. Before, the 5-frame
// buffer ran out first and the press was silently eaten. Everything else keeps the plain buffer.
// Run: npx tsx test/inputHold.test.ts
import assert from 'node:assert/strict';
import { createMatch, step } from '../src/shared/sim';
import type { GameState, Player } from '../src/shared/sim';
import { DEFAULT_CONFIG } from '../src/shared/config';
import { duelistNode } from '../src/shared/duelistTree';
import { PressLatency } from '../src/client/pressLatency';
import { B } from '../src/shared/input';

let passed = 0;
function test(name: string, fn: () => void) {
  try {
    fn();
    passed++;
    console.log('  ok  ' + name);
  } catch (e) {
    console.error('FAIL  ' + name);
    throw e;
  }
}
const P = (s: GameState, id: number) => s.players.find((p) => p.id === id)!;
/** A Duelist with the other fighter far away, free to act. */
function solo() {
  const s = createMatch([{ id: 1, name: 'A', arch: 'duelist', tapJump: true }, { id: 2, name: 'B', arch: 'duelist' }]);
  for (let i = 0; i < 90; i++) step(s, {});
  const a = P(s, 1);
  P(s, 2).x = a.x + 700;
  a.facing = 1;
  for (let i = 0; i < 10; i++) step(s, {});
  return { s, a };
}
/** Steps until `done` or `max` frames; returns frames taken, or -1. */
function until(s: GameState, done: (p: Player) => boolean, max = 90, btn = 0) {
  for (let f = 1; f <= max; f++) {
    step(s, { 1: btn });
    if (done(P(s, 1))) return f;
  }
  return -1;
}
/** Press `first`, then a one-frame tap of `second` on frame k of the first action. */
function pressThen(first: number, k: number, second: number) {
  const { s, a } = solo();
  step(s, { 1: first });
  for (let f = 1; f < k; f++) step(s, { 1: 0 });
  step(s, { 1: second });
  return { s, a };
}

test('a second J early in the opener is kept and comes out as the combo link (was eaten before frame 12)', () => {
  const jab = duelistNode('jab')!;
  const { s, a } = pressThen(B.LIGHT, 3, B.LIGHT);
  assert.equal(a.move, 'jab');
  const f = until(s, (p) => p.move === 'sideLight');
  assert.ok(f > 0, 'the link came out');
  assert.equal(a.moveFrame, 1);
  assert.ok(f <= jab.win![1], `at the cancel point (${f})`);
});

test('a K early in a heavy is kept for the heavy route (was eaten for the first 17 frames)', () => {
  const { s, a } = pressThen(B.HEAVY | B.RIGHT, 2, B.HEAVY);
  assert.equal(a.move, 'sideHeavy');
  assert.ok(until(s, (p) => p.move === 'hh') > 0);
});

test('a J early in a dash comes out as soon as the dash ends', () => {
  const { s, a } = pressThen(B.DASH, 2, B.LIGHT);
  assert.equal(a.mode, 'dash');
  const f = until(s, (p) => p.mode === 'attack');
  assert.ok(f > 0 && f <= 11, `jab on the first free frame (${f})`);
});

test('a J during a whiffed parry tap comes out after its recovery', () => {
  const { s, a } = pressThen(B.SHIELD, 2, B.LIGHT);
  assert.equal(a.mode, 'parry');
  assert.ok(until(s, (p) => p.mode === 'attack') > 0);
});

test('the hold is capped: a press older than inputHoldFrames + the buffer is dropped', () => {
  const { s, a } = solo();
  const long = DEFAULT_CONFIG.inputHoldFrames + DEFAULT_CONFIG.inputBufferFrames + 4;
  a.mode = 'landing';
  a.timer = long;
  step(s, { 1: B.LIGHT });
  assert.equal(until(s, (p) => p.mode === 'attack', long + 10), -1);
});

test('inside the cap a press waits out the whole lockout', () => {
  const { s, a } = solo();
  a.mode = 'landing';
  a.timer = DEFAULT_CONFIG.inputHoldFrames;
  step(s, { 1: B.LIGHT });
  assert.ok(until(s, (p) => p.mode === 'attack', 40) > 0);
});

test('another button pressed meanwhile never stretches an old J past the cap', () => {
  const { s, a } = solo();
  const long = DEFAULT_CONFIG.inputHoldFrames + DEFAULT_CONFIG.inputBufferFrames + 20;
  a.mode = 'landing';
  a.timer = long;
  step(s, { 1: B.LIGHT });
  for (let f = 1; f < long; f++) step(s, { 1: f % 10 === 0 ? B.DASH : 0 });
  assert.equal(until(s, (p) => p.mode === 'attack', 20), -1);
});

test('W+J up-attack leaves no phantom jump behind (W is never held)', () => {
  const { s, a } = solo();
  step(s, { 1: B.UP | B.LIGHT });
  for (let f = 0; f < 3 && a.mode !== 'attack'; f++) step(s, { 1: 0 });
  assert.equal(a.mode, 'attack');
  assert.equal(until(s, (p) => p.mode === 'jumpsquat' || !p.grounded, 60), -1);
});

test('L, Shift and Space pressed mid-swing are not held (no late guard, dash or jump)', () => {
  for (const btn of [B.SHIELD, B.DASH, B.JUMP]) {
    const { s, a } = pressThen(B.HEAVY | B.RIGHT, 22, btn); // in the active frames: nothing can come out yet
    assert.equal(a.move, 'sideHeavy');
    assert.equal(until(s, (p) => p.mode === 'shield' || p.mode === 'dash' || p.mode === 'jumpsquat', 60, 0), -1, `btn ${btn}`);
  }
});

test('no hold in a string ender (no routes), so nothing becomes an automatic hit-confirm', () => {
  const { s, a } = solo();
  a.mode = 'attack';
  a.move = 'finisher';
  a.moveFrame = 1;
  a.mvStartup = 12;
  a.mvActive = 5;
  a.mvTotal = 60;
  step(s, { 1: B.HEAVY });
  assert.ok(until(s, (p) => p.mode === 'idle', 70) > 0, 'the ender ran out');
  assert.equal(until(s, (p) => p.mode === 'attack', 10), -1);
});

test('specials keep the plain short buffer (no late special cancel or feint from a stray I)', () => {
  const { s, a } = solo();
  a.mode = 'landing';
  a.timer = DEFAULT_CONFIG.inputBufferFrames + 3;
  step(s, { 1: B.SPECIAL });
  assert.equal(until(s, (p) => p.mode === 'attack', 30), -1);
});

test('presses while being hit are not held: hit-stun keeps the plain 5-frame buffer', () => {
  const { s, a } = solo();
  a.mode = 'hitstun';
  a.timer = DEFAULT_CONFIG.inputBufferFrames + 6;
  step(s, { 1: B.LIGHT });
  assert.equal(until(s, (p) => p.mode === 'attack', 30), -1);
});

test('press-to-motion meter: measures from the press to the first frame the fighter reacts', () => {
  const m = new PressLatency();
  const idle = { mode: 'idle', move: null, facing: 1, vx: 0 } as unknown as Player;
  m.frame(idle, 0);
  m.press('LIGHT', 5);
  m.frame({ ...idle, mode: 'air' } as Player, 16); // landing or falling isn't a reaction to J
  m.frame({ ...idle, mode: 'attack', move: 'jab' } as Player, 33);
  assert.equal(m.median(), 28);
  // a press made mid-swing is queued on purpose: not a sample
  m.press('LIGHT', 40);
  m.frame(idle, 600);
  assert.equal(m.median(), 28);
  // getting hit cancels the measurement
  m.press('HEAVY', 610);
  m.frame({ ...idle, mode: 'hitstun' } as Player, 620);
  m.frame(idle, 640);
  m.frame({ ...idle, mode: 'attack', move: 'jab' } as Player, 650);
  assert.equal(m.median(), 28);
  // D: starting to move right counts; a slide stopping doesn't
  m.frame({ ...idle, vx: 0.3 } as Player, 700);
  m.press('RIGHT', 702);
  m.frame({ ...idle, vx: 0.1 } as Player, 716);
  m.frame({ ...idle, vx: 1 } as Player, 733);
  assert.deepEqual([m.median()], [31]);
});

console.log(`inputHold: ${passed} passed`);
