// Overheads (Ethan, 8 Dec): Duelist air attacks come down over a held guard. The air light (Air slash) is a
// normal hit through guard; the air heavy (Leaping slash) arcs over and drops onto the target from wherever it's
// pressed (leapArc.ts), BREAKS the guard on contact,
// links into a ground combo when it connects, and lands into a long recovery when it whiffs. Parry beats both.
// Run: npx tsx test/overhead.test.ts
import assert from 'node:assert/strict';
import { createMatch, step, GameEvent, GameState, GUARD_BROKEN_FRAMES, LEAP_HIT_LAND, LEAP_WHIFF_LAND } from '../src/shared/sim';
import { duelistNode } from '../src/shared/duelistTree';
import { LEAP_LAND_MIN, LEAP_RISE_MAX } from '../src/shared/leapArc';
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

const P = (s: GameState, id: number) => s.players.find((p) => p.id === id)!;
function run(s: GameState, frames: number, inputs: Record<number, number> = {}) {
  const ev: GameEvent[] = [];
  for (let i = 0; i < frames; i++) {
    step(s, inputs);
    ev.push(...s.events);
  }
  return ev;
}
/** A jumps toward B (who holds `bBtn`), then presses `atk` near the top of the jump. */
function jumpIn(gap: number, atk: number, bBtn: number) {
  const s = createMatch([{ id: 1, name: 'A', arch: 'duelist' }, { id: 2, name: 'B', arch: 'duelist' }]);
  run(s, 5);
  const a = P(s, 1), b = P(s, 2);
  b.x = a.x + gap;
  a.facing = 1;
  b.facing = -1;
  // A held guard is raised well before the jump, so the swing meets a hold, not a fresh parry press
  // (the Duelist parry window plus grace now runs 20 frames after the press).
  if (bBtn) run(s, 30, { 2: bBtn });
  const ev = run(s, 4, { 1: B.JUMP, 2: bBtn });
  ev.push(...run(s, 6, { 1: 0, 2: bBtn }));
  ev.push(...run(s, 1, { 1: atk, 2: bBtn }));
  return { s, a, b, ev };
}
/** Steps until A is back on the floor (or `max` frames), B keeps `bBtn`. */
function untilLanded(s: GameState, bBtn: number, max = 120) {
  const a = P(s, 1);
  const ev: GameEvent[] = [];
  for (let i = 0; i < max && !(a.grounded && a.mode !== 'attack'); i++) ev.push(...run(s, 1, { 1: 0, 2: bBtn }));
  return ev;
}

/** A full jump (or a short hop) toward a standing B, K pressed `press` frames after the jump input. */
function leapAt(gap: number, press: number, hop = false) {
  const s = createMatch([{ id: 1, name: 'A', arch: 'duelist' }, { id: 2, name: 'B', arch: 'duelist' }]);
  run(s, 5);
  const a = P(s, 1), b = P(s, 2);
  b.x = a.x + gap;
  a.facing = 1;
  b.facing = -1;
  run(s, 20);
  let vyBefore = 0, vyAfter = 0, pressY = 0, touchdown = -1;
  const ev: GameEvent[] = [];
  for (let f = 0; f < 90; f++) {
    if (f === press) { vyBefore = a.vy; pressY = a.y; }
    ev.push(...run(s, 1, { 1: (f < (hop ? 1 : 20) ? B.JUMP : 0) | (f === press ? B.HEAVY : 0) }));
    if (f === press) vyAfter = a.vy;
    if (f > press && touchdown < 0 && a.grounded) touchdown = f - press;
  }
  return { a, b, ev, vyBefore, vyAfter, pressY, touchdown };
}
const leapNode = duelistNode('airHeavy')!;

test('air heavy is the Leaping slash: no re-hop, it carries on from the air motion', () => {
  const { a } = jumpIn(400, B.HEAVY, 0);
  assert.equal(a.mode, 'attack');
  assert.equal(a.move, 'airHeavy');
  for (const press of [16, 22, 28]) { // rising slowly, at the top, falling: the vertical speed carries straight on
    const t = leapAt(400, press);
    assert.ok(Math.abs(t.vyAfter - t.vyBefore) < 1.5, `press f${press}: vy ${t.vyBefore} -> ${t.vyAfter}`);
  }
  const fast = leapAt(400, 4); // jump + K together: the fast rise tucks into the arc
  assert.ok(fast.vyAfter >= LEAP_RISE_MAX, `rise capped (vy ${fast.vyAfter})`);
});

test('the arc touches down while the cut comes down, wherever it was pressed', () => {
  const land = leapNode.f[0] + leapNode.f[1]; // aims LEAP_LAND_EARLY before this; capped gravity from high up runs on
  const earliest = leapNode.f[0] + LEAP_LAND_MIN;
  for (const [press, hop] of [[4, false], [12, false], [22, false], [32, false], [4, true], [12, true]] as const) {
    const t = leapAt(400, press, hop);
    assert.ok(t.touchdown >= earliest - 1 && t.touchdown <= land + 1, `press f${press}${hop ? ' hop' : ''}: touchdown ${t.touchdown}f, want ${earliest}-${land}`);
  }
});

test('a standing target in reach is hit from any point of a jump (no swinging over their head)', () => {
  for (const gap of [70, 110, 150]) {
    for (let press = 4; press <= 36; press += 4) {
      const t = leapAt(gap, press);
      assert.ok(t.ev.some((e) => e.k === 'hit' && e.a === t.a.id), `gap ${gap}, press f${press}: whiffed`);
    }
  }
});

test('Leaping slash into a held guard breaks it: guardbreak event, stagger, no guard for the break', () => {
  const { s, a, b, ev } = jumpIn(110, B.HEAVY, B.SHIELD);
  ev.push(...untilLanded(s, B.SHIELD));
  assert.ok(ev.some((e) => e.k === 'guardbreak' && e.v === b.id), 'guardbreak');
  assert.ok(!ev.some((e) => e.k === 'block'), 'not a block');
  assert.ok(b.guardBroken > 0 && b.guardBroken <= GUARD_BROKEN_FRAMES);
  assert.equal(a.mode, 'landing');
  assert.ok(a.timer <= LEAP_HIT_LAND, `short landing after a connect (${a.timer})`);
});

test('after the break, the landing links into a combo that hits before the stagger ends', () => {
  const { s, b, ev } = jumpIn(110, B.HEAVY, B.SHIELD);
  ev.push(...untilLanded(s, B.SHIELD));
  assert.equal(b.mode, 'shieldbreak');
  const hits: GameEvent[] = [];
  for (let i = 0; i < 40 && !hits.some((e) => e.k === 'hit'); i++) hits.push(...run(s, 1, { 1: i % 2 ? 0 : B.LIGHT, 2: B.SHIELD }));
  assert.ok(hits.some((e) => e.k === 'hit' && e.v === b.id), 'the follow-up jab lands on the broken guard');
});

test('a whiffed Leaping slash lands into a long recovery (punishable)', () => {
  const { s, a } = jumpIn(600, B.HEAVY, 0);
  untilLanded(s, 0);
  assert.equal(a.mode, 'landing');
  assert.ok(a.timer > LEAP_WHIFF_LAND - 4, `long landing (${a.timer})`);
});

test('Air slash comes down over a held guard as a normal hit (no break)', () => {
  const { s, b, ev } = jumpIn(90, B.LIGHT, B.SHIELD);
  ev.push(...untilLanded(s, B.SHIELD));
  assert.ok(ev.some((e) => e.k === 'hit' && e.v === b.id), 'hit over the guard');
  assert.ok(!ev.some((e) => e.k === 'guardbreak'), 'no guard break');
  assert.equal(b.guardBroken, 0);
});

test('both overheads can still be parried', () => {
  for (const atk of [B.LIGHT, B.HEAVY]) {
    const { s, a } = jumpIn(atk === B.LIGHT ? 90 : 110, atk, 0);
    const ev: GameEvent[] = [];
    // tap L a few frames before the swing goes live
    while (a.mode === 'attack' && a.moveFrame < a.mvStartup - 3) ev.push(...run(s, 1, { 1: 0, 2: 0 }));
    ev.push(...run(s, 1, { 1: 0, 2: B.SHIELD }));
    ev.push(...run(s, 20, { 1: 0, 2: 0 }));
    assert.ok(ev.some((e) => e.k === 'parry'), `${atk === B.LIGHT ? 'air slash' : 'leaping slash'} parried`);
  }
});

test('mashing an air attack on hit never restarts it: no air loop', () => {
  // Ethan's bug (10 Dec): jump in close and spam K, the Leaping slash "rebounds" and repeats forever. The generic
  // same-tier hit cancel restarted the leap (and the air slash), so each hit re-armed the arc next to the target.
  for (const atk of [B.HEAVY, B.LIGHT, B.HEAVY | B.UP, B.LIGHT | B.DOWN]) { // every direction is the same swing
    for (const press of [4, 8, 12]) {
      const s = createMatch([{ id: 1, name: 'A', arch: 'duelist' }, { id: 2, name: 'B', arch: 'duelist' }]);
      run(s, 5);
      const a = P(s, 1), b = P(s, 2);
      b.x = a.x + 80;
      a.facing = 1;
      b.facing = -1;
      run(s, 20);
      let restarts = 0, prev = '', prevF = 0, hit = false, inAir = 0;
      for (let f = 0; f < 150; f++) {
        run(s, 1, { 1: (f < 4 ? B.JUMP | B.RIGHT : 0) | (f >= press && f % 2 === 0 ? atk : 0) });
        const cur = a.mode === 'attack' && /^(up|down)?air(Light|Heavy)$/i.test(a.move!) ? a.move!.replace(/^(up|down)?air/i, '') : '';
        if (cur && cur === prev && a.moveFrame < prevF) restarts++; // the same swing again, whatever direction
        if (cur) hit ||= a.moveHit;
        prev = cur;
        prevF = a.moveFrame;
        if (cur) inAir++;
      }
      const tag = `${atk & B.HEAVY ? 'K' : 'J'}${atk & B.UP ? '+W' : atk & B.DOWN ? '+S' : ''} from f${press}`;
      assert.ok(hit, `${tag}: the air attack connects`);
      assert.equal(restarts, 0, `${tag}: restarted ${restarts}x in the air`);
      assert.ok(inAir < 60, `${tag}: out of the air attack (${inAir}f in it)`);
    }
  }
});

console.log(`overheads: ${passed} passed`);
