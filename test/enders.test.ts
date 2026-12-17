// Duelist string enders (src/shared/enders.ts): each 3-hit string's last hit has its own job, the Launcher and the
// Floor splat set up exactly one follow-up chain, and every ender is safe on hit.
// Run: npx tsx test/enders.test.ts
import assert from 'node:assert/strict';
import { createMatch, step, GameState, Player, GUARD_PIPS } from '../src/shared/sim';
import { DUELIST_TREE } from '../src/shared/duelistTree';
import { DUELIST_ENDERS, ENDER_FREEZE, enderStunRun } from '../src/shared/enders';
import { noteRunHit, RUN_MIXED, STUN_CAP } from '../src/shared/burst';
import type { EnderKind } from '../src/shared/enders';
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
  hits: { ender?: EnderKind; stunned: boolean; stopA: number; stopB: number }[];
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
    for (const e of s.events) if (e.k === 'hit' && e.v === 2) hits.push({ ender: e.ender, stunned, stopA: a.hitstop, stopB: b.hitstop });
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

test('a landed ender adds its confirm freeze to both fighters alike', () => {
  for (const keys of ALL) {
    const r = play([keys]);
    const h = r.hits[2];
    const kind = DUELIST_ENDERS[ENDER_OF[keys]].kind;
    assert.equal(h.stopA, h.stopB, `${keys}: attacker and foe frozen alike`);
    assert.ok(h.stopB >= 3 + ENDER_FREEZE[kind], `${keys}: freeze ${h.stopB}f includes the confirm`);
  }
});

test('a crowd clear holds its second foe for the whole confirm freeze too', () => {
  const s: GameState = createMatch([{ id: 1, name: 'A', arch: 'duelist' }, { id: 2, name: 'B', arch: 'duelist' }, { id: 3, name: 'C', arch: 'duelist' }]);
  for (let i = 0; i < 5; i++) step(s, {});
  const [a, b, c] = s.players;
  b.x = a.x + 45;
  c.x = a.x - 40;
  a.facing = c.facing = 1;
  b.facing = -1;
  let next = 0, pressedFor = '', checked = false;
  for (let f = 0; f < 200 && !checked; f++) {
    const n = a.move ? DUELIST_TREE[a.move] : undefined;
    const k = 'HHL'[next];
    const go = !!k && (next === 0 ? f === 0 : a.mode === 'attack' && pressedFor !== a.move && !!n?.win && a.moveFrame >= n.win[0] + (a.mvStartup - n.f[0]));
    if (go) { pressedFor = a.move ?? ''; next++; }
    c.x = Math.min(c.x, a.x - 40); // C stays close behind A
    step(s, { 1: go ? (k === 'L' ? B.LIGHT : B.HEAVY) : 0 });
    const ender = s.events.find((e) => e.k === 'hit' && e.ender === 'crowd');
    const onC = s.events.some((e) => e.k === 'hit' && e.v === 3 && e.a === 1);
    if (ender && onC) {
      assert.equal(c.hitstop, a.hitstop, 'C frozen as long as A');
      assert.equal(b.hitstop, a.hitstop, 'B frozen as long as A');
      checked = true;
    }
  }
  assert.ok(checked, 'the turning cut hit both B (ender) and C on the same frame');
});

test('a follow-up ender inside the lock is not tagged and gets no confirm freeze', () => {
  const r = play(['LHH', 'LHH']);
  assert.equal(r.hits[2].ender, 'splat', 'the first splat landed');
  assert.ok(r.hits.length >= 6, 'both strings landed');
  assert.equal(r.hits[5].ender, undefined, 'the locked splat was tagged');
  assert.ok(r.hits[5].stopB < r.hits[2].stopB, `locked splat froze ${r.hits[5].stopB}f, first ${r.hits[2].stopB}f`);
});

test('a blocked Iron ram (K,J,J) is flagged as a guard crush; other blocks are not', () => {
  for (const [keys, want] of [['HLL', true], ['HLH', false]] as const) {
    const { s, a } = duel(0);
    let crush = false;
    let next = 0, pressedFor = '';
    for (let f = 0; f < 160; f++) {
      const n = a.move ? DUELIST_TREE[a.move] : undefined;
      const k = keys[next];
      const go = !!k && (next === 0 ? f === 0 : a.mode === 'attack' && pressedFor !== a.move && !!n?.win && a.moveFrame >= n.win[0] + (a.mvStartup - n.f[0]));
      if (go) { pressedFor = a.move ?? ''; next++; }
      step(s, { 1: go ? (k === 'L' ? B.LIGHT : B.HEAVY) : 0, 2: B.SHIELD });
      for (const e of s.events) if (e.k === 'block' && e.crush) crush = true;
    }
    assert.equal(crush, want, `${keys} crush flag`);
  }
});

test('Iron ram (K,J,J) shoves them back rather than popping them up', () => {
  for (const damage of [0, 60]) {
    const { s, a, b } = duel(damage);
    let next = 0, pressedFor = '', launch: [number, number] | null = null;
    for (let f = 0; f < 160 && !launch; f++) {
      const n = a.move ? DUELIST_TREE[a.move] : undefined;
      const k = 'HLL'[next];
      const go = !!k && (next === 0 ? f === 0 : a.mode === 'attack' && pressedFor !== a.move && !!n?.win && a.moveFrame >= n.win[0] + (a.mvStartup - n.f[0]));
      if (go) { pressedFor = a.move ?? ''; next++; }
      step(s, { 1: go ? (k === 'L' ? B.LIGHT : B.HEAVY) : 0, 2: 0 });
      if (s.events.some((e) => e.k === 'hit' && e.ender === 'guardCrush')) launch = [b.vx, b.vy];
    }
    assert.ok(launch, `ram landed at ${damage}%`);
    assert.ok(launch![0] > -launch![1], `back ${launch![0].toFixed(1)} vs up ${(-launch![1]).toFixed(1)} at ${damage}%`);
  }
});

/** A plays one string on B from 0%; `each(f)` runs before every step and returns B's input mask. */
function drive(keys: string, each: (a: Player, b: Player) => number, frames = 200) {
  const { s, a, b } = duel(0);
  let next = 0, pressedFor = '';
  const events: { f: number; vx: number; vy: number; ender?: EnderKind; stunned: boolean }[] = [];
  for (let f = 0; f < frames; f++) {
    const n = a.move ? DUELIST_TREE[a.move] : undefined;
    const k = keys[next];
    const go = !!k && (next === 0 ? f === 0 : a.mode === 'attack' && pressedFor !== a.move && !!n?.win && a.moveFrame >= n.win[0] + (a.mvStartup - n.f[0]));
    if (go) { pressedFor = a.move ?? ''; next++; }
    const stunned = b.mode === 'hitstun';
    step(s, { 1: go ? (k === 'L' ? B.LIGHT : B.HEAVY) : 0, 2: each(a, b) });
    for (const e of s.events) if (e.k === 'hit' && e.v === 2) events.push({ f, vx: b.vx, vy: b.vy, ender: e.ender, stunned });
  }
  return { s, a, b, events };
}

test('Floor splat that catches them in the air slams them down, then the floor bounces them up', () => {
  let bounced = false;
  const r = drive('LHH', (a, b) => {
    if (a.move === 'lhh' && a.moveFrame === 14 && b.grounded) { b.y -= 30; b.grounded = false; b.vy = 0; } // a juggle
    if (b.mode === 'hitstun' && b.vy < 0 && b.lastHitBy === 1 && a.move !== 'upHeavy') bounced = true;
    return 0;
  }, 120);
  const splat = r.events.find((e) => e.ender === 'splat');
  assert.ok(splat, 'the splat landed');
  assert.ok(splat!.vy > 0, `heading down at the hit (vy ${splat!.vy})`);
  assert.ok(bounced, 'the floor bounced them up');
});

test('Side switch keeps the foe\'s DI (holding up or down bends the throw)', () => {
  const launch = (mask: number) => drive('HLH', (a) => (a.move === 'hlh' ? mask : 0), 120).events.find((e) => e.ender === 'switch')!;
  const up = launch(B.UP), down = launch(B.DOWN), none = launch(0);
  assert.ok(up && down && none, 'the switch landed every time');
  assert.ok(up.vy < none.vy && none.vy < down.vy, `vy up ${up.vy.toFixed(1)} none ${none.vy.toFixed(1)} down ${down.vy.toFixed(1)}`);
});

test('stun run ownership: a second attacker makes the run mixed, and only the owner\'s ender stretches the cap', () => {
  const p = { mode: 'idle', stunRun: 0, stunFree: 0, runBy: -1 } as unknown as Player;
  noteRunHit(p, 1);
  assert.equal(p.runBy, 1, 'fresh run belongs to the first attacker');
  p.mode = 'hitstun';
  p.stunRun = 80;
  noteRunHit(p, 1);
  assert.equal(p.runBy, 1, 'same attacker keeps it');
  enderStunRun(p, 1, false, 40);
  assert.equal(p.stunRun, STUN_CAP - 1 - 40, 'owner\'s ender keeps the cap off its own launch');
  noteRunHit(p, 3);
  assert.equal(p.runBy, RUN_MIXED, 'a second attacker mixes the run');
  p.stunRun = 80;
  enderStunRun(p, 3, false, 40);
  assert.equal(p.stunRun, 80, 'a scrum ender leaves the cap alone');
  enderStunRun(p, 3, true, 50);
  assert.equal(p.stunRun, 80, 'nor does a scrum follow-up give a fresh budget');
  noteRunHit(p, 1);
  assert.equal(p.runBy, RUN_MIXED, 'stays mixed for the rest of the run');
});

test('in a scrum, a second attacker\'s string ender cannot dodge the 1.5 s cap', () => {
  const s: GameState = createMatch([{ id: 1, name: 'A', arch: 'duelist' }, { id: 2, name: 'B', arch: 'duelist' }, { id: 3, name: 'C', arch: 'duelist' }]);
  for (let i = 0; i < 5; i++) step(s, {});
  const [a, b, c] = s.players;
  b.x = a.x + 45;
  c.x = b.x + 45;
  a.facing = 1;
  b.facing = -1;
  c.facing = -1;
  // C opens on B, then A runs a full K,K,K on B inside C's stun: the run is mixed, so the ender can't reset it
  // continuous hit-stun counted here, independently of the sim's own counter (gaps under 15 frames don't end it)
  let next = 0, pressedFor = '', run = 0, free = 0, longest = 0, sawMixed = false;
  for (let f = 0; f < 240; f++) {
    const n = a.move ? DUELIST_TREE[a.move] : undefined;
    const k = 'HHH'[next];
    const go = f >= 6 && !!k && (next === 0 ? f === 6 : a.mode === 'attack' && pressedFor !== a.move && !!n?.win && a.moveFrame >= n.win[0] + (a.mvStartup - n.f[0]));
    if (go) { pressedFor = a.move ?? ''; next++; }
    step(s, { 1: go ? (k === 'L' ? B.LIGHT : B.HEAVY) : 0, 3: f === 0 ? B.LIGHT : 0 });
    if (b.runBy === RUN_MIXED) sawMixed = true;
    if (b.mode === 'hitstun') { run++; free = 0; } else if (++free >= 15) run = 0;
    longest = Math.max(longest, run);
  }
  assert.ok(sawMixed, 'C and A both hit B in one run');
  assert.ok(longest <= STUN_CAP + 1, `B stayed in hit-stun ${longest} frames in a row`);
});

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
