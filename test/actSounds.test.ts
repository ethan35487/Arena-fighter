// Sound events: the sim emits an 'act' event on the exact frame of a swing, jump, dash, landing, footstep,
// feint and body impact, and the audio mix turns them (and combo chains) into cues.
// Run: npx tsx test/actSounds.test.ts
import assert from 'node:assert/strict';
import { createMatch, step, GameEvent, GameState } from '../src/shared/sim';
import { B } from '../src/shared/input';
import { cueFor, ComboPitch, scrapeCue, COMBO_GAP, COMBO_MAX_HITS, OTHERS_SWING_GAIN } from '../src/client/audioMix';

function test(name: string, fn: () => void) {
  try {
    fn();
    console.log('  ok  ' + name);
  } catch (e) {
    console.error('FAIL  ' + name);
    throw e;
  }
}

function duo(): GameState {
  const s = createMatch([
    { id: 1, name: 'A', arch: 'duelist' },
    { id: 2, name: 'B', arch: 'duelist' },
  ]);
  for (let i = 0; i < 5; i++) step(s, {});
  s.players[1].x = s.players[0].x + 400;
  return s;
}
function acts(s: GameState, a: number, frames: number, who = 1) {
  const out: { act: string; frame: number; soft?: true }[] = [];
  for (let i = 0; i < frames; i++) {
    step(s, { 1: a, 2: 0 });
    for (const e of s.events) if (e.k === 'act' && e.id === who) out.push({ act: e.act, frame: i, soft: e.soft });
  }
  return out;
}

test('a light swing emits one swing on its last windup frame, a heavy emits heavySwing', () => {
  const s = duo();
  const p = s.players[0];
  let swingFrame = -1;
  let startup = 0;
  for (let i = 0; i < 40; i++) {
    step(s, { 1: i === 0 ? B.LIGHT : 0, 2: 0 });
    if (p.mode === 'attack' && !startup) startup = p.mvStartup;
    for (const e of s.events) if (e.k === 'act' && e.act === 'swing') { assert.equal(swingFrame, -1); swingFrame = p.moveFrame; }
  }
  assert.equal(swingFrame, startup, 'whoosh lands as the hitbox opens');
  const h = duo();
  assert.ok(acts(h, B.HEAVY, 60).some((a) => a.act === 'heavySwing'));
});
test('jumping and landing each emit once, dashing emits a dash', () => {
  const s = duo();
  const list = acts(s, B.JUMP, 90).map((a) => a.act);
  assert.equal(list.filter((a) => a === 'jump').length, 1);
  assert.ok(list.includes('land'));
  const d = duo();
  assert.equal(acts(d, B.DASH, 3).filter((a) => a.act === 'dash').length, 1);
});
test('running makes footsteps, standing still does not', () => {
  const s = duo();
  assert.ok(acts(s, B.RIGHT, 80).filter((a) => a.act === 'step').length >= 3);
  const idle = duo();
  assert.equal(acts(idle, 0, 80).filter((a) => a.act === 'step').length, 0);
});
test('others hear your swings faintly but never your footwork', () => {
  const swing: GameEvent = { k: 'act', id: 3, act: 'swing', x: 0, y: 0 };
  const jump: GameEvent = { k: 'act', id: 3, act: 'jump', x: 0, y: 0 };
  assert.equal(cueFor(swing, 1)?.gain, OTHERS_SWING_GAIN);
  assert.equal(cueFor(jump, 1), null);
  assert.ok(cueFor(jump, 3));
  assert.ok(cueFor(jump, -1), 'spectators and training hear all');
  assert.equal(cueFor({ k: 'act', id: 1, act: 'step', x: 0, y: 0, soft: true }, 1)?.id, 'stepSoft');
});
test('a clash and a riposte get their own cues', () => {
  assert.equal(cueFor({ k: 'clash', a: 1, v: 2, x: 0, y: 0 }, 1)?.id, 'clash');
  assert.equal(cueFor({ k: 'hit', a: 1, v: 2, dmg: 5, x: 0, y: 0, kb: 5, riposte: true }, 1)?.id, 'riposteHit');
});
test('combo pitch rises per hit, caps, and resets after a gap or for another attacker', () => {
  const c = new ComboPitch();
  const p0 = c.hit(1, 0);
  const p1 = c.hit(1, 0.3);
  const p2 = c.hit(1, 0.6);
  assert.equal(p0, 1);
  assert.ok(p1 > p0 && p2 > p1);
  let t = 0.6;
  let last = p2;
  for (let i = 0; i < COMBO_MAX_HITS + 3; i++) last = c.hit(1, (t += 0.3));
  assert.equal(c.hit(1, (t += 0.3)), last, 'capped');
  assert.equal(c.hit(1, t + COMBO_GAP + 0.5), 1, 'reset after the chain drops');
  assert.equal(c.hit(2, t), 1, 'other attackers keep their own chain');
});
test('hit cues carry the attacker; blade scrape is heard only by its owner or a spectator', () => {
  assert.equal(cueFor({ k: 'hit', a: 4, v: 2, dmg: 5, x: 0, y: 0, kb: 5 }, 1)?.by, 4);
  assert.ok(scrapeCue(1, 1));
  assert.equal(scrapeCue(2, 1), null);
  assert.ok(scrapeCue(2, -1));
});
console.log('actSounds: all passed');
