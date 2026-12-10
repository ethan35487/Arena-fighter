// Duelist string enders (src/shared/enders.ts): each 3-hit string's last hit has its own job, the Launcher and the
// Floor splat set up exactly one follow-up chain, and every ender is safe on hit.
// Run: npx tsx test/enders.test.ts
import assert from 'node:assert/strict';
import { createMatch, step, GameState, Player, GUARD_PIPS } from '../src/shared/sim';
import { DUELIST_TREE } from '../src/shared/duelistTree';
import { DUELIST_ENDERS } from '../src/shared/enders';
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

const ALL = ['LLL', 'LLH', 'LHL', 'LHH', 'HLL', 'HLH', 'HHL', 'HHH'];
const ENDER_OF: Record<string, string> = { LLL: 'finisher', LLH: 'downHeavy', LHL: 'lhl', LHH: 'lhh', HLL: 'hll', HLH: 'hlh', HHL: 'hhl', HHH: 'hhh' };

function duel(damage = 0, gap = 45) {
  const s: GameState = createMatch([{ id: 1, name: 'A', arch: 'duelist' }, { id: 2, name: 'B', arch: 'duelist' }]);
  for (let i = 0; i < 5; i++) step(s, { 1: 0, 2: 0 });
  const a = s.players[0], b = s.players[1];
  b.x = a.x + gap;
  b.damage = damage;
  a.facing = 1;
  b.facing = -1;
  return { s, a, b };
}

interface Result {
  /** Hits that landed on B, with the ender kind the sim tagged on each. */
  hits: { ender?: string; stunned: boolean }[];
  /** B's hit-stun frames left minus A's frames to act, when A could first act after the last string hit. */
  adv: number;
  a: Player;
  b: Player;
  /** A's x minus B's x, signed by A's facing at the ender, sampled when A could act again. */
  behind: number;
  /** Most of B's guard meter filled at any time (a broken guard counts as full). */
  maxGuard: number;
}

/**
 * A plays each string in `strings` (each key pressed as its combo window opens), and after the last one, when A can
 * act, `follow`: '' none, 'J' / 'K' a ground opener, 'jumpJ' a jump then the Air slash.
 */
function play(strings: string[], o: { damage?: number; follow?: string; bGuard?: boolean } = {}): Result {
  const { s, a, b } = duel(o.damage ?? 0);
  const hits: Result['hits'] = [];
  let si = 0, next = 0, pressedFor = '', free = -1, adv = 0, behind = 0, need = 0, facing = 1, maxGuard = 0;
  for (let f = 0; f < 420; f++) {
    const keys = strings[si] ?? '';
    const k = keys[next];
    const n = a.move ? DUELIST_TREE[a.move] : undefined;
    const idle = a.mode !== 'attack' && a.hitstop === 0;
    let go = false;
    if (k) {
      if (next === 0) go = idle && (si === 0 ? f === 0 : hits.length >= need);
      else go = a.mode === 'attack' && pressedFor !== a.move && !!n?.win && a.moveFrame >= n.win[0] + (a.mvStartup - n.f[0]);
    }
    let mask = go ? (k === 'L' ? B.LIGHT : B.HEAVY) : 0;
    if (go) {
      pressedFor = a.move ?? '';
      if (++next === keys.length) { si++; next = 0; need = strings.slice(0, si).join('').length; }
    }
    const done = si >= strings.length && hits.length >= need;
    if (done && free < 0 && idle) {
      free = f;
      adv = b.mode === 'hitstun' ? b.timer : -1;
      behind = (a.x - b.x) * facing;
    }
    if (free >= 0 && o.follow) {
      const d = f - free;
      if (o.follow === 'J' && d === 0) mask = B.LIGHT;
      if (o.follow === 'K' && d === 0) mask = B.HEAVY;
      if (o.follow === 'jumpJ') mask = (d < 6 ? B.JUMP : 0) | (d === 8 ? B.LIGHT : 0);
    }
    if (a.mode === 'attack') facing = a.facing;
    const stunned = b.mode === 'hitstun';
    step(s, { 1: mask, 2: o.bGuard ? B.SHIELD : 0 });
    for (const e of s.events) if (e.k === 'hit' && e.v === 2) hits.push({ ender: e.ender, stunned });
    maxGuard = Math.max(maxGuard, b.guardBroken > 0 ? GUARD_PIPS : b.guardPips);
  }
  return { hits, adv, a, b, behind, maxGuard };
}

test('every string ender has a job and a one-line guide entry', () => {
  for (const keys of ALL) {
    const info = DUELIST_ENDERS[ENDER_OF[keys]];
    assert.ok(info, keys);
    assert.equal(info.keys.replace(/ /g, ''), keys.replace(/L/g, 'J').replace(/H/g, 'K'), `${keys} guide keys`);
    assert.ok(info.use.length > 0 && info.use.length < 90, `${keys} guide line is one short line`);
  }
});

for (const keys of ALL) {
  test(`${keys} ender lands as a tagged combo hit and is never minus on hit`, () => {
    for (const damage of [0, 60]) {
      const r = play([keys], { damage });
      assert.equal(r.hits.length, 3, `hits at ${damage}%`);
      assert.equal(r.hits[2].ender, DUELIST_ENDERS[ENDER_OF[keys]].kind, `ender tag at ${damage}%`);
      assert.ok(r.adv >= 0, `${keys} at ${damage}%: foe free ${-r.adv}f before you`);
    }
  });
}

test('Launcher (J,K,J): a jump + J follow-up lands in hit-stun at any damage', () => {
  for (const damage of [0, 60, 120]) {
    const r = play(['LHL'], { damage, follow: 'jumpJ' });
    assert.equal(r.hits.length, 4, `follow-up hit at ${damage}%`);
    assert.ok(r.hits[3].stunned, `follow-up was a true combo at ${damage}%`);
  }
});

test('Floor splat (J,K,K): a fresh J or K string opener lands in hit-stun at any damage', () => {
  for (const damage of [0, 60, 120]) {
    for (const follow of ['J', 'K']) {
      const r = play(['LHH'], { damage, follow });
      assert.equal(r.hits.length, 4, `${follow} hit at ${damage}%`);
      assert.ok(r.hits[3].stunned, `${follow} was a true combo at ${damage}%`);
    }
  }
});

test('Floor splat into a full new string: the follow-up string lands, the 1.5 s cap does not burst it', () => {
  const r = play(['LHH', 'LLL']);
  assert.equal(r.hits.length, 6, 'all six hits');
  assert.ok(r.hits.slice(3).every((h) => h.stunned), 'every follow-up hit landed in hit-stun');
});

test('one follow-up per combo: a second splat inside the lock only knocks them away', () => {
  const r = play(['LHH', 'LHH'], { follow: 'J' });
  assert.equal(r.hits.length >= 6, true, 'both strings landed');
  const last = r.hits[6];
  assert.ok(!last || !last.stunned, 'the J after the second splat was a free combo');
});

for (const keys of ['LLL', 'LLH', 'HLL', 'HLH', 'HHL', 'HHH']) {
  test(`${keys} ender gives no free follow-up (only the Launcher and Floor splat do)`, () => {
    for (const damage of [0, 60]) {
      for (const follow of ['J', 'K']) {
        const r = play([keys], { damage, follow });
        const fu = r.hits[3];
        assert.ok(!fu || !fu.stunned, `${follow} after ${keys} at ${damage}% was a true combo`);
      }
    }
  });
}

test('Side switch (K,J,K): throws them behind you', () => {
  for (const damage of [0, 60]) {
    const r = play(['HLH'], { damage });
    assert.ok(r.behind > 0, `foe ended up behind at ${damage}% (${r.behind.toFixed(0)} px)`);
  }
});

test('Guard crush (K,J,J): blocking the whole string fills more than a guard pip', () => {
  const crush = play(['HLL'], { bGuard: true }).maxGuard;
  const other = play(['HLH'], { bGuard: true }).maxGuard;
  assert.ok(crush - other >= 0.75, `crush ${crush} vs ${other}`); // K,J,K's heavy ender costs 1/8 more than a light
});

test('a lone down + K is not an ender (no tag, normal knockback)', () => {
  const { s, a } = duel(0);
  let tag: string | undefined = 'none';
  for (let f = 0; f < 60; f++) {
    step(s, { 1: f === 0 ? B.HEAVY | B.DOWN : f < 30 ? B.DOWN : 0, 2: 0 });
    for (const e of s.events) if (e.k === 'hit' && e.v === 2) tag = e.ender;
  }
  assert.equal(a.move === null || a.move === 'downHeavy', true);
  assert.equal(tag, undefined, 'hit had an ender tag');
});

test('down + J on hit does not cancel into the J string (no faster way past the 14f opener)', () => {
  const { s, a } = duel(0);
  const moves = new Set<string>();
  for (let f = 0; f < 60 && (f < 2 || a.mode === 'attack'); f++) { // mash J until down + J's recovery is over
    step(s, { 1: f === 0 ? B.LIGHT | B.DOWN : f < 6 ? B.DOWN : f % 2 ? B.LIGHT : 0, 2: 0 });
    if (a.move) moves.add(a.move);
  }
  assert.ok(moves.has('downLight'), 'down + J came out');
  assert.ok(!moves.has('jab'), 'it cancelled into the J opener');
});

console.log(`enders: ${passed} passed`);
