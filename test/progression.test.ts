// Mastery progression + the Duelist's unlockable move variants. Run: npx tsx test/progression.test.ts
import assert from 'node:assert/strict';
import { createMatch, step, GameState, PlayerSetup } from '../src/shared/sim';
import { B } from '../src/shared/input';
import {
  accountLevel, applyMatch, emptyProfile, fighterLevel, isUnlocked, levelForXp, lockedMovesRemoved, matchXp,
  MOVE_UNLOCKS, sanitizeLoadout, sanitizeProfile, xpForLevel, Loadout,
} from '../src/shared/progression';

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
const unlock = (id: string) => MOVE_UNLOCKS.find((u) => u.id === id)!;
const withMoves = (moves: Record<string, string>): Loadout => ({ moves, perks: [], cosmetics: {} });

test('level curve hits the agreed pacing points', () => {
  assert.equal(xpForLevel(1), 0);
  assert.equal(xpForLevel(5), 3000);
  assert.equal(xpForLevel(10), 9000);
  assert.equal(xpForLevel(20), 28500);
  assert.equal(levelForXp(0), 1);
  assert.equal(levelForXp(2999), 4);
  assert.equal(levelForXp(3000), 5);
  assert.equal(levelForXp(10_000_000), 20);
});

test('match XP: bots count half, totals are capped', () => {
  const isBot = (id: number) => id < 0;
  const vsHuman = matchXp([{ k: 'hit', a: 1, v: 2, dmg: 30, x: 0, y: 0, kb: 0 }, { k: 'kill', killer: 1, victim: 2, x: 0, y: 0, lifeGained: false }], 1, { won: true, placement: 1, players: 2 }, isBot);
  assert.deepEqual([vsHuman.played, vsHuman.damage, vsHuman.kos, vsHuman.placing], [30, 10, 15, 25]);
  const vsBot = matchXp([{ k: 'hit', a: 1, v: -1, dmg: 30, x: 0, y: 0, kb: 0 }, { k: 'kill', killer: 1, victim: -1, x: 0, y: 0, lifeGained: false }], 1, { won: false, placement: 2, players: 2 }, isBot);
  assert.deepEqual([vsBot.damage, vsBot.kos], [5, 8]);
  const huge = matchXp(Array.from({ length: 40 }, () => ({ k: 'kill' as const, killer: 1, victim: 2, x: 0, y: 0, lifeGained: false })), 1, { won: true, placement: 1, players: 8 }, isBot);
  assert.equal(huge.total, 250);
});

test('unlocks follow fighter level; locked choices are dropped', () => {
  let p = emptyProfile('E');
  const rise = unlock('move:duelist.finisher.rise');
  assert.equal(isUnlocked(p, rise), false);
  p = applyMatch(p, 'duelist', xpForLevel(3), true);
  assert.equal(fighterLevel(p, 'duelist'), 3);
  assert.equal(accountLevel(p), 6);
  assert.equal(isUnlocked(p, rise), true);
  const l = lockedMovesRemoved(p, 'duelist', withMoves({ finisher: rise.id, dashAttack: 'move:duelist.dashAttack.ghost' }));
  assert.deepEqual(l.moves, { finisher: rise.id });
});

test('server sanitising keeps only known ids for that fighter', () => {
  const l = sanitizeLoadout('duelist', { moves: { finisher: 'move:duelist.finisher.rise', dashAttack: 'move:hacked' }, perks: ['a', 'b', 'c', 'd', 5] });
  assert.deepEqual(l.moves, { finisher: 'move:duelist.finisher.rise' });
  assert.deepEqual(l.perks, ['a', 'b', 'c']);
  assert.deepEqual(sanitizeLoadout('brawler', { moves: { finisher: 'move:duelist.finisher.rise' } }).moves, {});
  const p = sanitizeProfile({ name: 'X', fighters: { duelist: { xp: -5, matches: 'a', wins: 2 } }, junk: 1 });
  assert.deepEqual(p.fighters.duelist, { xp: 0, matches: 0, wins: 2 });
});

// ---------------------------------------------------------------- sim variants

function duel(moves: Record<string, string>, other: PlayerSetup['arch'] = 'warden'): GameState {
  const s = createMatch([
    { id: 1, name: 'D', arch: 'duelist', loadout: withMoves(moves) },
    { id: 2, name: 'O', arch: other },
  ]);
  for (let i = 0; i < 5; i++) step(s, {});
  return s;
}

/** Mash light with the opponent pinned in front; returns the moves the Duelist used. */
function lightChain(s: GameState): string[] {
  const [a, b] = s.players;
  a.facing = 1;
  const seen: string[] = [];
  for (let f = 0; f < 90; f++) {
    b.x = a.x + 40;
    b.y = a.y;
    b.damage = 0;
    step(s, { 1: f % 2 === 0 ? B.LIGHT : 0, 2: 0 });
    if (a.mode === 'attack' && a.move && a.moveFrame === 1) seen.push(a.move);
  }
  return seen;
}

test('Duelist: the third chained light is the finisher slot', () => {
  const seen = lightChain(duel({}));
  assert.ok(seen.includes('finisher'), seen.join(','));
  assert.equal(seen.indexOf('finisher'), 2, seen.join(','));
});

test('Duelist: Crescent Rise and Recoil Cut replace the finisher', () => {
  assert.ok(lightChain(duel({ finisher: 'move:duelist.finisher.rise' })).includes('finisherRise'));
  assert.ok(lightChain(duel({ finisher: 'move:duelist.finisher.recoil' })).includes('finisherRecoil'));
});

test('other fighters never get the finisher', () => {
  const s = createMatch([{ id: 1, name: 'W', arch: 'warden' }, { id: 2, name: 'O', arch: 'brawler' }]);
  for (let i = 0; i < 5; i++) step(s, {});
  assert.ok(!lightChain(s).some((m) => m.startsWith('finisher')));
});

function dashAttack(s: GameState) {
  const [a, b] = s.players;
  b.x = a.x + 120;
  a.facing = 1;
  step(s, { 1: B.DASH | B.RIGHT, 2: 0 });
  step(s, { 1: B.RIGHT, 2: 0 });
  step(s, { 1: B.RIGHT, 2: 0 });
  step(s, { 1: B.HEAVY | B.RIGHT, 2: 0 });
  const move = a.move;
  for (let i = 0; i < 30; i++) step(s, {});
  return { move, a, b };
}

test('Duelist: heavy during a ground dash is Run-up Uppercut by default', () => {
  const { move, b } = dashAttack(duel({}));
  assert.equal(move, 'dashThrust');
  assert.ok(b.damage >= 12, 'lunge landed: ' + b.damage);
});

test('Duelist: Run-up Uppercut strides in through its windup and pops them up', () => {
  const s = duel({});
  const [a, b] = s.players;
  b.x = a.x + 150;
  a.facing = 1;
  step(s, { 1: B.DASH | B.RIGHT, 2: 0 });
  step(s, { 1: B.RIGHT, 2: 0 });
  step(s, { 1: B.RIGHT, 2: 0 });
  step(s, { 1: B.HEAVY, 2: 0 });
  assert.equal(a.move, 'dashThrust');
  let slowest = 99;
  let rose = false;
  for (let i = 0; i < 40; i++) {
    const inWindup = a.mode === 'attack' && a.moveFrame < a.mvStartup;
    step(s, {});
    if (inWindup && a.mode === 'attack' && a.moveFrame < a.mvStartup) slowest = Math.min(slowest, a.vx * a.facing);
    if (b.vy < -1 && !b.grounded) rose = true;
  }
  assert.ok(slowest >= 2.9, `windup never stops dead (slowest ${slowest.toFixed(2)} px/f, half-run is 3)`);
  assert.ok(b.damage >= 12, 'uppercut landed: ' + b.damage);
  assert.ok(rose, 'the uppercut launches them upward');
});

test('Duelist: Ghost Step carries you through and behind them', () => {
  const s = duel({ dashAttack: 'move:duelist.dashAttack.ghost' });
  const { move, a, b } = dashAttack(s);
  assert.equal(move, 'ghostStep');
  assert.ok(b.damage > 0 && b.damage < 12, 'lighter hit: ' + b.damage);
  assert.ok(a.x > b.x, `ended behind them: ${a.x.toFixed(0)} vs ${b.x.toFixed(0)}`);
});

function parryArmed(moves: Record<string, string>) {
  const s = duel(moves, 'brawler');
  const [d, br] = s.players;
  br.weapon = 'sword';
  br.x = d.x + 45;
  br.facing = -1;
  step(s, { 1: 0, 2: B.LIGHT });
  step(s, { 1: B.SHIELD, 2: 0 });
  let stunAt = -1;
  for (let i = 0; i < 8; i++) {
    step(s, { 1: B.SHIELD, 2: 0 });
    if (stunAt < 0 && br.mode === 'stunned') stunAt = br.timer;
  }
  return { s, br, stunAt };
}

test('Duelist: Deflect keeps the long stun and leaves their sword', () => {
  const { s, br } = parryArmed({});
  assert.equal(br.mode, 'stunned');
  assert.equal(br.weapon, 'sword');
  assert.equal(s.items.length, 0);
});

test('Duelist: Disarm knocks their sword away for a shorter stun', () => {
  const deflect = parryArmed({});
  const disarm = parryArmed({ riposte: 'move:duelist.riposte.disarm' });
  assert.equal(disarm.br.weapon, null);
  assert.equal(disarm.s.items.length, 1);
  // Both were stunned on the same frame; Disarm's stun ends 18 frames sooner (both sit out the 8f parry hit-stop first).
  for (let i = 0; i < 30; i++) {
    step(deflect.s, {});
    step(disarm.s, {});
  }
  assert.equal(deflect.br.mode, 'stunned');
  assert.notEqual(disarm.br.mode, 'stunned');
});

console.log(`\n${passed} progression tests passed`);
