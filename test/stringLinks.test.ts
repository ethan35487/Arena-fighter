// Duelist strings link on a grounded foe (10 Dec playtest: nobody landed more than one hit in a row). Every 3-deep
// string must land all three hits at close range with the target still in hit-stun for each follow-up, so it is a
// real combo and not three separate swings.
// Run: npx tsx test/stringLinks.test.ts
import assert from 'node:assert/strict';
import { createMatch, step, GameState } from '../src/shared/sim';
import { HEAVY_LINK_MAX_DAMAGE } from '../src/shared/fighterKit';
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

interface Opts {
  /** A holds toward B the whole time (people hold D while mashing J). */
  holdForward?: boolean;
  /** B runs at A until the first hit lands. */
  foeRunsIn?: boolean;
  /** B holds this direction mask while in hit-stun (DI). */
  di?: number;
  /** B can't be hit for this many frames from the start (so the opener whiffs and the link hits fresh). */
  dodgeOpener?: number;
}

/** A plays `keys` (L/H) at a standing B `gap` px away, each next key pressed as the combo window opens. */
function playString(keys: string, gap: number, damage = 0, o: Opts = {}) {
  const s: GameState = createMatch([{ id: 1, name: 'A', arch: 'duelist' }, { id: 2, name: 'B', arch: 'duelist' }]);
  for (let i = 0; i < 5; i++) step(s, { 1: 0, 2: 0 });
  const a = s.players[0], b = s.players[1];
  b.x = a.x + gap;
  b.damage = damage;
  b.invuln = o.dodgeOpener ?? 0;
  const aStart = a.x;
  a.facing = 1;
  b.facing = -1;
  let next = 0;
  let pressedFor = '';
  let hits = 0;
  let gaps = 0; // follow-up hits that landed after B was already out of hit-stun
  let travel = 0; // farthest B got from A, px
  for (let f = 0; f < 240; f++) {
    const k = keys[next];
    const n = a.move ? DUELIST_TREE[a.move] : undefined;
    const go = k && (next === 0 ? f === 0 : a.mode === 'attack' && pressedFor !== a.move && !!n?.win && a.moveFrame >= n.win[0] + (a.mvStartup - n.f[0]));
    if (go) {
      pressedFor = a.move ?? '';
      next++;
    }
    travel = Math.max(travel, Math.hypot(b.x - a.x, b.y - a.y));
    const stunned = b.mode === 'hitstun';
    const aMask = (go ? (k === 'L' ? B.LIGHT : B.HEAVY) : 0) | (o.holdForward ? B.RIGHT : 0);
    const bMask = stunned ? o.di ?? 0 : o.foeRunsIn && hits === 0 ? B.LEFT : 0;
    step(s, { 1: aMask, 2: bMask });
    for (const e of s.events) {
      if (e.k !== 'hit' || e.v !== 2) continue;
      if (hits > 0 && !stunned) gaps++;
      hits++;
    }
  }
  return { hits, gaps, b, a, travel, aStart };
}

const ALL = ['LLL', 'LLH', 'LHL', 'LHH', 'HLL', 'HLH', 'HHL', 'HHH'];

for (const keys of ALL) {
  test(`${keys.split('').join(',')} lands all three hits as one combo`, () => {
    const { hits, gaps, a } = playString(keys, 45);
    assert.equal(hits, 3, 'hits');
    assert.equal(a.stats.bestCombo, 3, 'results-screen combo stat');
    assert.equal(gaps, 0, 'follow-ups that landed after hit-stun ended');
  });
}

// The L,H launcher used to scale with damage and throw them over L,H,L / L,H,H from ~30%, and H,H used to launch once
// the opener pushed them past 80% (H,H,x dropped from ~67%). From 80% a lone K launches on purpose (a kill move), so
// the H strings are only held to below that.
for (const damage of [30, 60, 79, 100, 140]) {
  for (const keys of damage < HEAVY_LINK_MAX_DAMAGE ? ALL : ['LLL', 'LLH', 'LHL', 'LHH']) {
    test(`${keys.split('').join(',')} still combos at ${damage}%`, () => {
      const { hits, gaps } = playString(keys, 45, damage);
      assert.equal(hits, 3, 'hits');
      assert.equal(gaps, 0, 'follow-ups that landed after hit-stun ended');
    });
  }
}

test(`a lone heavy still launches at ${HEAVY_LINK_MAX_DAMAGE}%+ (the link hold is for lower damage only)`, () => {
  const low = playString('H', 45, 0);
  const high = playString('H', 45, HEAVY_LINK_MAX_DAMAGE);
  const dist = (r: typeof low) => Math.abs(r.b.x - r.a.x);
  assert.ok(dist(low) < 100, `held near at 0% (${dist(low).toFixed(0)} px)`);
  assert.ok(dist(high) > 200, `launched at ${HEAVY_LINK_MAX_DAMAGE}% (${dist(high).toFixed(0)} px)`);
});

// No body collision: holding forward through a light string walked you past the target, and the next link swung at
// air (one hit, then nothing). A foe running into your jab ended up behind you the same way.
for (const keys of ALL) {
  test(`${keys.split('').join(',')} combos while holding forward`, () => {
    for (const damage of [0, 60]) {
      const { hits, gaps } = playString(keys, 45, damage, { holdForward: true });
      assert.equal(hits, 3, `hits at ${damage}%`);
      assert.equal(gaps, 0, `gaps at ${damage}%`);
    }
  });
}
for (const keys of ['LLL', 'LLH', 'LHL', 'LHH']) {
  test(`${keys.split('').join(',')} combos on a foe running in`, () => {
    const { hits, gaps } = playString(keys, 70, 0, { foeRunsIn: true });
    assert.equal(hits, 3, 'hits');
    assert.equal(gaps, 0, 'gaps');
  });
}

test('DI in any direction does not drop a string', () => {
  for (const di of [B.LEFT, B.RIGHT, B.UP, B.DOWN]) {
    for (const keys of ALL) {
      for (const damage of [0, 60]) {
        const { hits, gaps } = playString(keys, 45, damage, { di });
        assert.equal(hits, 3, `${keys} at ${damage}% with DI ${di}`);
        assert.equal(gaps, 0, `${keys} gaps at ${damage}% with DI ${di}`);
      }
    }
  }
});

// The fixed launch (L,H) and the any-damage hold (H,H) are for a foe you already hold in hit-stun. After a whiffed
// opener the link hits a fresh foe and keeps its kill power.
test('L,H and H,H on a fresh foe at 150% (opener whiffed) still launch hard', () => {
  const lh = playString('LH', 45, 150, { dodgeOpener: 22 });
  const hh = playString('HH', 45, 150, { dodgeOpener: 28 });
  assert.equal(lh.hits, 1, 'only the launcher hit');
  assert.equal(hh.hits, 1, 'only H,H hit');
  assert.ok(lh.travel > 300, `L,H launcher scaled (${lh.travel.toFixed(0)} px)`);
  assert.ok(hh.travel > 300, `H,H scaled (${hh.travel.toFixed(0)} px)`);
  const held = playString('LHL', 45, 150);
  assert.ok(held.travel < 200, `in a string the launcher stays low (${held.travel.toFixed(0)} px)`);
});

test('a close jab does not step you back (only one that lands overlapped does)', () => {
  const close = playString('L', 30);
  assert.equal(close.a.x, close.aStart, 'attacker stayed put');
});

console.log(`string links: ${passed} passed`);
