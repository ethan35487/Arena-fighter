// All-round guard (Ethan, 8 Dec): block and parry work from every side. A block from behind fills the
// blocker's guard meter REAR_BLOCK_PIP_MULT times faster. Facing locks when guard starts and A/D turns it.
// Run: npx tsx test/allRoundGuard.test.ts
import assert from 'node:assert/strict';
import { createMatch, step, GameEvent, GameState, BLOCK_PIP_LIGHT, REAR_BLOCK_PIP_MULT } from '../src/shared/sim';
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
function run(s: GameState, frames: number, inputs: Record<number, number> = {}) {
  const ev: GameEvent[] = [];
  for (let i = 0; i < frames; i++) {
    step(s, inputs);
    ev.push(...s.events);
  }
  return ev;
}
function duel() {
  const s = createMatch([{ id: 1, name: 'A', arch: 'duelist' }, { id: 2, name: 'B', arch: 'duelist' }]);
  run(s, 5);
  const a = P(s, 1), b = P(s, 2);
  b.x = a.x + 45;
  b.y = a.y;
  a.facing = 1;
  return { s, a, b };
}
/** B starts guarding facing `bFacing` (holding `bHold` too), then A jabs into B. */
function jabInto(bFacing: 1 | -1, opts: { tap?: boolean; bHold?: number } = {}) {
  const { s, a, b } = duel();
  b.facing = bFacing;
  const hold = B.SHIELD | (opts.bHold ?? 0);
  step(s, { 1: 0, 2: hold }); // guard starts
  step(s, { 1: B.LIGHT, 2: opts.tap ? 0 : hold });
  const ev = run(s, a.mvStartup + 10, { 1: 0, 2: opts.tap ? 0 : hold });
  return { s, a, b, ev };
}
const kinds = (ev: GameEvent[]) => ev.filter((e) => e.k === 'hit' || e.k === 'block' || e.k === 'parry').map((e) => e.k);

test('a hit from the front is parried (timed press) and blocked (held)', () => {
  const { ev } = jabInto(-1);
  assert.ok(kinds(ev).includes('parry') || kinds(ev).includes('block'), kinds(ev).join());
  assert.ok(!kinds(ev).includes('hit'));
});

test('a hit from behind is blocked by a held guard', () => {
  const { b, ev } = jabInto(1);
  assert.ok(!kinds(ev).includes('hit'), kinds(ev).join());
  assert.ok(b.mode === 'shield' || b.mode === 'shieldstun', b.mode);
});

test('a tapped parry facing away still parries', () => {
  const { ev } = jabInto(1, { tap: true });
  assert.deepEqual(kinds(ev), ['parry']);
});

test('a block from behind costs REAR_BLOCK_PIP_MULT times the front cost', () => {
  const late = (bFacing: 1 | -1) => {
    // start the guard after the parry window would close, so the jab is a plain block
    const { s, a, b } = duel();
    b.facing = bFacing;
    step(s, { 1: 0, 2: B.SHIELD });
    run(s, 30, { 1: 0, 2: B.SHIELD });
    step(s, { 1: B.LIGHT, 2: B.SHIELD });
    const ev = run(s, a.mvStartup + 10, { 1: 0, 2: B.SHIELD });
    assert.deepEqual(kinds(ev), ['block']);
    return b.guardPips;
  };
  assert.equal(late(-1), BLOCK_PIP_LIGHT);
  assert.equal(late(1), BLOCK_PIP_LIGHT * REAR_BLOCK_PIP_MULT);
});

test('facing locks when guard starts: an attacker crossing behind does not turn you', () => {
  const { s, a, b } = duel();
  b.facing = -1;
  step(s, { 1: 0, 2: B.SHIELD });
  assert.equal(b.mode, 'shield');
  a.x = b.x + 45; // A walks round behind
  run(s, 10, { 1: 0, 2: B.SHIELD });
  assert.equal(b.facing, -1, 'idle auto-facing must not turn a guard');
});

test('A/D turns the guard to face the other side, and it stays in guard', () => {
  const { s, b } = duel();
  b.facing = 1;
  step(s, { 1: 0, 2: B.SHIELD });
  step(s, { 1: 0, 2: B.SHIELD | B.LEFT });
  assert.equal(b.facing, -1);
  assert.equal(b.mode, 'shield');
});

console.log(`all-round guard: ${passed} passed`);
