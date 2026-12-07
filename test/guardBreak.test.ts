// Guard-break Heavy (Ethan, 2026-12-07): a grounded side Heavy from neutral can't be blocked, only parried.
// Run: npx tsx test/guardBreak.test.ts
import assert from 'node:assert/strict';
import { createMatch, step, GameEvent, GameState } from '../src/shared/sim';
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
function duel(arch: 'duelist' | 'brawler' = 'duelist') {
  const s = createMatch([{ id: 1, name: 'A', arch }, { id: 2, name: 'B', arch: 'duelist' }]);
  run(s, 5);
  const a = P(s, 1), b = P(s, 2);
  b.x = a.x + 50;
  a.facing = 1;
  b.facing = -1;
  return { s, a, b };
}
/** B holds guard for a while first (its parry window long gone), then A throws a neutral Heavy. */
function heavyIntoHeldGuard() {
  const { s, a, b } = duel();
  run(s, 30, { 1: 0, 2: B.SHIELD });
  step(s, { 1: B.HEAVY, 2: B.SHIELD });
  const startup = a.mvStartup;
  const ev = run(s, startup + 4, { 1: 0, 2: B.SHIELD });
  return { s, a, b, ev, startup };
}

test('a neutral Heavy is a guard break; its windup is the Duelist f20 (frame data unchanged)', () => {
  const { s, a } = duel();
  step(s, { 1: B.HEAVY, 2: 0 });
  assert.equal(a.mode, 'attack');
  assert.equal(a.gbreak, true);
  assert.equal(a.mvStartup, 20);
});

test('it breaks a held guard: no damage, the defender staggers ~42f, event says who broke it', () => {
  const { a, b, ev } = heavyIntoHeldGuard();
  const br = ev.find((e) => e.k === 'shieldbreak') as Extract<GameEvent, { k: 'shieldbreak' }> | undefined;
  assert.ok(br, 'shieldbreak event');
  assert.equal(br!.heavy, true);
  assert.equal(br!.a, a.id);
  assert.equal(br!.v, b.id);
  assert.ok(!ev.some((e) => e.k === 'block'), 'not blocked');
  assert.equal(b.mode, 'shieldbreak');
  assert.ok(b.timer > 30 && b.timer <= 42, `stagger ${b.timer}`);
  assert.equal(b.damage, 0);
});

test('the break leaves the attacker a real punish (frame advantage > a jab startup)', () => {
  const { s, a, b } = heavyIntoHeldGuard();
  let f = 0;
  while (a.mode === 'attack' || a.hitstop > 0) { step(s, { 1: 0, 2: 0 }); f++; }
  assert.ok(b.mode === 'shieldbreak' && b.timer > 11, `defender still open for ${b.timer}f after the attacker recovers`);
});

test('it can still be parried: a perfect parry on it staggers longer than a normal perfect parry', () => {
  const { s, a, b } = duel();
  step(s, { 1: B.HEAVY, 2: 0 });
  while (a.moveFrame < a.mvStartup - 2) step(s, { 1: 0, 2: 0 });
  const ev = run(s, 4, { 1: 0, 2: B.SHIELD });
  const parry = ev.find((e) => e.k === 'parry') as Extract<GameEvent, { k: 'parry' }> | undefined;
  assert.ok(parry && parry.perfect, 'perfect parry');
  assert.equal(a.mode, 'stunned');
  assert.ok(a.timer > 40, `long stagger ${a.timer} (normal perfect parry: 36)`);
  assert.equal(b.riposte, 20);
  assert.ok(!ev.some((e) => e.k === 'shieldbreak'), 'no break');
});

test('a linked heavy (from a light route) is not a guard break and gets blocked', () => {
  const { s, a, b } = duel();
  run(s, 30, { 1: 0, 2: B.SHIELD });
  step(s, { 1: B.LIGHT, 2: B.SHIELD });
  const ev: GameEvent[] = [];
  let linked = '';
  for (let i = 0; i < 70; i++) {
    step(s, { 1: i === 13 ? B.HEAVY : 0, 2: B.SHIELD });
    ev.push(...s.events);
    if (a.mode === 'attack' && a.move !== 'jab') {
      linked = a.move!;
      assert.equal(a.gbreak, false, `${a.move} is linked`);
    }
  }
  assert.equal(linked, 'upHeavy', 'the route into the linked heavy happened');
  assert.ok(!ev.some((e) => e.k === 'shieldbreak' && e.heavy), 'no guard break');
  assert.ok(ev.some((e) => e.k === 'block'), 'blocked');
  assert.notEqual(b.mode, 'shieldbreak');
});

test('a fast heavy (under 16f windup) never breaks guard: the tell must be reactable', () => {
  const { s, a } = duel('brawler');
  step(s, { 1: B.HEAVY, 2: 0 });
  assert.equal(a.mode, 'attack');
  assert.ok(a.mvStartup < 16);
  assert.equal(a.gbreak, false);
});

console.log(`guard break: ${passed} passed`);
