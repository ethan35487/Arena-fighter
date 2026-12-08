// Overheads (Ethan, 8 Dec): Duelist air attacks come down over a held guard. The air light (Air slash) is a
// normal hit through guard; the air heavy (Leaping slash) hops up and over and BREAKS the guard on contact,
// links into a ground combo when it connects, and lands into a long recovery when it whiffs. Parry beats both.
// Run: npx tsx test/overhead.test.ts
import assert from 'node:assert/strict';
import { createMatch, step, GameEvent, GameState, GUARD_BROKEN_FRAMES, LEAP_HIT_LAND, LEAP_WHIFF_LAND, LEAP_HOP_V } from '../src/shared/sim';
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
/** A jumps toward B (who holds `bBtn`), then presses `atk` near the top of the jump. */
function jumpIn(gap: number, atk: number, bBtn: number) {
  const s = createMatch([{ id: 1, name: 'A', arch: 'duelist' }, { id: 2, name: 'B', arch: 'duelist' }]);
  run(s, 5);
  const a = P(s, 1), b = P(s, 2);
  b.x = a.x + gap;
  a.facing = 1;
  b.facing = -1;
  // A held guard is raised well before the jump, so the swing meets a hold, not a fresh parry press
  // (the Duelist parry window plus grace now runs 20 frames after the press).
  if (bBtn) run(s, 30, { 2: bBtn });
  const ev = run(s, 4, { 1: B.JUMP, 2: bBtn });
  ev.push(...run(s, 6, { 1: 0, 2: bBtn }));
  ev.push(...run(s, 1, { 1: atk, 2: bBtn }));
  return { s, a, b, ev };
}
/** Steps until A is back on the floor (or `max` frames), B keeps `bBtn`. */
function untilLanded(s: GameState, bBtn: number, max = 120) {
  const a = P(s, 1);
  const ev: GameEvent[] = [];
  for (let i = 0; i < max && !(a.grounded && a.mode !== 'attack'); i++) ev.push(...run(s, 1, { 1: 0, 2: bBtn }));
  return ev;
}

test('air heavy is the Leaping slash: a fresh hop up on the press', () => {
  const { a } = jumpIn(400, B.HEAVY, 0);
  assert.equal(a.mode, 'attack');
  assert.equal(a.move, 'airHeavy');
  assert.ok(a.vy <= LEAP_HOP_V + 1, `hops up (vy ${a.vy})`);
});

test('Leaping slash into a held guard breaks it: guardbreak event, stagger, no guard for the break', () => {
  const { s, a, b, ev } = jumpIn(110, B.HEAVY, B.SHIELD);
  ev.push(...untilLanded(s, B.SHIELD));
  assert.ok(ev.some((e) => e.k === 'guardbreak' && e.v === b.id), 'guardbreak');
  assert.ok(!ev.some((e) => e.k === 'block'), 'not a block');
  assert.ok(b.guardBroken > 0 && b.guardBroken <= GUARD_BROKEN_FRAMES);
  assert.equal(a.mode, 'landing');
  assert.ok(a.timer <= LEAP_HIT_LAND, `short landing after a connect (${a.timer})`);
});

test('after the break, the landing links into a combo that hits before the stagger ends', () => {
  const { s, b, ev } = jumpIn(110, B.HEAVY, B.SHIELD);
  ev.push(...untilLanded(s, B.SHIELD));
  assert.equal(b.mode, 'shieldbreak');
  const hits: GameEvent[] = [];
  for (let i = 0; i < 40 && !hits.some((e) => e.k === 'hit'); i++) hits.push(...run(s, 1, { 1: i % 2 ? 0 : B.LIGHT, 2: B.SHIELD }));
  assert.ok(hits.some((e) => e.k === 'hit' && e.v === b.id), 'the follow-up jab lands on the broken guard');
});

test('a whiffed Leaping slash lands into a long recovery (punishable)', () => {
  const { s, a } = jumpIn(600, B.HEAVY, 0);
  untilLanded(s, 0);
  assert.equal(a.mode, 'landing');
  assert.ok(a.timer > LEAP_WHIFF_LAND - 4, `long landing (${a.timer})`);
});

test('Air slash comes down over a held guard as a normal hit (no break)', () => {
  const { s, b, ev } = jumpIn(90, B.LIGHT, B.SHIELD);
  ev.push(...untilLanded(s, B.SHIELD));
  assert.ok(ev.some((e) => e.k === 'hit' && e.v === b.id), 'hit over the guard');
  assert.ok(!ev.some((e) => e.k === 'guardbreak'), 'no guard break');
  assert.equal(b.guardBroken, 0);
});

test('both overheads can still be parried', () => {
  for (const atk of [B.LIGHT, B.HEAVY]) {
    const { s, a } = jumpIn(atk === B.LIGHT ? 90 : 110, atk, 0);
    const ev: GameEvent[] = [];
    // tap L a few frames before the swing goes live
    while (a.mode === 'attack' && a.moveFrame < a.mvStartup - 3) ev.push(...run(s, 1, { 1: 0, 2: 0 }));
    ev.push(...run(s, 1, { 1: 0, 2: B.SHIELD }));
    ev.push(...run(s, 20, { 1: 0, 2: 0 }));
    assert.ok(ev.some((e) => e.k === 'parry'), `${atk === B.LIGHT ? 'air slash' : 'leaping slash'} parried`);
  }
});

console.log(`overheads: ${passed} passed`);
