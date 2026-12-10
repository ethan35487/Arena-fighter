// Duelist strings link on a grounded foe (10 Dec playtest: nobody landed more than one hit in a row). Every 3-deep
// string must land all three hits at close range with the target still in hit-stun for each follow-up, so it is a
// real combo and not three separate swings.
// Run: npx tsx test/stringLinks.test.ts
import assert from 'node:assert/strict';
import { createMatch, step, GameState, HEAVY_LINK_MAX_DAMAGE } from '../src/shared/sim';
import { DUELIST_TREE } from '../src/shared/duelistTree';
import { B } from '../src/shared/input';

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

/** A plays `keys` (L/H) at a standing B `gap` px away, each next key pressed as the combo window opens. */
function playString(keys: string, gap: number, damage = 0) {
  const s: GameState = createMatch([{ id: 1, name: 'A', arch: 'duelist' }, { id: 2, name: 'B', arch: 'duelist' }]);
  for (let i = 0; i < 5; i++) step(s, { 1: 0, 2: 0 });
  const a = s.players[0], b = s.players[1];
  b.x = a.x + gap;
  b.damage = damage;
  a.facing = 1;
  b.facing = -1;
  let next = 0;
  let pressedFor = '';
  let hits = 0;
  let gaps = 0; // follow-up hits that landed after B was already out of hit-stun
  for (let f = 0; f < 240; f++) {
    const k = keys[next];
    const n = a.move ? DUELIST_TREE[a.move] : undefined;
    const go = k && (next === 0 ? f === 0 : a.mode === 'attack' && pressedFor !== a.move && !!n?.win && a.moveFrame >= n.win[0] + (a.mvStartup - n.f[0]));
    if (go) {
      pressedFor = a.move ?? '';
      next++;
    }
    const stunned = b.mode === 'hitstun';
    step(s, { 1: go ? (k === 'L' ? B.LIGHT : B.HEAVY) : 0, 2: 0 });
    for (const e of s.events) {
      if (e.k !== 'hit' || e.v !== 2) continue;
      if (hits > 0 && !stunned) gaps++;
      hits++;
    }
  }
  return { hits, gaps, b, a };
}

for (const keys of ['LLL', 'LLH', 'LHL', 'LHH', 'HLL', 'HLH', 'HHL', 'HHH']) {
  test(`${keys.split('').join(',')} lands all three hits as one combo`, () => {
    const { hits, gaps, a } = playString(keys, 45);
    assert.equal(hits, 3, 'hits');
    assert.equal(a.stats.bestCombo, 3, 'results-screen combo stat');
    assert.equal(gaps, 0, 'follow-ups that landed after hit-stun ended');
  });
}

// Mid damage: the launcher (L,H) throws them higher as damage grows, so only the grounded strings are held to this.
for (const keys of ['LLL', 'LLH', 'HLL', 'HLH', 'HHL', 'HHH']) {
  test(`${keys.split('').join(',')} still combos at 60%`, () => {
    const { hits, gaps } = playString(keys, 45, 60);
    assert.equal(hits, 3, 'hits');
    assert.equal(gaps, 0, 'follow-ups that landed after hit-stun ended');
  });
}

test(`a lone heavy still launches at ${HEAVY_LINK_MAX_DAMAGE}%+ (the link hold is for low damage only)`, () => {
  const low = playString('H', 45, 0);
  const high = playString('H', 45, HEAVY_LINK_MAX_DAMAGE);
  const dist = (r: typeof low) => Math.abs(r.b.x - r.a.x);
  assert.ok(dist(low) < 100, `held near at 0% (${dist(low).toFixed(0)} px)`);
  assert.ok(dist(high) > 200, `launched at ${HEAVY_LINK_MAX_DAMAGE}% (${dist(high).toFixed(0)} px)`);
});

console.log(`string links: ${passed} passed`);
