// Solo vs crowd (Ethan, 8 Dec): parry chain stacks, the cleaving riposte, and the slower opening light.
// Run: npx tsx test/parryChain.test.ts
import assert from 'node:assert/strict';
import { createMatch, step, GameEvent, GameState, Player } from '../src/shared/sim';
import { B } from '../src/shared/input';
import { moveByName } from '../src/shared/moves';
import { PARRY_CHAIN_GAP, PARRY_CHAIN_MAX, PARRY_CHAIN_PERFECT, PARRY_CHAIN_RIPOSTE, PARRY_CHAIN_WINDOW } from '../src/shared/parryChain';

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

const SOLO = 2;
/** Fighter 2 (the solo player) between attackers 1 (left) and 3 (right), all Duelists. */
function crowd() {
  const s = createMatch([1, 2, 3].map((id) => ({ id, name: 'P' + id, arch: 'duelist' as const })));
  for (let i = 0; i < 5; i++) step(s, {});
  const [a, b, c] = s.players;
  b.x = a.x + 45;
  c.x = b.x + 45;
  a.facing = 1;
  c.facing = -1;
  b.facing = -1;
  return { s, a, b, c };
}

/** Inputs for one frame: anyone not named lets go of everything (the sim otherwise keeps the last mask). */
const keys = (pressed: Record<number, number> = {}) => ({ 1: 0, 2: 0, 3: 0, ...pressed });
const tick = (s: GameState, pressed?: Record<number, number>) => step(s, keys(pressed));

function run(s: GameState, frames: number, inputs: Record<number, number> = {}) {
  const ev: GameEvent[] = [];
  for (let i = 0; i < frames; i++) {
    tick(s, inputs);
    ev.push(...s.events);
  }
  return ev;
}

/** att jabs the solo fighter, who presses L `lead` frames before the first active frame and holds it briefly. */
function jabIntoParry(s: GameState, att: Player, lead = 2, onPress?: () => void) {
  tick(s, { [att.id]: B.LIGHT });
  while (att.moveFrame < att.mvStartup - lead) tick(s, {});
  onPress?.();
  const ev = run(s, lead + 2, { [SOLO]: B.SHIELD });
  run(s, 1, {}); // let go: a tap
  return ev.find((e) => e.k === 'parry') as Extract<GameEvent, { k: 'parry' }> | undefined;
}

function waitIdle(s: GameState, p: Player) {
  for (let i = 0; i < 120 && p.mode !== 'idle'; i++) tick(s, {});
}

test('back-to-back parries within the chain gap build stacks, capped at 3', () => {
  const { s, a, b, c } = crowd();
  const seen: number[] = [];
  for (const att of [a, c, a, c, a]) {
    waitIdle(s, att);
    assert.ok(jabIntoParry(s, att), 'parried');
    seen.push(b.parryChain);
  }
  assert.deepEqual(seen, [0, 1, 2, 3, PARRY_CHAIN_MAX]);
});

/**
 * Attacker 1 jabs at frame 0, attacker 3 jabs `offset` frames later. The solo fighter holds L for 3 frames starting
 * 2 frames before each hitbox (a perfect tap), unless `second` is false. Returns the frame's events and the cast.
 */
function doubleJab(offset: number, second = true) {
  const { s, a, b, c } = crowd();
  const ev: GameEvent[] = [];
  for (let f = 0; f < offset + 60; f++) {
    const press = (f >= 12 && f < 15) || (second && f >= offset + 12 && f < offset + 15);
    tick(s, { 1: f === 0 ? B.LIGHT : 0, 3: f === offset ? B.LIGHT : 0, [SOLO]: press ? B.SHIELD : 0 });
    ev.push(...s.events);
  }
  return { ev, a, b, c };
}

test('a second swing landing in the parry freeze is parried by a fresh L, and the chain grows', () => {
  // Before: the parry's 4 i-frames (held through its 8f hit-stop) let the second blade pass through, the second
  // press then met nothing, whiffed and broke the chain. Offsets 4-10 land inside that freeze.
  for (const offset of [4, 7, 10]) {
    const { ev, a, b } = doubleJab(offset);
    const parries = ev.filter((e) => e.k === 'parry' && e.v === SOLO);
    assert.equal(parries.length, 2, `offset ${offset}: both blades parried`);
    assert.equal(b.parryChain, 1, `offset ${offset}: the chain kept its stack (no whiff)`);
    assert.equal(b.damage, 0);
    assert.equal(a.damage, 0, `offset ${offset}: the parried light stops at the parrier, it doesn't carry on`);
    assert.ok(!ev.some((e) => e.k === 'mash'));
  }
});

test('without a fresh press the post-parry i-frames still just let a swing pass (no free parry)', () => {
  const { ev, b } = doubleJab(7, false);
  assert.equal(ev.filter((e) => e.k === 'parry' && e.v === SOLO).length, 1);
  assert.equal(b.damage, 0, 'the i-frames still protect');
});

test('the chain clears after the chain gap (1.5 s) with no parry', () => {
  const { s, b } = crowd();
  b.parryChain = 2;
  b.parryChainAt = s.frame;
  run(s, PARRY_CHAIN_GAP - 1);
  assert.equal(b.parryChain, 2, 'still alive just inside the gap');
  run(s, 3);
  assert.equal(b.parryChain, 0);
});

test('a hit taken clears the chain', () => {
  const { s, a, b } = crowd();
  b.parryChain = 3;
  b.parryChainAt = s.frame;
  tick(s, { 1: B.LIGHT });
  run(s, 20);
  assert.ok(b.damage > 0, 'got hit');
  assert.equal(b.parryChain, 0);
  void a;
});

test('a whiffed parry clears the chain (and the anti-mash rule still applies)', () => {
  const { s, b } = crowd();
  b.parryChain = 2;
  b.parryChainAt = s.frame;
  tick(s, { [SOLO]: B.SHIELD });
  run(s, 40);
  assert.equal(b.parryChain, 0);
});

test('each stack widens the parry window by 2 frames', () => {
  /** Longest gap (frames) between holding L and the jab's press that still ends in a parry, not a block. */
  const longest = (stacks: number) => {
    let best = -1;
    for (let gap = 0; gap < 30; gap++) {
      const { s, a, b } = crowd();
      tick(s, { [SOLO]: B.SHIELD });
      b.parryChain = stacks;
      b.parryChainAt = s.frame;
      run(s, gap, { [SOLO]: B.SHIELD });
      tick(s, { 1: B.LIGHT, [SOLO]: B.SHIELD });
      const ev = run(s, 20, { [SOLO]: B.SHIELD });
      void a;
      if (ev.some((e) => e.k === 'parry')) best = gap;
    }
    return best;
  };
  const none = longest(0);
  assert.ok(none >= 0, 'a parry is possible at all');
  assert.equal(longest(1) - none, PARRY_CHAIN_WINDOW);
  assert.equal(longest(3) - none, 3 * PARRY_CHAIN_WINDOW);
});

test('each stack widens the perfect window by 1 frame', () => {
  /** Earliest press (frames before the jab's hitbox) that still ends in a perfect parry. */
  const earliest = (stacks: number) => {
    let best = -1;
    for (let lead = 0; lead < 14; lead++) {
      const { s, a, b } = crowd();
      b.parryChain = stacks;
      b.parryChainAt = s.frame;
      if (jabIntoParry(s, a, lead)?.perfect) best = lead;
    }
    return best;
  };
  const none = earliest(0);
  assert.ok(none >= 0, 'a perfect parry is possible at all');
  assert.equal(earliest(3) - none, 3 * PARRY_CHAIN_PERFECT);
});

test('1v1: an attacker who swings again soon after being perfect-parried can still be chained', () => {
  // Before: 44f of stun and hit-stop plus a 14f jab left 2f of a 1 s window, so a 1v1 chain needed a frame-perfect
  // re-attack. Here the attacker waits a human 15 frames after recovering.
  const { s, a, b } = crowd();
  assert.ok(jabIntoParry(s, a)?.perfect, 'first parry perfect');
  waitIdle(s, a);
  run(s, 15);
  assert.ok(jabIntoParry(s, a), 'second parry');
  assert.equal(b.parryChain, 1);
});

test('an L tapped at the start of the recovery after a parry still comes out (it used to be dropped)', () => {
  const { s, a, b, c } = crowd();
  assert.equal(jabIntoParry(s, a, 10)?.perfect, false, 'late parry');
  for (let i = 0; i < 60 && b.mode !== 'landing'; i++) tick(s, {});
  assert.equal(b.mode, 'landing', 'in the guard-drop recovery');
  const ev = run(s, 1, { [SOLO]: B.SHIELD, 3: B.LIGHT }); // a one-frame tap, and a jab from the other side
  ev.push(...run(s, 30));
  assert.ok(ev.some((e) => e.k === 'parry' && e.v === SOLO && e.a === c.id), 'the tap parried the next jab');
  assert.equal(b.damage, 0);
  assert.equal(b.parryChain, 1, 'and the chain grew');
});

test('each stack takes 2 frames off the riposte startup', () => {
  const base = moveByName('riposte').startup;
  for (const stacks of [0, 1, 3]) {
    const { s, a, b } = crowd();
    assert.equal(jabIntoParry(s, a)?.perfect, true);
    b.parryChain = stacks;
    tick(s, { [SOLO]: B.LIGHT });
    for (let i = 0; i < 12 && b.mode !== 'attack'; i++) tick(s); // out of the parry's hit-stop
    assert.equal(b.move, 'riposte');
    assert.equal(b.mvStartup, base - stacks * PARRY_CHAIN_RIPOSTE, `${stacks} stacks`);
  }
});

test('the perfect-parry riposte cleaves: it hits every enemy in its arc', () => {
  const { s, a, b, c } = crowd();
  c.x = a.x - 15; // a second attacker stands in the arc just behind the one being parried
  c.facing = 1;
  assert.equal(jabIntoParry(s, a)?.perfect, true);
  tick(s, { [SOLO]: B.LIGHT });
  const ev = run(s, 60);
  const hit = new Set(ev.filter((e) => e.k === 'hit' && e.a === SOLO && e.riposte).map((e) => (e as { v: number }).v));
  assert.ok(hit.has(a.id) && hit.has(c.id), `riposte hit ${[...hit].join(',')}`);
});

test('the opening light hits at f14, its follow-up at f11', () => {
  const { s, a } = crowd();
  tick(s, { 1: B.LIGHT });
  assert.equal(a.move, 'jab');
  assert.equal(a.mvStartup, 14);
  while (a.moveFrame < 15) tick(s, {});
  tick(s, { 1: B.LIGHT });
  while (a.move === 'jab') tick(s, {});
  assert.equal(a.move, 'sideLight');
  assert.equal(a.mvStartup, 11 - 2, 'the link trims its windup as before');
});

console.log(`\n${passed} parry chain tests passed`);
