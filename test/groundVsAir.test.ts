// Ground vs air (10 Dec): hopping into J must not beat a grounded swing. The Duelist's air slash only reaches as far
// as its blade (so from a short hop it hits on the way down), a whiffed one lands heavy, and the ground lights reach
// as far as their blades do.
// Run: npx tsx test/groundVsAir.test.ts
import assert from 'node:assert/strict';
import { createMatch, step, hitboxRect, GameEvent, GameState, AIR_WHIFF_LAND } from '../src/shared/sim';
import { moveByName } from '../src/shared/moves';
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
/** Steps `frames` frames. A player left out of `inputs` keeps their last buttons, so releases are spelled out. */
function run(s: GameState, frames: number, inputs: Record<number, number> = { 1: 0, 2: 0 }) {
  const ev: GameEvent[] = [];
  for (let i = 0; i < frames; i++) {
    step(s, inputs);
    ev.push(...s.events);
  }
  return ev;
}
const hitsOn = (ev: GameEvent[], v: number) => ev.filter((e) => e.k === 'hit' && e.v === v).length;

/** Two Duelists on the floor, B standing `gap` px in front of A. */
function duel(gap: number) {
  const s = createMatch([{ id: 1, name: 'A', arch: 'duelist' }, { id: 2, name: 'B', arch: 'duelist' }]);
  run(s, 5);
  const a = P(s, 1), b = P(s, 2);
  b.x = a.x + gap;
  a.facing = 1;
  b.facing = -1;
  return { s, a, b };
}

/**
 * A hops in place, waits `delay` airborne frames, then presses J. 'tap': jump let go before take-off (short hop,
 * ~75 px). 'cut': jump held through take-off and let go on the first airborne frame (the lowest hop, ~50 px).
 */
function hopSlash(gap: number, delay: number, hop: 'tap' | 'cut' = 'tap') {
  const { s, a, b } = duel(gap);
  const ev = run(s, hop === 'tap' ? 2 : 3, { 1: B.JUMP, 2: 0 });
  for (let i = 0; i < 20 && a.grounded; i++) ev.push(...run(s, 1, { 1: hop === 'tap' ? 0 : B.JUMP, 2: 0 }));
  assert.ok(!a.grounded, 'A is airborne');
  ev.push(...run(s, delay));
  ev.push(...run(s, 1, { 1: B.LIGHT, 2: 0 }));
  assert.equal(a.move, 'airLight');
  for (let i = 0; i < 80 && !a.grounded; i++) ev.push(...run(s, 1));
  return { s, a, b, ev, landing: a.mode === 'landing' ? a.timer : 0 };
}

test('a short hop straight into J sails over a grounded foe: the blade is still above their head', () => {
  const { ev } = hopSlash(50, 0);
  assert.equal(hitsOn(ev, 2), 0);
});

test('swung on the way down, the air slash still lands, and a hit lands light', () => {
  const { ev, landing } = hopSlash(50, 12);
  assert.equal(hitsOn(ev, 2), 1);
  assert.ok(landing <= moveByName('airLight').landLag!, `landing ${landing}`);
});

test('the lowest hop into J can still hit at once, and a hit costs no landing', () => {
  const { ev, landing } = hopSlash(50, 0, 'cut');
  assert.equal(hitsOn(ev, 2), 1);
  assert.equal(landing, 0);
});

test(`a whiffed air slash still out at touchdown lands heavy (${AIR_WHIFF_LAND}f)`, () => {
  const { ev, a, landing } = hopSlash(400, 12);
  assert.equal(hitsOn(ev, 2), 0);
  assert.equal(landing, AIR_WHIFF_LAND);
  assert.equal(a.airWhiff, false, 'spent on touchdown');
});

test('a whiffed air slash that finished on the way down still lands heavy', () => {
  const { ev, landing } = hopSlash(400, 0, 'cut');
  assert.equal(hitsOn(ev, 2), 0);
  assert.equal(landing, AIR_WHIFF_LAND);
});

test('a later hit before touchdown wipes the whiff: whiff at the top of a jump, hit on the way down, land light', () => {
  const { s, a } = duel(50);
  const ground = a.y;
  run(s, 4, { 1: B.JUMP, 2: 0 }); // full jump
  run(s, 1, { 1: B.JUMP | B.LIGHT, 2: 0 }); // first slash, far above B
  for (let i = 0; i < 60 && a.mode === 'attack'; i++) run(s, 1, { 1: B.JUMP, 2: 0 });
  assert.equal(a.airWhiff, true, 'first slash whiffed');
  for (let i = 0; i < 60 && !(a.vy > 0 && ground - a.y < 135); i++) run(s, 1);
  const ev = run(s, 1, { 1: B.LIGHT, 2: 0 });
  for (let i = 0; i < 60 && !a.grounded; i++) ev.push(...run(s, 1));
  assert.equal(hitsOn(ev, 2), 1, 'second slash hits');
  assert.ok(a.mode !== 'landing' || a.timer <= moveByName('airLight').landLag!, `landing ${a.mode} ${a.timer}`);
});

test('specials keep their own landing: a whiffed up special is not a heavy landing', () => {
  const { s, a } = duel(400);
  run(s, 1, { 1: B.SPECIAL | B.UP, 2: 0 });
  assert.equal(a.move, 'upSpecial');
  for (let i = 0; i < 120 && !(a.grounded && a.mode !== 'attack'); i++) run(s, 1);
  assert.ok(a.grounded);
  assert.notEqual(a.mode === 'landing' ? a.timer : 0, AIR_WHIFF_LAND);
  assert.equal(a.airWhiff, false);
});

test('the Draw cut (J) reaches as far as its blade: a foe 85 px away is hit', () => {
  const { s } = duel(85);
  const ev = run(s, 1, { 1: B.LIGHT });
  ev.push(...run(s, 30));
  assert.equal(hitsOn(ev, 2), 1);
});

test('the Kesa (J, J) box covers its blade: shoulder height down to the floor, out to the blade tip', () => {
  const { a } = duel(400);
  const r = hitboxRect(a, moveByName('sideLight'));
  assert.ok(r.y1 <= a.y - 78 && r.y2 >= a.y - 2, `height ${r.y1 - a.y}..${r.y2 - a.y}`);
  assert.ok(r.x2 >= a.x + 75, `reach ${r.x2 - a.x}`);
});

console.log(`ground vs air: ${passed} passed`);
