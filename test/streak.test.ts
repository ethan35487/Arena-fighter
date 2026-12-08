// Kill-streak rewards (Ethan, 2026-12-08: "momentum ladder + bounty").
// Run: npx tsx test/streak.test.ts
import assert from 'node:assert/strict';
import { createMatch, step, GameEvent, GameState, streakTier, STREAK_T1, STREAK_T2 } from '../src/shared/sim';
import { DEFAULT_CONFIG } from '../src/shared/config';
import { B } from '../src/shared/input';

let passed = 0;
function test(name: string, fn: () => void) {
  try { fn(); passed++; console.log('  ok  ' + name); } catch (e) { console.error('FAIL  ' + name); throw e; }
}
const P = (s: GameState, id: number) => s.players.find((p) => p.id === id)!;
function run(s: GameState, frames: number, inputs: Record<number, number> = {}) {
  inputs = { 1: 0, 2: 0, 3: 0, ...inputs }; // a missing input repeats the last one
  const ev: GameEvent[] = [];
  for (let i = 0; i < frames; i++) { step(s, inputs); ev.push(...s.events); }
  return ev;
}
function match() {
  const s = createMatch([1, 2, 3].map((id) => ({ id, name: 'P' + id, arch: 'duelist' as const })), { ...DEFAULT_CONFIG, startingLives: 9, maxLives: 9, suddenDeathSeconds: 0 });
  run(s, 5);
  return s;
}
/** `killer` gets credit for knocking `victim` out of the blast zone; waits until the victim is back. */
function ko(s: GameState, killer: number, victim: number) {
  const v = P(s, victim);
  v.lastHitBy = killer;
  v.lastHitFrame = s.frame;
  v.x = s.blast.r + 50;
  const ev = run(s, 1);
  while (v.mode === 'dead') ev.push(...run(s, 1));
  ev.push(...run(s, 200)); // respawn invulnerability runs out
  return ev;
}
function runSpeed(s: GameState, id: number) {
  const p = P(s, id);
  const x0 = p.x, y0 = p.y;
  p.vx = 0;
  run(s, 25, { [id]: B.RIGHT });
  const v = p.vx;
  p.x = x0; p.y = y0; p.vx = 0;
  run(s, 10);
  return v;
}

test(`${STREAK_T1} KOs: Overclock tier (+10% run speed, faster dash recharge)`, () => {
  const s = match();
  const base = runSpeed(s, 1);
  ko(s, 1, 2);
  assert.equal(streakTier(P(s, 1)), 0);
  const ev = ko(s, 1, 3);
  assert.equal(streakTier(P(s, 1)), 1);
  assert.ok(ev.some((e) => e.k === 'streak' && e.id === 1 && e.tier === 1));
  const fast = runSpeed(s, 1);
  assert.ok(Math.abs(fast / base - 1.1) < 0.02, `run speed ratio ${fast / base}`);
});

test(`${STREAK_T2} KOs: hard-light shell absorbs one clean hit, then shatters; streak caps`, () => {
  const s = match();
  for (let i = 0; i < 4; i++) ko(s, 1, 2 + (i % 2));
  const a = P(s, 1), b = P(s, 2);
  assert.equal(streakTier(a), 2);
  assert.ok(a.shell);
  ko(s, 1, 2);
  assert.equal(a.streak, STREAK_T2, 'capped');
  // B jabs A twice: the first only breaks the shell
  a.x = 1180; b.x = 1225; a.y = b.y = 640; b.facing = -1; a.vx = b.vx = 0;
  run(s, 3);
  const dmg0 = a.damage;
  let ev = run(s, 1, { 2: B.LIGHT });
  ev.push(...run(s, 40));
  assert.ok(ev.some((e) => e.k === 'shell' && e.v === 1), 'shell event');
  assert.equal(a.damage, dmg0, 'no damage through the shell');
  assert.equal(a.shell, false);
  a.x = 1180; b.x = 1225; a.y = b.y = 640; b.facing = -1;
  run(s, 3);
  ev = run(s, 1, { 2: B.LIGHT });
  ev.push(...run(s, 40));
  assert.ok(a.damage > dmg0, 'second hit lands');
});

test('death ends the streak; ending a full streak pays the bounty (Overclock at once)', () => {
  const s = match();
  for (let i = 0; i < 4; i++) ko(s, 1, 2 + (i % 2));
  const ev = ko(s, 3, 1);
  assert.equal(P(s, 1).streak, 0);
  assert.equal(P(s, 1).shell, false);
  assert.equal(P(s, 3).streak, STREAK_T1);
  assert.ok(ev.some((e) => e.k === 'streak' && e.id === 3 && e.bounty));
  // an ordinary KO pays no bounty
  ko(s, 2, 3);
  assert.equal(P(s, 2).streak, 1);
});

console.log(`streak: ${passed} passed`);
