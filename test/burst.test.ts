// Hit-stun cap and burst-out: nobody stays in hit-stun more than STUN_CAP frames in a row.
// Run: npx tsx test/burst.test.ts
import assert from 'node:assert/strict';
import { createMatch, step, GameEvent, GameState } from '../src/shared/sim';
import { BURST_IFRAMES, BURST_RADIUS, STUN_CAP, STUN_RESET } from '../src/shared/burst';
import { DEFAULT_CONFIG } from '../src/shared/config';

let passed = 0;
function test(name: string, fn: () => void) {
  try { fn(); passed++; console.log('  ok  ' + name); } catch (e) { console.error('FAIL  ' + name); throw e; }
}
const P = (s: GameState, id: number) => s.players.find((p) => p.id === id)!;
function run(s: GameState, frames: number) {
  const ev: GameEvent[] = [];
  for (let i = 0; i < frames; i++) { step(s, { 1: 0, 2: 0, 3: 0 }); ev.push(...s.events); }
  return ev;
}
/** Three Duelists on the floor: 1 is the victim, 2 stands next to them, 3 is far away. */
function match() {
  const s = createMatch([1, 2, 3].map((id) => ({ id, name: 'P' + id, arch: 'duelist' as const })), { ...DEFAULT_CONFIG, startingLives: 9, maxLives: 9, suddenDeathSeconds: 0 });
  run(s, 5);
  const v = P(s, 1), near = P(s, 2), far = P(s, 3);
  near.x = v.x + 60;
  far.x = v.x + BURST_RADIUS + 200;
  return s;
}
/** Keeps the victim in hit-stun, as a chain of hits would, for `frames` frames. */
function stunLock(s: GameState, frames: number) {
  const v = P(s, 1);
  const ev: GameEvent[] = [];
  for (let i = 0; i < frames; i++) {
    if (v.mode !== 'hitstun' && v.invuln > 0) break;
    v.mode = 'hitstun';
    v.timer = Math.max(v.timer, 20);
    ev.push(...run(s, 1));
  }
  return ev;
}

test('a stun chain bursts out at the cap, with i-frames, and pushes only nearby fighters', () => {
  const s = match();
  const v = P(s, 1), near = P(s, 2), far = P(s, 3);
  const ev = stunLock(s, STUN_CAP + 30);
  const b = ev.filter((e) => e.k === 'burst');
  assert.equal(b.length, 1, 'one burst');
  assert.notEqual(v.mode, 'hitstun');
  assert.ok(v.invuln > 0 && v.invuln <= BURST_IFRAMES, 'burster is briefly invulnerable');
  assert.equal(near.mode, 'hitstun', 'nearby fighter reels');
  assert.ok(near.vx > 0, 'pushed away from the burster');
  assert.equal(far.mode, 'idle', 'fighters out of reach are untouched');
  assert.equal(v.damage, 0);
  assert.equal(near.damage, 0, 'the burst does no damage');
});

test('the burst comes at exactly STUN_CAP frames of continuous hit-stun', () => {
  const s = match();
  const ev: GameEvent[] = [];
  let at = -1;
  for (let i = 1; i <= STUN_CAP + 5 && at < 0; i++) {
    const got = stunLock(s, 1);
    ev.push(...got);
    if (got.some((e) => e.k === 'burst')) at = i;
  }
  assert.equal(at, STUN_CAP);
});

test('separate stuns with a real escape in between never burst', () => {
  const s = match();
  const v = P(s, 1);
  const ev: GameEvent[] = [];
  for (let k = 0; k < 4; k++) {
    ev.push(...stunLock(s, STUN_CAP - 10));
    v.mode = 'idle';
    v.timer = 0;
    ev.push(...run(s, STUN_RESET));
  }
  assert.equal(ev.filter((e) => e.k === 'burst').length, 0);
});

test('a short gap between hits does not reset the count', () => {
  const s = match();
  const v = P(s, 1);
  const ev = stunLock(s, STUN_CAP - 10);
  v.mode = 'idle';
  ev.push(...run(s, STUN_RESET - 5));
  ev.push(...stunLock(s, 12));
  assert.equal(ev.filter((e) => e.k === 'burst').length, 1);
});

test('fighters who are dodging or respawning are not pushed', () => {
  const s = match();
  const near = P(s, 2);
  near.invuln = 200;
  stunLock(s, STUN_CAP + 1);
  assert.notEqual(near.mode, 'hitstun');
  assert.equal(near.vx, 0);
});

console.log(`burst: ${passed} passed`);
