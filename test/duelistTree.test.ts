// The Duelist combo tree: the sim table must match the rig clips, and strings must play out.
// Run: npx tsx test/duelistTree.test.ts
import assert from 'node:assert/strict';
import { DUELIST_TREE } from '../src/shared/duelistTree';
import { DUELIST_CLIPS } from '../src/fighters/duelist';
import { clipEvents } from '../src/rig/core';
import { createMatch, step, GameState } from '../src/shared/sim';
import { B } from '../src/shared/input';
import { STAGE } from '../src/shared/stage';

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

const fr = (sec: number) => Math.round(sec * 60);
/** Sim route targets by rig clip, so the sim's routes can be compared with the rig's. */
const CLIP_OF: Record<string, string> = Object.fromEntries(Object.entries(DUELIST_TREE).map(([k, n]) => [k, n.clip]));
CLIP_OF.finisher = 'l3';

test('sim frame data matches the rig clips (re-sync duelistTree.ts if this fails)', () => {
  for (const [name, n] of Object.entries(DUELIST_TREE)) {
    const c = DUELIST_CLIPS[n.clip];
    assert.ok(c?.hitbox, `${name}: rig clip ${n.clip} with a hitbox`);
    const [a, b] = c.hitbox!.window;
    assert.deepEqual(n.f, [fr(a), fr(b) - fr(a), fr(c.duration) - fr(b)], `${name} (${n.clip}) frames`);
    assert.equal(n.stun, fr(c.hit?.stun ?? 0), `${name} stun`);
    if (n.win) {
      const e = clipEvents(c);
      assert.deepEqual(n.win, [fr(e.ComboWindowOpen), Math.ceil(e.ComboCancel * 60 - 1e-6), fr(e.ComboWindowClose)], `${name} window`);
    }
  }
});

test('sim routes match the rig routes, and depth-3 moves end the string', () => {
  for (const name of ['jab', 'sideLight', 'upHeavy', 'sideHeavy', 'hl', 'hh', 'ghostStep', 'dashThrust']) {
    const n = DUELIST_TREE[name];
    const r = DUELIST_CLIPS[n.clip].routes!;
    assert.equal(CLIP_OF[n.routes!.light!], r.light, `${name} light route`);
    assert.equal(CLIP_OF[n.routes!.heavy!], r.heavy, `${name} heavy route`);
  }
  for (const [name, n] of Object.entries(DUELIST_TREE)) {
    if (n.ends) assert.ok(!n.routes && !DUELIST_CLIPS[n.clip].routes, `${name} has no routes`);
  }
});

/** Play a string of L/H on a lone Duelist, pressing each next key as the current move's combo window opens. */
function string(keys: string): string[] {
  const s: GameState = createMatch([{ id: 1, name: 'A', arch: 'duelist' }]);
  for (let i = 0; i < 5; i++) step(s, {});
  const p = s.players[0];
  const seen: string[] = [];
  let next = 0;
  let pressedFor = '';
  for (let f = 0; f < 300; f++) {
    let press = 0;
    const k = keys[next];
    const n = p.move ? DUELIST_TREE[p.move] : undefined;
    if (k && (next === 0 ? f === 0 : p.mode === 'attack' && pressedFor !== p.move && n?.win && p.moveFrame >= n.win[0] + (p.mvStartup - n.f[0]))) {
      press = k === 'L' ? B.LIGHT : B.HEAVY;
      pressedFor = p.move ?? '';
      next++;
    }
    step(s, { 1: press });
    if (p.mode === 'attack' && p.move && seen[seen.length - 1] !== p.move) seen.push(p.move);
  }
  return seen;
}

test('every string in the tree comes out, on whiff', () => {
  const want: Record<string, string[]> = {
    L: ['jab'], LL: ['jab', 'sideLight'], LLL: ['jab', 'sideLight', 'finisher'], LLH: ['jab', 'sideLight', 'downHeavy'],
    LH: ['jab', 'upHeavy'], LHL: ['jab', 'upHeavy', 'lhl'], LHH: ['jab', 'upHeavy', 'lhh'],
    H: ['sideHeavy'], HL: ['sideHeavy', 'hl'], HLL: ['sideHeavy', 'hl', 'hll'], HLH: ['sideHeavy', 'hl', 'hlh'],
    HH: ['sideHeavy', 'hh'], HHL: ['sideHeavy', 'hh', 'hhl'], HHH: ['sideHeavy', 'hh', 'hhh'],
  };
  for (const [keys, moves] of Object.entries(want)) {
    assert.deepEqual(string(keys), moves, keys);
  }
});

test('depth-3 moves end the string: a press during one does not cancel it', () => {
  const s = createMatch([{ id: 1, name: 'A', arch: 'duelist' }]);
  for (let i = 0; i < 5; i++) step(s, {});
  const p = s.players[0];
  for (let f = 0; f < 200 && p.move !== 'finisher'; f++) step(s, { 1: f % 6 === 0 ? B.LIGHT : 0 });
  assert.equal(p.move, 'finisher');
  let frames = 0;
  while (p.move === 'finisher') {
    step(s, { 1: p.moveFrame === 14 ? B.LIGHT : 0 });
    frames++;
  }
  assert.ok(frames >= 30, `finisher played out (${frames} frames)`);
});

test('a route comes out at the cancel frame, with the link trimmed off its windup', () => {
  const s = createMatch([{ id: 1, name: 'A', arch: 'duelist' }]);
  for (let i = 0; i < 5; i++) step(s, {});
  const p = s.players[0];
  step(s, { 1: B.LIGHT });
  step(s, { 1: 0 });
  while (p.moveFrame < 12) step(s, { 1: 0 });
  step(s, { 1: B.LIGHT }); // inside l1's window (12..24), queued until frame 15
  while (p.move === 'jab') step(s, { 1: 0 });
  assert.equal(p.move, 'sideLight');
  assert.equal(p.mvStartup, 11 - 2);
});

test('string hits hold the target for the rig stun at low damage', () => {
  const s = createMatch([{ id: 1, name: 'A', arch: 'duelist' }, { id: 2, name: 'B', arch: 'brawler' }]);
  for (let i = 0; i < 5; i++) step(s, {});
  const [a, b] = s.players;
  b.x = a.x + 40;
  a.facing = 1;
  step(s, { 1: B.LIGHT, 2: 0 });
  let stun = 0;
  for (let f = 0; f < 30 && !stun; f++) {
    step(s, { 1: 0, 2: 0 });
    if (b.mode === 'hitstun') stun = b.timer;
  }
  assert.ok(stun >= 17, `stun ${stun}`);
});

/** Start a jab, then press and hold L from sim frame `at` of the jab; returns the mode right after. */
function parryAt(move: 'jab' | 'finisher', at: number) {
  const s = createMatch([{ id: 1, name: 'A', arch: 'duelist' }]);
  for (let i = 0; i < 5; i++) step(s, {});
  const p = s.players[0];
  if (move === 'jab') step(s, { 1: B.LIGHT });
  else for (let f = 0; f < 200 && p.move !== 'finisher'; f++) step(s, { 1: f % 6 === 0 ? B.LIGHT : 0 });
  while (p.moveFrame < at - 1) step(s, { 1: 0 });
  step(s, { 1: B.SHIELD });
  return { mode: p.mode, frame: p.moveFrame };
}

test('parry-cancel: feint before the hitbox, commit through active, cancel again in recovery', () => {
  assert.equal(parryAt('jab', 5).mode, 'shield', 'feint during the windup');
  assert.equal(parryAt('jab', 14).mode, 'shield', 'last windup frame');
  assert.equal(parryAt('jab', 16).mode, 'attack', 'active frames commit');
  assert.equal(parryAt('jab', 17).mode, 'attack', 'before ComboCancel (18)');
  assert.equal(parryAt('jab', 18).mode, 'shield', 'from ComboCancel');
  // string ender (no combo window): from 4 frames after the hitbox ends (12 + 5 + 4 = 21)
  assert.equal(parryAt('finisher', 19).mode, 'attack');
  assert.equal(parryAt('finisher', 21).mode, 'shield');
});

test('parry-cancel beats a queued route, and air attacks cannot be cancelled', () => {
  const s = createMatch([{ id: 1, name: 'A', arch: 'duelist' }]);
  for (let i = 0; i < 5; i++) step(s, {});
  const p = s.players[0];
  step(s, { 1: B.LIGHT });
  while (p.moveFrame < 15) step(s, { 1: 0 });
  step(s, { 1: B.LIGHT }); // queue l2
  while (p.moveFrame < 17) step(s, { 1: 0 });
  step(s, { 1: B.SHIELD }); // frame 18: cancel frame, parry and route land together
  assert.equal(p.mode, 'shield');

  const a = createMatch([{ id: 1, name: 'A', arch: 'duelist' }]);
  for (let i = 0; i < 5; i++) step(a, {});
  const q = a.players[0];
  step(a, { 1: B.JUMP });
  for (let i = 0; i < 8; i++) step(a, { 1: B.JUMP });
  step(a, { 1: B.LIGHT });
  step(a, { 1: B.SHIELD });
  assert.equal(q.mode, 'attack', 'aerial keeps going');
});

const RUN = 6; // sim RUN_SPEED in px/frame (360 px/s since 2026-12-08)

test('lights move with you: up to 70% of run speed, steered, either way', () => {
  const run = (attack: number) => {
    const s = createMatch([{ id: 1, name: 'A', arch: 'duelist' }]);
    for (let i = 0; i < 5; i++) step(s, {});
    const p = s.players[0];
    for (let i = 0; i < 30; i++) step(s, { 1: B.RIGHT });
    step(s, { 1: attack });
    return { p, s };
  };
  const { p, s } = run(B.LIGHT | B.RIGHT);
  assert.equal(p.mode, 'attack');
  assert.ok(p.vx > RUN * 0.6 && p.vx <= RUN * 0.7 + 1e-9, `light keeps ~70% (${p.vx})`);
  const x0 = p.x;
  for (let i = 0; i < 10; i++) step(s, { 1: B.RIGHT });
  assert.equal(p.mode, 'attack');
  assert.ok(p.x - x0 > 10 * RUN * 0.6, `still travelling mid-swing (${p.x - x0} px)`);
  // steer backwards mid-swing: the body reverses, the blade keeps facing
  for (let i = 0; i < 8; i++) step(s, { 1: B.LEFT });
  assert.equal(p.facing, 1, 'facing stays locked through the swing');
  assert.ok(p.vx < 0, `A steers the light backwards (${p.vx})`);
  // letting go stops without a plant
  const back = run(B.LIGHT | B.LEFT).p;
  assert.equal(back.facing, -1, 'held direction sets facing on the press');
  assert.ok(back.vx > 0 && back.vx <= RUN * 0.7 + 1e-9, 'a light swung the other way keeps moving (backing off)');
});

test('a light on the move stops at the ledge instead of carrying you off', () => {
  const s = createMatch([{ id: 1, name: 'A', arch: 'duelist' }]);
  for (let i = 0; i < 5; i++) step(s, {});
  const p = s.players[0];
  while (p.x < STAGE.platforms[0].x2 - 100) step(s, { 1: B.RIGHT });
  step(s, { 1: B.LIGHT | B.RIGHT });
  for (let i = 0; i < 25; i++) step(s, { 1: B.RIGHT });
  assert.ok(p.grounded && p.x <= STAGE.platforms[0].x2, `still on the stage (${p.x})`);
});

test('a held direction on the next light turns the string', () => {
  const s = createMatch([{ id: 1, name: 'A', arch: 'duelist' }]);
  for (let i = 0; i < 5; i++) step(s, {});
  const p = s.players[0];
  step(s, { 1: B.LIGHT | B.RIGHT });
  assert.equal(p.facing, 1);
  while (p.moveFrame < 13) step(s, { 1: B.LEFT });
  step(s, { 1: B.LIGHT | B.LEFT }); // queued inside the window
  while (p.move === 'jab') step(s, { 1: B.LEFT });
  assert.equal(p.move, 'sideLight');
  assert.equal(p.facing, -1, 'the link turned toward the held direction');
});

test('heavies commit: 40% carry along the swing, glide, then lunge into the strike', () => {
  const run = (attack: number, runFrames: number) => {
    const s = createMatch([{ id: 1, name: 'A', arch: 'duelist' }]);
    for (let i = 0; i < 5; i++) step(s, {});
    const p = s.players[0];
    for (let i = 0; i < runFrames; i++) step(s, { 1: B.RIGHT });
    step(s, { 1: attack });
    return { p, s };
  };
  const { p, s } = run(B.HEAVY | B.RIGHT, 30);
  assert.ok(p.vx > 0 && p.vx <= RUN * 0.4 + 1e-9, `heavy keeps at most 40% (${p.vx})`);
  assert.ok(p.lunge > 30, `carried speed becomes a lunge (${p.lunge} px)`);
  const x0 = p.x;
  while (p.moveFrame < p.mvStartup - 2) step(s, { 1: B.LEFT });
  assert.equal(p.facing, 1, 'facing locked');
  const xWind = p.x;
  assert.ok(xWind - x0 > 15, `glides through the windup (${xWind - x0} px)`);
  while (p.moveFrame < p.mvStartup + p.mvActive) step(s, {});
  assert.ok(p.x - xWind > p.lunge * 0.9, `lunge lands over the strike (${p.x - xWind} px)`);
  const standing = run(B.HEAVY, 0).p;
  assert.equal(standing.lunge, 0, 'a standing heavy has no lunge');
  const back = run(B.HEAVY | B.LEFT, 30).p;
  assert.equal(back.vx, 0, 'momentum against a heavy is dropped');
  assert.equal(back.lunge, 0);
  // dash attacks keep their speed
  const d = createMatch([{ id: 1, name: 'A', arch: 'duelist' }]);
  for (let i = 0; i < 5; i++) step(d, {});
  step(d, { 1: B.DASH | B.RIGHT });
  for (let i = 0; i < 3; i++) step(d, { 1: B.RIGHT });
  step(d, { 1: B.HEAVY | B.RIGHT });
  assert.ok(Math.abs(d.players[0].vx) > RUN * 0.4, `dash attack keeps speed (${d.players[0].vx})`);
});

console.log(`\n${passed} combo tree tests passed`);
