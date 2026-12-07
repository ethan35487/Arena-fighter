// Guard meter (Ethan, 2026-12-07, like Dueling Grounds): every parry you suffer fills a pip; a full meter
// breaks your guard and you can't guard or parry for a short time.
// Run: npx tsx test/guardMeter.test.ts
import assert from 'node:assert/strict';
import { createMatch, step, GameEvent, GameState, GUARD_PIPS, GUARD_BROKEN_FRAMES } from '../src/shared/sim';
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
  return { s, a: P(s, 1), b: P(s, 2) };
}
/** A jabs, B parries it (pressing L 2 frames before the jab goes live), then both reset to neutral. */
function parryOnce(s: GameState) {
  const a = P(s, 1), b = P(s, 2);
  b.x = a.x + 45;
  a.facing = 1;
  b.facing = -1;
  step(s, { 1: B.LIGHT, 2: 0 });
  while (a.moveFrame < a.mvStartup - 2) step(s, { 1: 0, 2: 0 });
  const ev = run(s, 4, { 1: 0, 2: B.SHIELD });
  ev.push(...run(s, 70, { 1: 0, 2: 0 })); // let the stagger, riposte window and anti-mash run out
  return ev;
}

test('each parry you suffer fills one pip', () => {
  const { s, a } = duel();
  const ev = parryOnce(s);
  assert.ok(ev.some((e) => e.k === 'parry'), 'parried');
  assert.equal(a.guardPips, 1);
  parryOnce(s);
  assert.equal(a.guardPips, 2);
  assert.equal(a.guardBroken, 0);
});

test(`the ${GUARD_PIPS}rd parry breaks your guard: event, meter empties, broken for ${GUARD_BROKEN_FRAMES}f`, () => {
  const { s, a, b } = duel();
  parryOnce(s);
  parryOnce(s);
  const ev = parryOnce(s);
  const br = ev.find((e) => e.k === 'guardbreak') as Extract<GameEvent, { k: 'guardbreak' }> | undefined;
  assert.ok(br, 'guardbreak event');
  assert.equal(br!.v, a.id);
  assert.equal(br!.a, b.id);
  assert.equal(a.guardPips, 0);
  assert.ok(a.guardBroken > 0 && a.guardBroken <= GUARD_BROKEN_FRAMES, `broken ${a.guardBroken}`);
});

test('with a broken guard, L does nothing: no guard, no parry, and the hit lands', () => {
  const { s, a, b } = duel();
  parryOnce(s);
  parryOnce(s);
  parryOnce(s);
  assert.ok(a.guardBroken > 0);
  // now B attacks and A tries to parry / guard
  step(s, { 1: B.SHIELD, 2: B.LIGHT });
  assert.notEqual(a.mode, 'shield');
  assert.notEqual(a.mode, 'parry');
  const ev = run(s, 20, { 1: B.SHIELD, 2: 0 });
  assert.ok(ev.some((e) => e.k === 'hit' && e.v === a.id), 'the jab hits');
  assert.ok(!ev.some((e) => (e.k === 'parry' || e.k === 'block') && e.v === a.id), 'no parry or block');
  void b;
});

test('the guard comes back when the break runs out', () => {
  const { s, a } = duel();
  parryOnce(s);
  parryOnce(s);
  parryOnce(s);
  run(s, GUARD_BROKEN_FRAMES, { 1: 0, 2: 0 });
  assert.equal(a.guardBroken, 0);
  run(s, 30, { 1: 0, 2: 0 }); // hit-stun from anything earlier wears off
  step(s, { 1: B.SHIELD, 2: 0 });
  assert.equal(a.mode, 'shield');
});

test('pips drain over time if you stop getting parried', () => {
  const { s, a } = duel();
  parryOnce(s);
  parryOnce(s);
  assert.equal(a.guardPips, 2);
  run(s, 180, { 1: 0, 2: 0 });
  assert.equal(a.guardPips, 1);
  run(s, 180, { 1: 0, 2: 0 });
  assert.equal(a.guardPips, 0);
});

test('a block does not fill the meter, only a parry does', () => {
  const { s, a, b } = duel();
  b.x = a.x + 45;
  a.facing = 1;
  b.facing = -1;
  run(s, 30, { 1: 0, 2: B.SHIELD }); // held well past the parry window: a plain block
  step(s, { 1: B.LIGHT, 2: B.SHIELD });
  const ev = run(s, 20, { 1: 0, 2: B.SHIELD });
  assert.ok(ev.some((e) => e.k === 'block'), 'blocked');
  assert.equal(a.guardPips, 0);
});

test('a full guard held with nothing hitting it lasts 4.5 s, then breaks', () => {
  const { s, b } = duel();
  b.x = P(s, 1).x + 300;
  let f = 0;
  while (b.mode !== 'shieldbreak' && f < 400) { step(s, { 1: 0, 2: B.SHIELD }); f++; }
  assert.ok(f >= 268 && f <= 274, `broke after ${f} frames`);
});

console.log(`guard meter: ${passed} passed`);
