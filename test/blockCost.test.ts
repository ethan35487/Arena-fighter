// Block cost (Ethan approved 8 Dec, halved 10 Dec): blocks fill the blocker's own guard meter (light 1/8, heavy 1/4),
// a meter broken by blocking staggers them, and a blocked swing recovers at least BLOCK_LAG frames later.
// Run: npx tsx test/blockCost.test.ts
import assert from 'node:assert/strict';
import { createMatch, step, GameEvent, GameState, BLOCK_PIP_LIGHT, BLOCK_PIP_HEAVY } from '../src/shared/sim';
import { BLOCK_LAG } from '../src/shared/blockEdge';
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
/** B holds guard facing A; A swings `btn` once. Returns after A's swing ends. */
function swingIntoGuard(btn: number, pips = 0) {
  const s = createMatch([{ id: 1, name: 'A', arch: 'duelist' }, { id: 2, name: 'B', arch: 'duelist' }]);
  run(s, 5);
  const a = P(s, 1), b = P(s, 2);
  b.x = a.x + 45;
  b.y = a.y;
  a.facing = 1;
  b.facing = -1;
  b.guardPips = pips;
  run(s, 20, { 1: 0, 2: B.SHIELD }); // guard is up, parry window long gone
  step(s, { 1: btn, 2: B.SHIELD });
  let total = 0;
  const ev: GameEvent[] = [];
  for (let i = 0; i < 120 && a.mode === 'attack'; i++) {
    total = a.mvTotal;
    step(s, { 1: 0, 2: B.SHIELD });
    ev.push(...s.events);
  }
  return { s, a, b, ev, total };
}

test('a blocked light fills an eighth of a pip of the blocker, a heavy a quarter', () => {
  assert.equal(BLOCK_PIP_LIGHT, 0.125);
  assert.equal(BLOCK_PIP_HEAVY, 0.25);
  const l = swingIntoGuard(B.LIGHT);
  assert.ok(l.ev.some((e) => e.k === 'block'), 'light was blocked');
  assert.equal(l.b.guardPips, BLOCK_PIP_LIGHT);
  const h = swingIntoGuard(B.HEAVY);
  assert.ok(h.ev.some((e) => e.k === 'block'), 'heavy was blocked');
  assert.equal(h.b.guardPips, BLOCK_PIP_HEAVY);
});

test('a blocked swing runs at least BLOCK_LAG frames longer', () => {
  const s = createMatch([{ id: 1, name: 'A', arch: 'duelist' }, { id: 2, name: 'B', arch: 'duelist' }]);
  run(s, 5);
  const a = P(s, 1);
  step(s, { 1: B.LIGHT });
  const whiff = a.mvTotal;
  const blocked = swingIntoGuard(B.LIGHT);
  assert.ok(blocked.total >= whiff + BLOCK_LAG, `${blocked.total} vs whiff ${whiff}`);
});

test('blocking into a full meter breaks guard into a stagger', () => {
  const { b, ev } = swingIntoGuard(B.HEAVY, 3 - BLOCK_PIP_HEAVY);
  assert.ok(ev.some((e) => e.k === 'guardbreak'), 'guard broke');
  assert.ok(b.guardBroken > 0);
  assert.equal(b.guardPips, 0);
});

test('partial pips drain one whole pip at a time without going negative', () => {
  const { s, b } = swingIntoGuard(B.LIGHT);
  run(s, 200, { 1: 0, 2: 0 });
  assert.equal(b.guardPips, 0);
});

console.log(`blockCost: ${passed} passed`);
