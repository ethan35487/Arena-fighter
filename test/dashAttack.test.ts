// Dash attack fixes (Ethan, 10 Dec: "slide light and overheads are a bit buggy").
// - A Duelist J/K in an air dash cuts the dash short into the air attack; it used to wait out the whole dash.
// - Ghost Step (the dash light) bleeds its dash speed through the windup, so it cuts a target in close range
//   instead of sliding past them before the hitbox comes out.
// Run: npx tsx test/dashAttack.test.ts
import assert from 'node:assert/strict';
import { createMatch, step } from '../src/shared/sim';
import type { GameEvent, GameState } from '../src/shared/sim';
import { B } from '../src/shared/input';
import { duelistNode } from '../src/shared/duelistTree';
import { LEAP_LAND_MIN } from '../src/shared/leapArc';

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
function duel(gap: number, arch: 'duelist' | 'brawler' = 'duelist') {
  const s = createMatch([{ id: 1, name: 'A', arch }, { id: 2, name: 'B', arch: 'duelist' }]);
  run(s, 5);
  const a = P(s, 1), b = P(s, 2);
  b.x = a.x + gap;
  a.facing = 1;
  b.facing = -1;
  run(s, 30);
  return { s, a, b };
}
/** A jumps, air dashes forward at the top, then presses `atk` on the dash's 3rd frame. */
function airDashThen(atk: number, arch: 'duelist' | 'brawler' = 'duelist') {
  const { s, a } = duel(600, arch);
  run(s, 3, { 1: B.UP });
  run(s, 8);
  run(s, 1, { 1: B.RIGHT | B.DASH });
  run(s, 2, { 1: B.RIGHT });
  run(s, 1, { 1: B.RIGHT | atk });
  return { s, a };
}

test('air dash + J comes out at once as the Air slash, with the dash exit speed', () => {
  const { a } = airDashThen(B.LIGHT);
  assert.equal(a.mode, 'attack');
  assert.equal(a.move, 'airLight');
  assert.ok(a.vx > 0 && a.vx < 6, `dash speed bled off (vx ${a.vx})`);
  assert.ok(a.dashCd > 0, 'dash cooldown started');
});

test('air dash + K comes out at once as the Leaping slash, airborne until its cut comes down', () => {
  const { s, a } = airDashThen(B.HEAVY);
  assert.equal(a.mode, 'attack');
  assert.equal(a.move, 'airHeavy');
  // no re-hop any more (leapArc.ts): the arc carries on from the dash, and the feet stay up past the hitbox start
  let air = 0;
  while (!a.grounded && air < 60) { run(s, 1, { 1: B.RIGHT }); air++; }
  assert.ok(air >= duelistNode('airHeavy')!.f[0] + LEAP_LAND_MIN - 1, `touched down after ${air}f`);
});

test('other archetypes still finish the air dash before attacking', () => {
  const { a } = airDashThen(B.LIGHT, 'brawler');
  assert.equal(a.mode, 'dash');
});

test('ground dash + J still runs the dash out, then the opener', () => {
  const { s, a } = duel(600);
  run(s, 1, { 1: B.RIGHT | B.DASH });
  run(s, 3, { 1: B.RIGHT });
  run(s, 1, { 1: B.RIGHT | B.LIGHT });
  assert.equal(a.mode, 'dash');
  for (let i = 0; i < 12 && a.mode === 'dash'; i++) run(s, 1, { 1: B.RIGHT });
  run(s, 1, { 1: B.RIGHT });
  assert.equal(a.move, 'jab');
});

/** A dashes at B from `gap` px with Ghost Step equipped and presses K on the dash's 4th frame. */
function ghostStepAt(gap: number) {
  const { s, a, b } = duel(gap);
  a.variants.dashAttack = 'ghostStep';
  const ev = run(s, 1, { 1: B.RIGHT | B.DASH });
  ev.push(...run(s, 3, { 1: B.RIGHT }));
  ev.push(...run(s, 1, { 1: B.RIGHT | B.HEAVY }));
  assert.equal(a.move, 'ghostStep');
  ev.push(...run(s, 30));
  return ev.some((e) => e.k === 'hit' && e.v === b.id);
}

test('Ghost Step cuts a target in close range instead of sliding past them first', () => {
  for (const gap of [80, 120]) assert.ok(ghostStepAt(gap), `hits from ${gap} px`);
});

test('Ghost Step still reaches a target at full dash range', () => {
  for (const gap of [160, 200]) assert.ok(ghostStepAt(gap), `hits from ${gap} px`);
});

console.log(`dashAttack: ${passed} passed`);
