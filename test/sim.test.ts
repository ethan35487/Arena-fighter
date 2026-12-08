// Plain assertion tests for the shared simulation. Run: npx tsx test/sim.test.ts
import assert from 'node:assert/strict';
import { createMatch, step, cloneState, GameState, Player } from '../src/shared/sim';
import { B } from '../src/shared/input';
import { STAGE } from '../src/shared/stage';
import { DEFAULT_CONFIG } from '../src/shared/config';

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

const two = () => createMatch([{ id: 1, name: 'A', arch: 'duelist' }, { id: 2, name: 'B', arch: 'brawler' }]);
const P = (s: GameState, id: number) => s.players.find((p) => p.id === id)!;
function run(s: GameState, frames: number, inputs: (f: number) => Record<number, number> = () => ({})) {
  for (let i = 0; i < frames; i++) step(s, inputs(i));
}
/** Press a button for one frame, then release. */
function tap(s: GameState, id: number, bits: number, holdOther: Record<number, number> = {}) {
  step(s, { ...holdOther, [id]: bits });
  step(s, { ...holdOther, [id]: 0 });
}

test('simulation is deterministic', () => {
  const script = (f: number) => ({ 1: f % 20 < 10 ? B.RIGHT | (f % 7 === 0 ? B.LIGHT : 0) : B.LEFT | (f % 11 === 0 ? B.HEAVY : 0), 2: f % 13 === 0 ? B.JUMP : f % 5 === 0 ? B.DASH : B.LEFT });
  const a = two();
  const b = two();
  run(a, 1200, script);
  run(b, 1200, script);
  assert.equal(JSON.stringify(a), JSON.stringify(b));
});

test('clone + resimulate matches (client prediction relies on this)', () => {
  const script = (f: number) => ({ 1: f % 9 === 0 ? B.LIGHT | B.RIGHT : B.RIGHT, 2: f % 6 === 0 ? B.HEAVY : 0 });
  const a = two();
  run(a, 100, script);
  const snap = cloneState(a);
  for (let i = 100; i < 200; i++) step(a, script(i));
  for (let i = 100; i < 200; i++) step(snap, script(i));
  assert.equal(JSON.stringify(a), JSON.stringify(snap));
});

test('players land on the stage and can jump and double jump', () => {
  const s = two();
  run(s, 5);
  const a = P(s, 1);
  assert.equal(a.grounded, true);
  tap(s, 1, B.JUMP);
  run(s, 6);
  assert.equal(a.grounded, false);
  assert.ok(a.vy < 0);
  const y = a.y;
  run(s, 14);
  tap(s, 1, B.JUMP);
  run(s, 4);
  assert.equal(a.jumps, 0);
  run(s, 120);
  assert.equal(a.grounded, true);
  assert.ok(a.y < y + 1);
});

test('walking off the stage is a self-destruct with no credit', () => {
  const s = two();
  run(s, 150, () => ({ 2: B.RIGHT }));
  const b = P(s, 2);
  assert.equal(b.lives, 2);
  assert.equal(P(s, 1).kills, 0);
});

function knockOff(s: GameState, attacker: Player, victim: Player) {
  victim.damage = 250;
  victim.x = attacker.x + 50 * attacker.facing;
  victim.y = attacker.y;
  const ev: string[] = [];
  step(s, { [attacker.id]: B.HEAVY });
  for (let i = 0; i < 300 && victim.mode !== 'dead' && victim.mode !== 'out'; i++) {
    step(s, { [attacker.id]: 0 });
    ev.push(...s.events.map((e) => e.k));
  }
  return ev;
}

test('a knock-off gives kill credit and restores a life, capped at max', () => {
  const s = two();
  run(s, 5);
  const a = P(s, 1);
  const b = P(s, 2);
  a.lives = 2;
  a.facing = 1;
  const ev = knockOff(s, a, b);
  assert.ok(ev.includes('kill'), 'kill event');
  assert.equal(a.kills, 1);
  assert.equal(a.lives, 3);
  assert.equal(b.lives, 2);
  run(s, DEFAULT_CONFIG.respawnDelayFrames + 2);
  assert.equal(b.mode, 'idle');
  assert.ok(b.invuln > 0, 'respawn invulnerability');
  // At full lives the life is wasted.
  b.invuln = 0;
  b.respawnInvuln = false;
  knockOff(s, a, b);
  assert.equal(a.lives, 3);
  assert.equal(a.kills, 2);
});

test('kill credit expires after the window', () => {
  const s = two();
  run(s, 5);
  const b = P(s, 2);
  b.lastHitBy = 1;
  b.lastHitFrame = s.frame - DEFAULT_CONFIG.killCreditFrames - 1;
  b.x = STAGE.blast.r + 80;
  step(s, {});
  assert.equal(P(s, 1).kills, 0);
  assert.equal(b.lives, 2);
});

test('leader glow goes to the single player with the most kills', () => {
  const s = two();
  run(s, 2);
  assert.equal(s.leader, -1);
  P(s, 1).kills = 1;
  step(s, {});
  assert.equal(s.leader, 1);
  P(s, 2).kills = 1;
  step(s, {});
  assert.equal(s.leader, -1);
});

test('last player standing wins', () => {
  const s = two();
  run(s, 5);
  P(s, 2).lives = 1;
  P(s, 2).x = STAGE.blast.r + 260;
  step(s, {});
  assert.equal(s.phase, 'ended');
  assert.equal(s.winner, 1);
});

test('shield blocks, and a tight tap parries', () => {
  const s = two();
  run(s, 5);
  const a = P(s, 1);
  const b = P(s, 2);
  b.x = a.x + 45;
  a.facing = 1;
  // Hold shield early: block.
  step(s, { 2: B.SHIELD });
  run(s, 20, () => ({ 2: B.SHIELD }));
  step(s, { 1: B.LIGHT, 2: B.SHIELD });
  let blocked = false;
  for (let i = 0; i < 20; i++) {
    step(s, { 1: 0, 2: B.SHIELD });
    if (s.events.some((e) => e.k === 'block')) blocked = true;
  }
  assert.ok(blocked, 'block event');
  assert.equal(b.damage, 0, 'blocked hits do no damage');
  run(s, 40, () => ({ 1: 0, 2: 0 }));
  // Now parry: press shield just before the jab's active frame.
  b.x = a.x + 45;
  // The Duelist jab winds up for 11 frames, so the parry goes in 3 frames before it lands.
  step(s, { 1: B.LIGHT, 2: 0 });
  run(s, 8, () => ({ 1: 0, 2: 0 }));
  step(s, { 1: 0, 2: B.SHIELD });
  let parried = false;
  for (let i = 0; i < 8; i++) {
    step(s, { 1: 0, 2: B.SHIELD });
    if (s.events.some((e) => e.k === 'parry')) parried = true;
  }
  assert.ok(parried, 'parry event');
  assert.equal(a.mode, 'stunned');
});

test('no weapon pickups: nothing spawns on the stage and there is no pickup input', () => {
  const s = two();
  run(s, 900);
  assert.ok(!('items' in s), 'no stage items');
  assert.ok(!('PICKUP' in B), 'no pickup button');
  assert.ok(!s.players.some((p) => 'weapon' in p), 'no held-weapon state');
});

test('sudden death shrinks blast zones and stops life gain', () => {
  const s = createMatch([{ id: 1, name: 'A', arch: 'duelist' }, { id: 2, name: 'B', arch: 'duelist' }], { ...DEFAULT_CONFIG, suddenDeathSeconds: 1, suddenDeathShrinkSeconds: 1 });
  run(s, 61);
  assert.equal(s.suddenDeath, true);
  run(s, 70);
  assert.ok(s.blast.r < 1500);
});

test('movement uses the Duelist rig timing: run-up, variable jump height, platform reach', () => {
  const peak = (hold: number) => {
    const s = createMatch([{ id: 1, name: 'A', arch: 'duelist' }]);
    run(s, 5);
    const a = P(s, 1);
    const y0 = a.y;
    let top = 0;
    for (let f = 0; f < 60; f++) {
      step(s, { 1: f < hold ? B.JUMP : 0 });
      top = Math.max(top, y0 - a.y);
    }
    return top;
  };
  const full = peak(40);
  const hop = peak(1);
  assert.ok(full > 150 && full < 170, `full jump ${full}`);
  assert.ok(hop < full * 0.6, `tap should short hop (${hop} vs ${full})`);

  const s = createMatch([{ id: 1, name: 'A', arch: 'duelist' }]);
  run(s, 5);
  const a = P(s, 1);
  run(s, 4, () => ({ 1: B.RIGHT }));
  assert.ok(a.vx > 3 && a.vx < 5.6, `still accelerating after 4 frames (${a.vx})`);
  run(s, 12, () => ({ 1: B.RIGHT }));
  assert.ok(a.vx > 5.9, `at top speed (run 6 px/f = 360 px/s) after ~0.25 s (${a.vx})`);
  run(s, 5, () => ({ 1: 0 }));
  assert.ok(a.vx > 1 && a.vx < 3.5, `stop slides a little for the brake skid (${a.vx})`);

  // a full jump plus a double jump clears the 170 px step up to a side platform
  const b = createMatch([{ id: 1, name: 'A', arch: 'duelist' }]);
  run(b, 5);
  const c = P(b, 1);
  const y0 = c.y;
  let top = 0;
  for (let f = 0; f < 70; f++) {
    step(b, { 1: f < 20 || f >= 22 ? B.JUMP : 0 });
    top = Math.max(top, y0 - c.y);
  }
  assert.ok(top > 260, `jump + double jump height ${top}`);
});

test('Duelist lights have a parryable windup that matches the rig', () => {
  const s = two();
  run(s, 5);
  const a = P(s, 1);
  tap(s, 1, B.LIGHT);
  assert.equal(a.mvStartup, 14, 'the opening light is slow enough to parry on reaction');
  assert.ok(a.mvStartup > 8, 'windup is longer than the 8-frame parry window');
  const b = P(s, 2);
  tap(s, 2, B.LIGHT);
  assert.equal(b.mvStartup, 3, 'other archetypes keep their own timing');
});

console.log(`\n${passed} sim tests passed`);
