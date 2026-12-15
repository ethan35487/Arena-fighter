// Combo ender confirm shapes (src/client/enderFx.ts): each job gets its own shape, pointing the way the foe goes.
// Run: npx tsx test/enderFx.test.ts
import assert from 'node:assert/strict';
import { enderPlan, crushBlockPlan } from '../src/client/enderFx';
import type { EnderKind } from '../src/shared/enders';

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

const TRIM = 0xff2e63;
const KINDS: EnderKind[] = ['space', 'kill', 'launcher', 'splat', 'guardCrush', 'switch', 'crowd'];
const att = (facing: number) => ({ x: 100, y: 400, facing });
const vic = (facing: number) => ({ x: 100 + 46 * facing, y: 400, facing: -facing });
const plan = (k: EnderKind, facing = 1) => enderPlan(k, 100 + 40 * facing, 360, att(facing), vic(facing), TRIM);
const shape = (k: EnderKind) => plan(k).fx.map((f) => `${f.kind}:${f.dir?.toFixed(2) ?? ''}`).join(',');

test('every job has its own confirm shape', () => {
  const shapes = KINDS.map(shape);
  assert.equal(new Set(shapes).size, KINDS.length, shapes.join(' | '));
});

test('shapes point the way the foe goes', () => {
  for (const facing of [1, -1]) {
    const up = plan('launcher', facing).fx.find((f) => f.kind === 'beam')!;
    assert.ok(Math.sin(up.dir!) < -0.99, 'launcher column rises');
    assert.ok(plan('launcher', facing).kick.dy < 0, 'launcher kicks up');
    const slam = enderPlan('splat', 0, 0, att(facing), { ...vic(facing), y: 300, vy: 16 }, TRIM).fx.find((f) => f.kind === 'beam')!;
    assert.ok(Math.sin(slam.dir!) > 0.99, 'a splat in the air streaks downward');
    const wave = plan('splat', facing).fx.find((f) => f.kind === 'floorwave')!;
    assert.equal(wave.y, 400, 'splat wave sits on the foe\'s feet');
    assert.ok(plan('splat', facing).kick.dy > 0, 'splat kicks down');
    const push = plan('space', facing).fx.find((f) => f.kind === 'beam')!;
    assert.ok(Math.cos(push.dir!) * facing > 0.99, 'safe push streak points forward');
    const arc = plan('switch', facing).fx.find((f) => f.kind === 'arc')!;
    assert.equal(arc.dir, facing, 'switch arc starts on the foe\'s side');
    assert.ok(plan('switch', facing).kick.dx * facing < 0, 'switch kicks backwards');
    const crowd = plan('crowd', facing).fx.filter((f) => f.kind === 'beam').map((f) => Math.round(Math.cos(f.dir!)));
    assert.deepEqual(crowd.sort(), [-1, 1], 'crowd clear streaks out both sides');
  }
});

test('only kill moves flash the screen; effects stay in the attacker\'s trim', () => {
  for (const k of KINDS) {
    const p = plan(k);
    assert.equal(p.flash, k === 'kill', `${k} flash`);
    assert.ok(p.fx.every((f) => f.color === TRIM), `${k} trim only`);
    assert.ok(p.kick.px > 0, `${k} kicks`);
  }
});

test('a blocked guard crush shows white guard shards', () => {
  const p = crushBlockPlan(0, 0, att(1), 0x00ffff);
  assert.ok(p.fx.some((f) => f.kind === 'shards' && f.color === 0xffffff));
});

console.log(`enderFx: ${passed} passed`);
