// Feint (Duelist mastery level 10 sidegrade, Ethan approved 9 Dec): I in a heavy's windup cancels it.
// Run: npx tsx test/feint.test.ts
import assert from 'node:assert/strict';
import { createMatch, step, GameEvent, GameState } from '../src/shared/sim';
import { B } from '../src/shared/input';
import { FEINT_RECOVERY, FEINTS_PER_LIFE } from '../src/shared/feint';
import { emptyProfile, lockedMovesRemoved, MOVE_UNLOCKS, sanitizeLoadout, xpForLevel } from '../src/shared/progression';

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

const FEINT_ID = 'move:duelist.feint';
const FEINT = { feint: FEINT_ID };

/** Duelist 1 (Feint equipped unless told otherwise) facing Duelist 2, `gap` px to the right. */
function duo(moves: Record<string, string> = FEINT, gap = 60) {
  const s = createMatch([
    { id: 1, name: 'A', arch: 'duelist', loadout: { moves, perks: [], cosmetics: {} } },
    { id: 2, name: 'B', arch: 'duelist' },
  ]);
  for (let i = 0; i < 5; i++) step(s, {});
  const [a, b] = s.players;
  b.x = a.x + gap;
  a.facing = 1;
  b.facing = -1;
  return { s, a, b };
}

const tick = (s: GameState, a = 0, b = 0) => step(s, { 1: a, 2: b });
function run(s: GameState, frames: number, a = 0, b = 0) {
  const ev: GameEvent[] = [];
  for (let i = 0; i < frames; i++) {
    tick(s, a, b);
    ev.push(...s.events);
  }
  return ev;
}

/** Fighter 1 starts a neutral heavy and taps I on move frame `at`. */
function heavyThenI(s: GameState, at: number) {
  const a = s.players[0];
  tick(s, B.HEAVY);
  while (a.moveFrame < at - 1) tick(s);
  tick(s, B.SPECIAL);
}

test('Feint cancels a heavy in its windup: no hitbox, a short recovery, one feint spent', () => {
  const { s, a, b } = duo();
  heavyThenI(s, 10);
  assert.equal(a.mode, 'landing');
  assert.equal(a.move, null);
  assert.equal(a.feints, FEINTS_PER_LIFE - 1);
  assert.equal(a.feintTimer, FEINT_RECOVERY);
  run(s, FEINT_RECOVERY - 1);
  assert.equal(a.mode, 'landing', 'still recovering');
  tick(s);
  assert.equal(a.mode, 'idle', `acts again after ${FEINT_RECOVERY}f`);
  assert.equal(a.feintTimer, 0);
  const ev = run(s, 40);
  assert.equal(b.damage, 0);
  assert.ok(!ev.some((e) => e.k === 'hit'));
});

test('without Feint equipped, I in a windup leaves the heavy alone', () => {
  const { s, a, b } = duo({});
  heavyThenI(s, 10);
  assert.equal(a.mode, 'attack');
  assert.equal(a.move, 'sideHeavy');
  run(s, 30);
  assert.ok(b.damage > 0, 'the heavy landed');
});

test('the last windup frame can feint; active frames always commit', () => {
  const late = duo();
  tick(late.s, B.HEAVY);
  assert.equal(late.a.mvStartup, 20, 'neutral heavy hits on f21');
  while (late.a.moveFrame < 19) tick(late.s);
  tick(late.s, B.SPECIAL);
  assert.equal(late.a.mode, 'landing', 'feinted on the frame before the hitbox');

  const live = duo();
  heavyThenI(live.s, 21);
  assert.equal(live.a.mode, 'attack');
  assert.equal(live.a.feints, FEINTS_PER_LIFE);
});

test('3 feints per life; the 4th I lets the heavy swing; respawn refills them', () => {
  const { s, a, b } = duo(FEINT, 400);
  for (let i = 0; i < FEINTS_PER_LIFE; i++) {
    heavyThenI(s, 8);
    assert.equal(a.mode, 'landing', `feint ${i + 1}`);
    run(s, FEINT_RECOVERY + 2);
  }
  heavyThenI(s, 8);
  assert.equal(a.mode, 'attack', 'out of feints');
  assert.equal(a.feints, 0);
  a.y = s.blast.b + 200; // fall out: KO, then respawn
  const respawned = () => a.mode === 'idle';
  for (let i = 0; i < 400 && !respawned(); i++) tick(s);
  assert.ok(respawned());
  assert.equal(a.feints, FEINTS_PER_LIFE);
  assert.equal(b.damage, 0);
});

test('lights, the dash heavy and the air heavy (overhead) cannot be feinted', () => {
  const light = duo(FEINT, 400);
  tick(light.s, B.LIGHT);
  run(light.s, 3);
  tick(light.s, B.SPECIAL);
  assert.equal(light.a.mode, 'attack');

  const dash = duo(FEINT, 400);
  tick(dash.s, B.DASH | B.RIGHT);
  run(dash.s, 2, B.RIGHT);
  tick(dash.s, B.HEAVY | B.RIGHT);
  assert.equal(dash.a.move, 'dashThrust');
  run(dash.s, 2);
  tick(dash.s, B.SPECIAL);
  assert.equal(dash.a.move, 'dashThrust');

  const air = duo(FEINT, 400);
  tick(air.s, B.JUMP);
  run(air.s, 8, B.JUMP);
  tick(air.s, B.HEAVY);
  assert.equal(air.a.move, 'airHeavy');
  run(air.s, 2);
  tick(air.s, B.SPECIAL);
  assert.equal(air.a.move, 'airHeavy');
  for (const f of [light, dash, air]) assert.equal(f.a.feints, FEINTS_PER_LIFE);
});

test('a parry tapped at the fake glint whiffs; a second whiffed tap is mashing', () => {
  const { s, a, b } = duo();
  heavyThenI(s, 10);
  const ev = run(s, 2, 0, B.SHIELD); // taps L on the glint
  tick(s);
  assert.equal(b.mode, 'parry', 'a tapped parry');
  ev.push(...run(s, 30));
  assert.ok(!ev.some((e) => e.k === 'parry'), 'nothing to parry');
  assert.equal(a.mode, 'idle');
  const again = run(s, 2, 0, B.SHIELD);
  again.push(...run(s, 50));
  assert.ok(again.some((e) => e.k === 'mash' && e.v === b.id), 'anti-mash still applies');
});

test('L wins over I pressed on the same frame (parry-cancel, no feint spent)', () => {
  const { s, a } = duo();
  tick(s, B.HEAVY);
  run(s, 8);
  tick(s, B.SHIELD | B.SPECIAL);
  assert.equal(a.mode, 'shield');
  assert.equal(a.feints, FEINTS_PER_LIFE);
});

test('an I pressed before a linked heavy starts never feints it', () => {
  const { s, a } = duo(FEINT, 400); // the opener whiffs, so the I can't special-cancel it either
  tick(s, B.LIGHT);
  while (a.moveFrame < 15) tick(s);
  tick(s, B.HEAVY); // queues L→H (upHeavy) inside the window
  tick(s, B.SPECIAL); // I the frame before the link comes out: buffered, not a fresh press in the heavy
  for (let i = 0; i < 40 && !(a.move === 'upHeavy' && a.moveFrame > a.mvStartup); i++) tick(s);
  assert.equal(a.move, 'upHeavy');
  assert.ok(a.moveFrame > a.mvStartup, 'the heavy reached its hitbox');
  assert.equal(a.feints, FEINTS_PER_LIFE);
});

test('Feint is the Duelist level 10 unlock; locked below 10; the server keeps only the known id', () => {
  const u = MOVE_UNLOCKS.find((x) => x.id === FEINT_ID)!;
  assert.equal(u.level, 10);
  assert.equal(u.fighter, 'duelist');
  const p = emptyProfile();
  const l = { moves: FEINT, perks: [], cosmetics: {} };
  assert.deepEqual(lockedMovesRemoved(p, 'duelist', l).moves, {});
  p.fighters = { ...p.fighters, duelist: { xp: xpForLevel(10), matches: 0, wins: 0 } };
  assert.deepEqual(lockedMovesRemoved(p, 'duelist', l).moves, FEINT);
  assert.deepEqual(sanitizeLoadout('duelist', l).moves, FEINT);
  assert.deepEqual(sanitizeLoadout('duelist', { moves: { feint: 'move:duelist.feint.x' } }).moves, {});
  assert.deepEqual(sanitizeLoadout('brawler', l).moves, {});
});

console.log(`\n${passed} feint tests passed`);
