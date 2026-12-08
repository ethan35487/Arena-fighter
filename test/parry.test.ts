// Parry depth: two parry tiers, the riposte window, clashes and the anti-mash rule.
// Run: npx tsx test/parry.test.ts
import assert from 'node:assert/strict';
import { createMatch, step, GameEvent, GameState } from '../src/shared/sim';
import { B } from '../src/shared/input';
import { moveByName } from '../src/shared/moves';
import { DUELIST_FRAMES } from '../src/fighters/duelist';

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

/** A jabs B; B presses L `lead` frames before the jab's first active frame and holds it. */
function parryWith(lead: number) {
  const { s, a, b } = duel();
  b.x = a.x + 45;
  a.facing = 1;
  b.facing = -1;
  step(s, { 1: B.LIGHT, 2: 0 });
  // the next step brings the jab to frame mvStartup + 1 - lead: press there
  while (a.moveFrame < a.mvStartup - lead) step(s, { 1: 0, 2: 0 });
  const ev = run(s, lead + 2, { 1: 0, 2: B.SHIELD });
  const parry = ev.find((e) => e.k === 'parry') as Extract<GameEvent, { k: 'parry' }> | undefined;
  return { s, a, b, parry };
}

test('perfect parry (met within 5 frames of the press): full stagger, riposte window, parrier free', () => {
  const { a, b, parry } = parryWith(2);
  assert.ok(parry, 'parry event');
  assert.equal(parry!.perfect, true);
  assert.equal(a.mode, 'stunned');
  assert.ok(a.timer > 30, `long stagger: ${a.timer}`);
  assert.equal(b.mode, 'idle');
  assert.equal(b.riposte, 20);
  assert.equal(b.riposteTarget, a.id);
});

test('easier parry (8 Dec): 6 perfect frames, then late', () => {
  assert.equal(parryWith(5).parry?.perfect, true);
  assert.equal(parryWith(6).parry?.perfect, false);
});

test('late parry: deflect only, short stagger, parrier keeps guarding, no riposte', () => {
  const { a, b, parry } = parryWith(8);
  assert.ok(parry, 'still a parry inside the 16-frame Duelist window');
  assert.equal(parry!.perfect, false);
  assert.equal(a.mode, 'stunned');
  assert.ok(a.timer <= 16, `short stagger: ${a.timer}`);
  assert.equal(b.mode, 'shield');
  assert.equal(b.riposte, 0);
  assert.equal(b.damage, 0);
});

test('riposte: a light after a perfect parry is the counter, turned toward the attacker, and it lands', () => {
  const { s, a, b } = parryWith(2);
  // hold away from the attacker: the riposte still turns to face them
  step(s, { 1: 0, 2: B.LIGHT | B.RIGHT });
  const ev = run(s, 40, { 1: 0, 2: 0 });
  assert.ok(ev.some((e) => e.k === 'hit' && e.v === a.id && e.riposte), 'riposte hit');
  assert.ok(a.damage >= 9, `damage ${a.damage}`);
  assert.equal(b.riposte, 0, 'spent');
});

test('riposte is guaranteed even pressed on the last frame of the window', () => {
  const { s, a, b } = parryWith(2);
  while (b.hitstop > 0) step(s, { 1: 0, 2: 0 });
  run(s, 18, { 1: 0, 2: 0 });
  assert.ok(b.riposte > 0, `window still open: ${b.riposte}`);
  step(s, { 1: 0, 2: B.LIGHT });
  assert.equal(b.move, 'riposte');
  let landed = false;
  for (let i = 0; i < 20 && !landed; i++) {
    const stunned = a.mode === 'stunned';
    step(s, { 1: 0, 2: 0 });
    if (s.events.some((e) => e.k === 'hit' && e.v === a.id)) {
      assert.ok(stunned, 'attacker was still staggered when it landed');
      landed = true;
    }
  }
  assert.ok(landed, 'riposte landed');
});

test('after the window a light is a normal light', () => {
  const { s, b } = parryWith(2);
  run(s, 40, { 1: 0, 2: 0 });
  step(s, { 1: 0, 2: B.LIGHT });
  assert.equal(b.mode, 'attack');
  assert.notEqual(b.move, 'riposte');
});

test('clash: two swings meet face to face, both bounce to neutral, nobody takes damage', () => {
  const { s, a, b } = duel();
  b.x = a.x + 70;
  a.facing = 1;
  b.facing = -1;
  const ev = run(s, 1, { 1: B.LIGHT, 2: B.LIGHT }).concat(run(s, 30, { 1: 0, 2: 0 }));
  const clash = ev.find((e) => e.k === 'clash');
  assert.ok(clash, 'clash event');
  assert.equal(a.damage, 0);
  assert.equal(b.damage, 0);
  assert.ok(!ev.some((e) => e.k === 'hit'), 'no hits');
});

test('clash puts both in a short recoil, then both are free', () => {
  const { s, a, b } = duel();
  b.x = a.x + 70;
  a.facing = 1;
  b.facing = -1;
  step(s, { 1: B.LIGHT, 2: B.LIGHT });
  for (let i = 0; i < 30 && a.mode !== 'clash'; i++) step(s, { 1: 0, 2: 0 });
  assert.equal(a.mode, 'clash');
  assert.equal(b.mode, 'clash');
  run(s, 30, { 1: 0, 2: 0 });
  assert.equal(a.mode, 'idle');
  assert.equal(b.mode, 'idle');
});

test('no clash when hitting someone in the back: their swing goes the other way', () => {
  const { s, a, b } = duel();
  b.x = a.x + 45;
  a.facing = 1;
  b.facing = 1;
  const ev = run(s, 1, { 1: B.LIGHT, 2: B.LIGHT }).concat(run(s, 30, { 1: 0, 2: 0 }));
  assert.ok(!ev.some((e) => e.k === 'clash'));
  assert.ok(b.damage > 0, 'back hit lands');
});

/** Tap L for one frame and release; returns the landing lag it caused and the events. */
function tapParry(s: GameState, id: number) {
  step(s, { [id]: B.SHIELD });
  step(s, { [id]: 0 });
  const p = P(s, id);
  let mash = false;
  for (let i = 0; i < 30 && p.mode === 'parry'; i++) {
    step(s, { [id]: 0 });
    mash ||= s.events.some((e) => e.k === 'mash');
  }
  return { lag: p.mode === 'landing' ? p.timer : 0, mash };
}

test('anti-mash: a whiffed parry within 1 s of the last press recovers in 21 frames instead of 3', () => {
  const { s } = duel();
  const first = tapParry(s, 1);
  assert.equal(first.lag, 3);
  assert.equal(first.mash, false);
  run(s, 20);
  const second = tapParry(s, 1);
  assert.equal(second.lag, 21);
  assert.equal(second.mash, true);
  run(s, 70);
  assert.equal(tapParry(s, 1).lag, 3, 'deliberate reads a second apart are not punished');
});

test('anti-mash: a parry that lands never counts toward mashing', () => {
  const { s, b } = parryWith(2);
  run(s, 12, { 1: 0, 2: 0 });
  assert.equal(b.mode, 'idle');
  assert.equal(tapParry(s, 2).lag, 3);
});

test('holding guard is not a whiffed parry', () => {
  const { s } = duel();
  tapParry(s, 1);
  run(s, 10);
  run(s, 40, { 1: B.SHIELD }); // a held guard
  step(s, { 1: 0 });
  assert.equal(P(s, 1).timer, 5);
});

test('tap vs hold: a held L is a guard from the first frame, a tapped L is a parry that keeps its window', () => {
  const { s, a } = duel();
  step(s, { 1: B.SHIELD });
  assert.equal(a.mode, 'shield');
  run(s, 3, { 1: B.SHIELD });
  assert.equal(a.mode, 'shield', 'still guarding while held');
  step(s, { 1: 0 });
  assert.equal(a.mode, 'parry', 'let go inside the window: a tapped parry');
});

test('a tapped parry (released on the next frame) still parries a hit inside its window', () => {
  const { s, a, b } = duel();
  b.x = a.x + 45;
  a.facing = 1;
  b.facing = -1;
  step(s, { 1: B.LIGHT, 2: 0 });
  while (a.moveFrame < a.mvStartup - 6) step(s, { 1: 0, 2: 0 });
  step(s, { 1: 0, 2: B.SHIELD }); // the hit lands 6 frames after this press
  const ev = run(s, 10, { 1: 0, 2: 0 });
  assert.ok(ev.some((e) => e.k === 'parry'), 'parried after letting go');
  assert.equal(b.damage, 0);
});

test('a tapped parry has no guard behind it: a hit after the window lands', () => {
  const { s, a, b } = duel();
  b.x = a.x + 45;
  a.facing = 1;
  b.facing = -1;
  step(s, { 1: 0, 2: B.SHIELD }); // tapped far too early
  run(s, 12, { 1: 0, 2: 0 });
  step(s, { 1: B.LIGHT, 2: 0 });
  const ev = run(s, 30, { 1: 0, 2: 0 });
  assert.ok(!ev.some((e) => e.k === 'block' || e.k === 'parry'));
  assert.ok(b.damage > 0, 'whiffed tap gets hit');
});

test('riposte frame data matches the rig clips (riposte and riposteLow)', () => {
  const mv = moveByName('riposte');
  for (const clip of ['riposte', 'riposteLow']) {
    const f = DUELIST_FRAMES[clip];
    assert.deepEqual([mv.startup, mv.active, mv.recovery], [f.startup, f.active, f.recovery], clip);
  }
});

console.log(`\n${passed} parry tests passed`);
