// Combo assist (Ethan approved 2026-12-08, from the Duelist preview): combo links stick, your swings turn to
// your focus (whoever you last hit), and lights hit only the closest fighter while heavies cleave.
// Run: npx tsx test/comboAssist.test.ts
import assert from 'node:assert/strict';
import { createMatch, step, liveFocus, GameEvent, GameState, Player, FOCUS_FRAMES } from '../src/shared/sim';
import { moveByName } from '../src/shared/moves';
import { duelistNode } from '../src/shared/duelistTree';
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
/** Three Duelists on the main stage: A at 700 facing right, B and C placed by the test. */
function crowd(bx: number, cx: number) {
  const s = createMatch([{ id: 1, name: 'A', arch: 'duelist' }, { id: 2, name: 'B', arch: 'duelist' }, { id: 3, name: 'C', arch: 'duelist' }]);
  run(s, 5);
  const [a, b, c] = [P(s, 1), P(s, 2), P(s, 3)];
  a.x = 700; b.x = bx; c.x = cx;
  for (const p of [a, b, c]) { p.vx = 0; p.y = a.y; }
  a.facing = 1;
  b.facing = c.facing = bx < 700 ? 1 : -1;
  return { s, a, b, c };
}
/** Press one button for a frame, then hold nothing for n frames. */
function press(s: GameState, id: number, btn: number, n: number, other: Record<number, number> = {}) {
  const ev = run(s, 1, { [id]: btn, ...other });
  return ev.concat(run(s, n, { [id]: 0, ...Object.fromEntries(Object.keys(other).map((k) => [k, 0])) }));
}
const hitsOn = (ev: GameEvent[], v: number) => ev.filter((e) => e.k === 'hit' && e.v === v).length;

test('a light hits only the closest fighter in the arc; the one behind is untouched', () => {
  const { s } = crowd(740, 760); // C stands right behind B, inside the jab's box
  const ev = press(s, 1, B.LIGHT, 30);
  assert.equal(hitsOn(ev, 2), 1, 'B (closest) is hit');
  assert.equal(hitsOn(ev, 3), 0, 'C is not');
});

test('a heavy still hits everyone it touches', () => {
  const { s } = crowd(740, 770);
  const ev = press(s, 1, B.HEAVY, 40);
  assert.equal(hitsOn(ev, 2), 1);
  assert.equal(hitsOn(ev, 3), 1);
});

test('a light passes a fighter with i-frames and lands on the next one', () => {
  const { s, b } = crowd(740, 760);
  b.invuln = 60;
  const ev = press(s, 1, B.LIGHT, 30);
  assert.equal(hitsOn(ev, 2), 0);
  assert.equal(hitsOn(ev, 3), 1);
});

test('a combo link pushes half as far, keeps them grounded, and the attacker slides after them', () => {
  const { s, a, b } = crowd(760, 1200);
  b.damage = 80; // high damage: without stickiness the jab would pop them up and away
  const x0 = a.x;
  let ev: GameEvent[] = [];
  for (let i = 0; i < 30 && !ev.some((e) => e.k === 'hit'); i++) ev = run(s, 1, { 1: i === 0 ? B.LIGHT : 0 });
  const hit = ev.find((e) => e.k === 'hit')! as Extract<GameEvent, { k: 'hit' }>;
  assert.ok(hit, 'jab lands');
  assert.ok(b.grounded, 'B stays on the ground');
  assert.equal(b.vy, 0);
  const rad = (moveByName('jab').angle * Math.PI) / 180;
  assert.ok(Math.abs(Math.abs(b.vx) - Math.cos(rad) * hit.kb * 0.5) < 0.01, 'half knockback');
  assert.ok(a.stickPx > 0, 'slide queued toward B');
  const queued = a.stickPx;
  run(s, 20, {});
  assert.ok(a.x - x0 >= queued - 0.01, `A slid after B (${(a.x - x0).toFixed(1)} px, slide ${queued.toFixed(1)})`);
  assert.ok(b.x - a.x >= 40, 'bodies never end up stacked');
});

test('enders still launch (Stepping thrust at high damage)', () => {
  const { s, a, b } = crowd(760, 1200);
  b.damage = 120;
  const ev: GameEvent[] = [];
  // J J J: each press inside the combo window
  for (let i = 0; i < 90; i++) {
    const btn = i === 0 || i === 14 || i === 30 ? B.LIGHT : 0;
    ev.push(...run(s, 1, { 1: btn }));
    if (a.move === 'finisher' && ev.filter((e) => e.k === 'hit').length === 3) break;
  }
  assert.equal(a.move, 'finisher');
  assert.equal(hitsOn(ev, 2), 3);
  assert.ok(!b.grounded && b.vy < 0, 'the finisher launches');
});

test('whoever you hit becomes your focus; a neutral swing turns to them even when someone else is nearer', () => {
  const { s, a, b, c } = crowd(660, 1200); // B behind A (left)
  a.facing = -1;
  press(s, 1, B.LIGHT, 40);
  assert.equal(a.focus, 2);
  // B is now behind... put A facing the other way with C nearer on the right
  c.x = a.x + 50;
  b.x = a.x - 70;
  a.facing = 1;
  run(s, 1, { 1: B.LIGHT });
  assert.equal(a.facing, -1, 'turned to B, the focus');
  run(s, 40, {});
  // holding a direction away from the focus still wins
  a.focus = 2; a.focusAge = 0;
  c.x = a.x + 50; b.x = a.x - 70; a.facing = -1;
  run(s, 1, { 1: B.LIGHT | B.RIGHT });
  assert.equal(a.facing, 1, 'held D swings at C');
});

test('a swing at your focus from just out of reach closes the gap and lands; without focus it whiffs', () => {
  const jab = duelistNode('jab')!.hb!; // the Duelist's own box, not the shared unarmed one
  const reach = jab.x + jab.w / 2 + 20; // feet-to-feet distance where the jab just touches
  for (const focused of [true, false]) {
    const { s, a, b } = crowd(0, 1200);
    b.x = a.x + reach + 14;
    b.facing = -1;
    a.focus = focused ? 2 : -1;
    a.focusAge = 0;
    const ev = press(s, 1, B.LIGHT, 30);
    assert.equal(hitsOn(ev, 2), focused ? 1 : 0, focused ? 'nudged in and hit' : 'whiffed');
  }
});

test(`focus fades ${FOCUS_FRAMES} frames after your last contact, and a hit on someone else moves it`, () => {
  const { s, a, b, c } = crowd(740, 1200);
  press(s, 1, B.LIGHT, 30);
  assert.equal(liveFocus(s, a)?.id, 2);
  run(s, FOCUS_FRAMES + 5, {});
  assert.equal(liveFocus(s, a), null);
  b.x = 1250; c.x = a.x + 40; a.facing = 1;
  press(s, 1, B.LIGHT, 30);
  assert.equal(liveFocus(s, a)?.id, 3);
});

test('a tap of A/D away from your focus snaps it to the nearest fighter that way, even mid-swing', () => {
  const { s, a, b, c } = crowd(740, 1200);
  press(s, 1, B.LIGHT, 2); // hit lands later; focus B once it does
  run(s, 20, {});
  assert.equal(liveFocus(s, a)?.id, 2);
  c.x = a.x - 150;
  press(s, 1, B.LIGHT, 3); // mid-swing tap
  run(s, 1, { 1: B.LEFT });
  assert.equal(liveFocus(s, a)?.id, 3, 'tap A moved focus to C');
  run(s, 1, { 1: B.LEFT }); // still held: not a fresh tap, nothing changes
  run(s, 1, { 1: B.RIGHT }); // tap toward the opposite side: back to B
  assert.equal(liveFocus(s, a)?.id, 2);
  run(s, 1, { 1: B.RIGHT }); // pressing toward your focus never steals it
  assert.equal(liveFocus(s, a)?.id, 2);
  b.x = a.x + 60; c.x = a.x + 120;
  run(s, 1, { 1: 0 });
  run(s, 1, { 1: B.RIGHT });
  assert.equal(liveFocus(s, a)?.id, 2, 'C is further than B on the same side: stays on B');
});

test('parrying someone makes them your focus', () => {
  const { s, a, b } = crowd(745, 1200);
  b.facing = -1;
  step(s, { 1: B.LIGHT });
  while (a.moveFrame < a.mvStartup - 2) step(s, { 1: 0, 2: 0 });
  const ev = run(s, 4, { 1: 0, 2: B.SHIELD });
  assert.ok(ev.some((e) => e.k === 'parry'));
  assert.equal(b.focus, 1);
});

test('stick figures (other archetypes) get the same rules', () => {
  const s = createMatch([{ id: 1, name: 'A', arch: 'brawler' }, { id: 2, name: 'B', arch: 'warden' }, { id: 3, name: 'C', arch: 'skirmisher' }]);
  run(s, 5);
  const [a, b, c] = [P(s, 1), P(s, 2), P(s, 3)] as Player[];
  a.x = 700; b.x = 735; c.x = 750;
  for (const p of [a, b, c]) { p.vx = 0; p.y = a.y; }
  a.facing = 1;
  const ev = press(s, 1, B.LIGHT, 20);
  assert.equal(hitsOn(ev, 2), 1);
  assert.equal(hitsOn(ev, 3), 0);
  assert.ok(b.grounded);
});

console.log(`combo assist: ${passed} passed`);
