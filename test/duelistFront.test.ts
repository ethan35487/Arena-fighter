// The menu/lobby fighter's idle: it must actually move over its loop and return to the same pose.
// Run: npx tsx test/duelistFront.test.ts
import assert from 'node:assert/strict';
import { MENU_LOOP, menuFrame } from '../src/fighters/duelistFront';

const pose = (t: number) => JSON.stringify([menuFrame(t).root, menuFrame(t).local]);

assert.notEqual(pose(0), pose(MENU_LOOP / 2), 'idle moves within the loop');
assert.notEqual(pose(0), pose(5.3), 'wrist turn plays');
assert.equal(pose(1), pose(1 + MENU_LOOP), 'idle loops seamlessly');
console.log('  ok  menu idle animates and loops');

// Feet stay planted through the weight shift: under 1 screen px at the menu's 2.4x scale.
const MAX_SLIDE = 1 / 2.4; // rig px
for (const id of ['foot_r', 'foot_l']) {
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 0; i <= 240; i++) {
    const w = menuFrame((i / 240) * MENU_LOOP).world[id];
    xs.push(w.x);
    ys.push(w.y);
  }
  assert.ok(Math.max(...xs) - Math.min(...xs) < MAX_SLIDE, `${id} slides sideways`);
  assert.ok(Math.max(...ys) - Math.min(...ys) < MAX_SLIDE, `${id} lifts or sinks`);
}
console.log('  ok  menu idle keeps both feet planted');
