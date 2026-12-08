// The menu/lobby fighter's idle: it must actually move over its loop and return to the same pose.
// Run: npx tsx test/duelistFront.test.ts
import assert from 'node:assert/strict';
import { MENU_LOOP, menuFrame } from '../src/fighters/duelistFront';

const pose = (t: number) => JSON.stringify([menuFrame(t).root, menuFrame(t).local]);

assert.notEqual(pose(0), pose(MENU_LOOP / 2), 'idle moves within the loop');
assert.notEqual(pose(0), pose(5.3), 'wrist turn plays');
assert.equal(pose(1), pose(1 + MENU_LOOP), 'idle loops seamlessly');
console.log('  ok  menu idle animates and loops');
