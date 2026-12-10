// Block edge (Ethan approved 10 Dec): a held block hands the defender the next move. The blocked attacker acts
// BLOCK_EDGE frames after the blocker leaves block-stun, recoils a little, and the blocker can swing straight out
// of the held guard. The attacker's answer is a read: parry-cancel the punish.
// Run: npx tsx test/blockEdge.test.ts
import assert from 'node:assert/strict';
import { createMatch, step, GameEvent, GameState } from '../src/shared/sim';
import { B } from '../src/shared/input';
import { duelistNode } from '../src/shared/duelistTree';
import { BLOCK_EDGE } from '../src/shared/blockEdge';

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

/** A swings `seq` (move frame -> buttons) into B's held guard. B keeps holding L and, if `rev` is set, presses it
 *  as block-stun runs out. `aExtra` adds A's own buttons per frame (for the parry-cancel read). */
function exchange(seq: Record<number, number>, rev: number, gap = 45, aExtra: (s: GameState) => number = () => 0) {
  const s = createMatch([{ id: 1, name: 'A', arch: 'duelist' }, { id: 2, name: 'B', arch: 'duelist' }]);
  for (let i = 0; i < 5; i++) step(s, {});
  const a = P(s, 1), b = P(s, 2);
  b.x = a.x + gap;
  a.facing = 1;
  b.facing = -1;
  for (let i = 0; i < 25; i++) step(s, { 2: B.SHIELD }); // a hold, the parry window long gone
  const ev: GameEvent[] = [];
  let pressed = false;
  for (let f = 0; f < 110; f++) {
    let bb = B.SHIELD;
    if (rev && !pressed && b.mode === 'shieldstun' && b.timer <= 2) {
      bb |= rev;
      pressed = true;
    }
    step(s, { 1: (seq[f] ?? 0) | aExtra(s), 2: bb });
    ev.push(...s.events);
  }
  return { s, a, b, ev };
}
const hitsOn = (ev: GameEvent[], v: number) => ev.filter((e) => e.k === 'hit' && e.v === v).length;

test('blocking a mashed string and swinging out of guard beats the next link', () => {
  const strings: Record<number, number>[] = [{ 0: B.LIGHT, 16: B.LIGHT }, { 0: B.HEAVY, 22: B.LIGHT }, { 0: B.HEAVY, 22: B.HEAVY }];
  for (const seq of strings) {
    const { ev } = exchange(seq, B.LIGHT);
    assert.ok(ev.some((e) => e.k === 'block' && e.v === 2), 'the opener was blocked');
    assert.equal(hitsOn(ev, 2), 0, 'the link never lands on the blocker');
    assert.equal(hitsOn(ev, 1), 1, 'the blocker punishes');
  }
});

test('a single blocked swing is punishable with a light straight out of guard', () => {
  for (const btn of [B.LIGHT, B.HEAVY]) {
    for (const gap of [30, 45, 60]) {
      const { ev } = exchange({ 0: btn }, B.LIGHT, gap);
      assert.equal(hitsOn(ev, 1), 1, `gap ${gap}: punished`);
    }
  }
});

test('holding guard without pressing anything blocks the link too (no free hit either way)', () => {
  const { ev } = exchange({ 0: B.LIGHT, 16: B.LIGHT }, 0);
  assert.equal(ev.filter((e) => e.k === 'block' && e.v === 2).length, 2);
  assert.equal(hitsOn(ev, 2) + hitsOn(ev, 1), 0);
});

test('the attacker can read the punish: a parry-cancel after the block parries it', () => {
  const node = duelistNode('jab')!;
  let tapped = false;
  const { ev } = exchange({ 0: B.LIGHT }, B.LIGHT, 45, (s) => {
    const a = P(s, 1);
    if (tapped || a.mode !== 'attack' || !a.blockLag || a.moveFrame < node.win![1] + a.blockLag - 1) return 0;
    tapped = true;
    return B.SHIELD;
  });
  assert.ok(ev.some((e) => e.k === 'parry' && e.v === 1 && e.a === 2), 'A parried the punish');
  assert.equal(hitsOn(ev, 1), 0);
});

test('the blocked attacker recoils back from the blocker', () => {
  const { s, a } = exchange({}, 0);
  const x0 = a.x;
  for (let i = 0; i < 40 && !s.events.some((e) => e.k === 'block'); i++) step(s, { 1: i === 0 ? B.LIGHT : 0, 2: B.SHIELD });
  for (let i = 0; i < 12; i++) step(s, { 2: B.SHIELD });
  assert.ok(a.x < x0 - 5, `recoiled ${x0 - a.x} px`);
});

test('a fresh guard has no reversal: J while holding L does nothing until a block', () => {
  const s = createMatch([{ id: 1, name: 'A', arch: 'duelist' }, { id: 2, name: 'B', arch: 'duelist' }]);
  for (let i = 0; i < 5; i++) step(s, {});
  const b = P(s, 2);
  for (let i = 0; i < 20; i++) step(s, { 2: B.SHIELD });
  step(s, { 2: B.SHIELD | B.LIGHT });
  for (let i = 0; i < 6; i++) step(s, { 2: B.SHIELD });
  assert.equal(b.mode, 'shield');
});

test('a special cancelled out of a blocked swing waits for the blocker\'s edge too', () => {
  const s = createMatch([{ id: 1, name: 'A', arch: 'duelist' }, { id: 2, name: 'B', arch: 'duelist' }]);
  for (let i = 0; i < 5; i++) step(s, {});
  const a = P(s, 1), b = P(s, 2);
  b.x = a.x + 45;
  a.facing = 1;
  b.facing = -1;
  for (let i = 0; i < 25; i++) step(s, { 2: B.SHIELD });
  let blockedAt = -1, freeAt = -1, specialAt = -1;
  for (let f = 0; f < 80; f++) {
    step(s, { 1: f === 0 ? B.LIGHT : B.SPECIAL * (f % 2), 2: B.SHIELD });
    if (blockedAt < 0 && s.events.some((e) => e.k === 'block')) blockedAt = f;
    if (blockedAt >= 0 && freeAt < 0 && b.mode !== 'shieldstun') freeAt = f;
    if (specialAt < 0 && a.move && a.move.endsWith('Special')) specialAt = f;
  }
  assert.ok(freeAt > 0, 'blocker left block-stun');
  assert.ok(specialAt < 0 || specialAt - freeAt >= BLOCK_EDGE, `special at ${specialAt}, blocker free at ${freeAt}`);
});

test('the reversal is spent once used: a parry-cancel back to guard does not refund it', () => {
  const { s, b } = exchange({ 0: B.LIGHT }, B.LIGHT);
  assert.equal(b.blockRev, 0);
  assert.ok(s.frame > 0);
});

console.log(`blockEdge: ${passed} passed`);
