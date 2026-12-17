// J/K pressed at the end of block-stun (inputHold.ts): a press in block-stun's last inputBufferFrames frames waits
// for the first frame the blocker can act, so a slightly early reversal is no longer eaten. An earlier press still
// runs out, and a mashed reversal never comes out sooner (or wins anything more) than a frame-perfect press.
// Run: npx tsx test/blockStunBuffer.test.ts
import assert from 'node:assert/strict';
import { createMatch, step } from '../src/shared/sim';
import type { GameState } from '../src/shared/sim';
import { B } from '../src/shared/input';
import { DEFAULT_CONFIG } from '../src/shared/config';
import { duelistNode } from '../src/shared/duelistTree';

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
const BUF = DEFAULT_CONFIG.inputBufferFrames;

type Press = { at: number; btn: number } | { mash: number; btn: number } | null;
interface Outcome { result: 'reversal' | 'hurt' | 'clash' | 'none'; swingAt: number }

/**
 * A plays `seq` (frame -> buttons) into B's held guard. B keeps L down and presses `press.btn` for 3 frames once its
 * block-stun timer reaches `press.at`, or taps it every `press.mash` frames through the whole block-stun.
 * `aExtra` adds A's buttons per frame. Returns what came of it and the frame B's swing started (-1: none).
 */
function exchange(seq: Record<number, number>, press: Press, aExtra: (s: GameState) => number = () => 0): Outcome {
  const s = createMatch([{ id: 1, name: 'A', arch: 'duelist' }, { id: 2, name: 'B', arch: 'duelist' }]);
  for (let i = 0; i < 5; i++) step(s, {});
  const a = P(s, 1), b = P(s, 2);
  b.x = a.x + 45;
  a.facing = 1;
  b.facing = -1;
  for (let i = 0; i < 25; i++) step(s, { 2: B.SHIELD }); // a hold, the parry window long gone
  let hold = 0, done = false, swingAt = -1;
  let result: Outcome['result'] = 'none';
  for (let f = 0; f < 110 && result === 'none'; f++) {
    let bb = b.mode === 'attack' ? 0 : B.SHIELD;
    if (press && 'mash' in press) { if (b.mode === 'shieldstun' && f % press.mash === 0) bb |= press.btn; }
    else if (press && !done && b.mode === 'shieldstun' && b.timer <= press.at) { hold = 3; done = true; }
    if (hold > 0 && press) { hold--; bb |= press.btn; }
    step(s, { 1: (seq[f] ?? 0) | aExtra(s), 2: bb });
    if (swingAt < 0 && b.mode === 'attack') swingAt = f;
    for (const e of s.events) {
      if (e.k === 'hit' && e.v === 1) result = 'reversal';
      if (e.k === 'hit' && e.v === 2) result = 'hurt';
      if (e.k === 'clash') result = 'clash';
      if (e.k === 'parry' && e.v === 1) result = 'hurt'; // A read it
    }
  }
  return { result, swingAt };
}
const STRINGS: [string, Record<number, number>][] = [
  ['J', { 0: B.LIGHT }], ['K', { 0: B.HEAVY }], ['J,J', { 0: B.LIGHT, 16: B.LIGHT }], ['K,J', { 0: B.HEAVY, 22: B.LIGHT }],
  ['K,K', { 0: B.HEAVY, 22: B.HEAVY }], ['J,K', { 0: B.LIGHT, 16: B.HEAVY }],
  ['mashed J', Object.fromEntries(Array.from({ length: 10 }, (_, i) => [i * 4, B.LIGHT]))],
];

test('a reversal pressed up to the buffer length before block-stun ends comes out (it used to be eaten from 4 frames early)', () => {
  for (const [name, seq] of STRINGS) for (const btn of [B.LIGHT, B.HEAVY]) for (let at = 1; at <= BUF; at++) {
    const o = exchange(seq, { at, btn });
    assert.notEqual(o.swingAt, -1, `${name}: ${btn === B.LIGHT ? 'J' : 'K'} pressed ${at}f before the end never swung`);
  }
});

test('the early press comes out on the same frame as a frame-perfect one, with the same result', () => {
  for (const [name, seq] of STRINGS) {
    const perfect = exchange(seq, { at: 1, btn: B.LIGHT });
    for (let at = 2; at <= BUF; at++) assert.deepEqual(exchange(seq, { at, btn: B.LIGHT }), perfect, `${name}, pressed ${at}f early`);
  }
});

test('a press well before the end of a long block-stun still runs out: the reversal stays a timed press', () => {
  const o = exchange({ 0: B.HEAVY }, { at: BUF + 6, btn: B.LIGHT });
  assert.equal(o.swingAt, -1);
});

test('mashing J through block-stun never beats a frame-perfect press: same frame, same result, every string', () => {
  for (const [name, seq] of STRINGS) {
    const perfect = exchange(seq, { at: 1, btn: B.LIGHT });
    for (const mash of [2, 3, 4, 5]) assert.deepEqual(exchange(seq, { mash, btn: B.LIGHT }), perfect, `${name}, mash every ${mash}f`);
  }
});

test('the attacker can still read a mashed reversal: a parry-cancel after the block parries it', () => {
  const node = duelistNode('jab')!;
  let tapped = false;
  const o = exchange({ 0: B.LIGHT }, { mash: 3, btn: B.LIGHT }, (s) => {
    const a = P(s, 1);
    if (tapped || a.mode !== 'attack' || !a.blockLag || a.moveFrame < node.win![1] + a.blockLag - 1) return 0;
    tapped = true;
    return B.SHIELD;
  });
  assert.equal(o.result, 'hurt', 'A parried the reversal');
});

/** B holds L into A's jab, pressing `early` (frame -> B's extra buttons, counted from the block) around it. */
function blockWith(extra: (f: number, blockF: number) => number) {
  const s = createMatch([{ id: 1, name: 'A', arch: 'duelist' }, { id: 2, name: 'B', arch: 'duelist' }]);
  for (let i = 0; i < 5; i++) step(s, {});
  const a = P(s, 1), b = P(s, 2);
  b.x = a.x + 45;
  a.facing = 1;
  b.facing = -1;
  for (let i = 0; i < 25; i++) step(s, { 2: B.SHIELD });
  let blockF = -1;
  const moves: string[] = [];
  for (let f = 0; f < 90; f++) {
    step(s, { 1: f === 0 ? B.LIGHT : 0, 2: (b.mode === 'attack' ? 0 : B.SHIELD) | extra(f, blockF) });
    if (blockF < 0 && s.events.some((e) => e.k === 'block')) blockF = f;
    if (b.mode === 'attack' && b.move && moves[moves.length - 1] !== b.move) moves.push(b.move);
  }
  return moves;
}

test('a J pressed just before the block (in the held guard) is not kept into the reversal', () => {
  // the jab's blade lands on f13 or so: press J on the frames just before it, while B is still in a plain guard
  const moves = blockWith((f, blockF) => (blockF < 0 && f >= 10 && f <= 11 ? B.LIGHT : 0));
  assert.deepEqual(moves, [], `B swung: ${moves}`);
});

test('a late press gets the first frame only: J and K both pressed late make one reversal, not an auto-linked string', () => {
  const s = createMatch([{ id: 1, name: 'A', arch: 'duelist' }, { id: 2, name: 'B', arch: 'duelist' }]);
  for (let i = 0; i < 5; i++) step(s, {});
  const a = P(s, 1), b = P(s, 2);
  b.x = a.x + 45;
  a.facing = 1;
  b.facing = -1;
  for (let i = 0; i < 25; i++) step(s, { 2: B.SHIELD });
  const moves: string[] = [];
  let j = false, k = false;
  for (let f = 0; f < 120; f++) {
    let bb = b.mode === 'attack' ? 0 : B.SHIELD;
    if (b.mode === 'shieldstun' && b.timer === BUF && !j) { bb |= B.LIGHT; j = true; }
    else if (b.mode === 'shieldstun' && b.timer === 2 && !k) { bb |= B.HEAVY; k = true; }
    step(s, { 1: f === 0 ? B.LIGHT : 0, 2: bb });
    if (b.mode === 'attack' && b.move && moves[moves.length - 1] !== b.move) moves.push(b.move);
  }
  assert.ok(j && k, 'both pressed in block-stun');
  assert.equal(moves.length, 1, `B's swings: ${moves}`);
});

console.log(`blockStunBuffer: ${passed} passed`);
