// Training reward: clear every drill, then pick one cosmetic and one perk or move, opened early.
// Picks are permanent, live in the profile, and survive the save code's sanitize step.
// Run: npx tsx test/trainingReward.test.ts
import assert from 'node:assert/strict';
import { emptyProfile, isUnlocked, sanitizeProfile, Profile } from '../src/shared/progression';
import { PERK_UNLOCKS } from '../src/shared/perks';
import { claimReward, clearedCount, markCleared, rewardClaimed, rewardNames, rewardOptions, trainingComplete, TRAINING_IDS } from '../src/shared/trainingReward';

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

const allCleared = (): Profile => TRAINING_IDS.reduce((p, id) => markCleared(p, id), emptyProfile('T'));

test('marking drills cleared counts each once; all of them completes Training', () => {
  let p = markCleared(emptyProfile(), 'move');
  p = markCleared(p, 'move');
  assert.equal(clearedCount(p), 1);
  assert.ok(!trainingComplete(p));
  assert.ok(trainingComplete(allCleared()));
});

test('no reward before every drill is cleared', () => {
  const p = markCleared(emptyProfile(), 'move');
  const o = rewardOptions(p, 'duelist');
  assert.equal(claimReward(p, 'duelist', o.cosmetics[0].id, o.abilities[0].id), null);
});

test('options are locked items only, and never the mastery-20 prestige cosmetic', () => {
  const o = rewardOptions(allCleared(), 'duelist');
  assert.ok(o.cosmetics.length > 0 && o.abilities.length > 0);
  assert.ok(o.cosmetics.every((c) => c.level < 20));
  assert.ok(o.abilities.some((u) => u.id.startsWith('perk:')) && o.abilities.some((u) => u.id.startsWith('move:')));
  assert.ok(!o.abilities.some((u) => u.id === 'perk:snap-dash'), 'starter perks are already yours');
});

test('claiming opens exactly the two picks, once', () => {
  const p0 = allCleared();
  const o = rewardOptions(p0, 'duelist');
  const look = o.cosmetics[0], perk = PERK_UNLOCKS.find((u) => u.id === 'perk:overclock')!;
  const p = claimReward(p0, 'duelist', look.id, perk.id)!;
  assert.ok(p && rewardClaimed(p));
  assert.ok(isUnlocked(p, look) && isUnlocked(p, perk));
  assert.ok(!isUnlocked(p, o.cosmetics[1]), 'only the picked cosmetic');
  assert.deepEqual(rewardNames(p), [look.name, perk.name]);
  assert.equal(claimReward(p, 'duelist', o.cosmetics[1].id, o.abilities[1].id), null, 'second claim refused');
});

test('both kinds are required, and the cosmetic slot only takes a cosmetic', () => {
  const p0 = allCleared();
  const o = rewardOptions(p0, 'duelist');
  assert.equal(claimReward(p0, 'duelist', o.cosmetics[0].id, null), null);
  assert.equal(claimReward(p0, 'duelist', o.abilities[0].id, o.abilities[1].id), null);
});

test('the reward survives the save code round trip; junk picks are dropped', () => {
  const p0 = allCleared();
  const o = rewardOptions(p0, 'duelist');
  const p = claimReward(p0, 'duelist', o.cosmetics[0].id, o.abilities[0].id)!;
  const back = sanitizeProfile(JSON.parse(JSON.stringify(p)));
  assert.deepEqual(back.training, p.training);
  const junk = sanitizeProfile({ training: { cleared: ['move', 'move', 7, 'x'.repeat(99)], picks: ['cosmetic:a', 'cosmetic:b', 'perk:a', 'move:b', 'hack', 3] } });
  assert.deepEqual(junk.training, { cleared: ['move'], picks: ['cosmetic:a', 'perk:a'] });
  assert.equal(sanitizeProfile({ name: 'old' }).training, undefined, 'older profiles still load');
});

console.log(`trainingReward: ${passed} passed`);
