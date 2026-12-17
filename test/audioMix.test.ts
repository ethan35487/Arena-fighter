// Combat sound mixing: event -> cue mapping, own-fight priority and the crowd voice cap.
// Run: npx tsx test/audioMix.test.ts
import assert from 'node:assert/strict';
import { cueFor, ENDER_CUE, VoiceLimiter, HEAVY_DMG, OTHERS_GAIN, SPECTATOR_GAIN, MAX_VOICES, MAX_OTHER_VOICES, OTHER_REPEAT_GAP } from '../src/client/audioMix';
import type { GameEvent } from '../src/shared/sim';

function test(name: string, fn: () => void) {
  try {
    fn();
    console.log('  ok  ' + name);
  } catch (e) {
    console.error('FAIL  ' + name);
    throw e;
  }
}
const hit = (a: number, v: number, dmg: number): GameEvent => ({ k: 'hit', a, v, dmg, x: 0, y: 0, kb: 10 });

test('light and heavy hits pick different cues', () => {
  assert.equal(cueFor(hit(1, 2, HEAVY_DMG - 1), 1)?.id, 'lightHit');
  assert.equal(cueFor(hit(1, 2, HEAVY_DMG), 1)?.id, 'heavyHit');
});
test('every combo ender has its own hit cue, and a blocked guard crush its own block cue', () => {
  const ids = new Set(Object.values(ENDER_CUE));
  assert.equal(ids.size, Object.keys(ENDER_CUE).length, 'one cue per job');
  for (const kind of Object.keys(ENDER_CUE) as (keyof typeof ENDER_CUE)[]) {
    assert.equal(cueFor({ ...hit(1, 2, 3), ender: kind } as GameEvent, 1)?.id, ENDER_CUE[kind]);
  }
  assert.equal(cueFor({ k: 'block', a: 1, v: 2, x: 0, y: 0, crush: true }, 1)?.id, 'enderCrush');
});
test('parry, perfect parry, guard break, burst and KO each map', () => {
  assert.equal(cueFor({ k: 'parry', a: 1, v: 2, x: 0, y: 0, perfect: false }, 1)?.id, 'parry');
  assert.equal(cueFor({ k: 'parry', a: 1, v: 2, x: 0, y: 0, perfect: true }, 1)?.id, 'perfectParry');
  assert.equal(cueFor({ k: 'block', a: 1, v: 2, x: 0, y: 0 }, 1)?.id, 'block');
  assert.equal(cueFor({ k: 'guardbreak', a: 1, v: 2, x: 0, y: 0 }, 1)?.id, 'guardBreak');
  assert.equal(cueFor({ k: 'burst', v: 1, x: 0, y: 0, r: 220 }, 1)?.id, 'burst');
  assert.equal(cueFor({ k: 'kill', killer: 1, victim: 2, x: 0, y: 0, lifeGained: false }, 1)?.id, 'ko');
  assert.equal(cueFor({ k: 'selfdestruct', victim: 1, x: 0, y: 0 }, 1)?.id, 'ko');
  assert.equal(cueFor({ k: 'mash', v: 1 }, 1), null);
});
test('your own fights are loudest, others quiet, spectators in between', () => {
  const mine = cueFor(hit(1, 2, 5), 1)!;
  const theirs = cueFor(hit(3, 4, 5), 1)!;
  const spec = cueFor(hit(3, 4, 5), -1)!;
  assert.equal(mine.gain, 1);
  assert.ok(mine.own && !theirs.own);
  assert.equal(theirs.gain, OTHERS_GAIN);
  assert.equal(spec.gain, SPECTATOR_GAIN);
  assert.ok(theirs.gain < spec.gain && spec.gain < mine.gain);
});
test("a bystander's KO is quieter than yours but still audible", () => {
  const other = cueFor({ k: 'kill', killer: 3, victim: 4, x: 0, y: 0, lifeGained: false }, 1)!;
  assert.ok(other.gain > OTHERS_GAIN && other.gain < 1);
});
test('other players share a small voice pool', () => {
  const lim = new VoiceLimiter();
  const cues = ['lightHit', 'heavyHit', 'block', 'parry', 'perfectParry', 'ko'] as const;
  let played = 0;
  for (const id of cues) if (lim.admit({ id, gain: OTHERS_GAIN, own: false }, 0)) played++;
  assert.equal(played, MAX_OTHER_VOICES);
});
test('quiet repeats of the same cue are dropped, then allowed after the gap', () => {
  const lim = new VoiceLimiter();
  assert.ok(lim.admit({ id: 'lightHit', gain: OTHERS_GAIN, own: false }, 0));
  assert.ok(!lim.admit({ id: 'lightHit', gain: OTHERS_GAIN, own: false }, OTHER_REPEAT_GAP / 2));
  assert.ok(lim.admit({ id: 'lightHit', gain: OTHERS_GAIN, own: false }, OTHER_REPEAT_GAP + 0.2));
});
test('your own sounds are never blocked by bystanders and total stays capped', () => {
  const lim = new VoiceLimiter();
  for (let i = 0; i < MAX_OTHER_VOICES; i++) lim.admit({ id: (['block', 'parry', 'ko'] as const)[i], gain: OTHERS_GAIN, own: false }, 0);
  let own = 0;
  for (let i = 0; i < MAX_VOICES + 4; i++) if (lim.admit({ id: 'heavyHit', gain: 1, own: true }, 0)) own++;
  assert.ok(own >= MAX_VOICES - MAX_OTHER_VOICES, 'own sounds fill the budget');
  assert.ok(own <= MAX_VOICES + 0, 'never above the cap');
});
test('voices free up once their tail ends', () => {
  const lim = new VoiceLimiter();
  for (let i = 0; i < MAX_VOICES; i++) lim.admit({ id: 'ko', gain: 1, own: true }, 0);
  assert.ok(!lim.admit({ id: 'ko', gain: 1, own: true }, 0.1));
  assert.ok(lim.admit({ id: 'ko', gain: 1, own: true }, 2));
});
console.log('audioMix: all passed');
