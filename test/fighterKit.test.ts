// Fighter kits (fighterKit.ts): the sim's per-fighter behaviour comes from kit data, not archetype checks.
// The refactor that introduced kits changed no behaviour, so these pin the kit numbers to the values the sim had
// hard-coded, check every name a kit refers to exists, and check each archetype gets exactly its kit's traits.
// Run: npx tsx test/fighterKit.test.ts
import assert from 'node:assert/strict';
import { ARCHETYPES, createMatch, step } from '../src/shared/sim';
import type { Arch, GameEvent, GameState } from '../src/shared/sim';
import { B } from '../src/shared/input';
import { moveByName } from '../src/shared/moves';
import { DUELIST_TREE } from '../src/shared/duelistTree';
import { DUELIST_ENDERS } from '../src/shared/enders';
import { HEAVY_LINK_MAX_DAMAGE, KITS, isKitLight, kitEnder, kitNode, kitOf } from '../src/shared/fighterKit';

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

/** Missing ids keep their last mask, so the default inputs let go of everything. */
function run(s: GameState, frames: number, inputs: Record<number, number> = { 1: 0, 2: 0 }) {
  const ev: GameEvent[] = [];
  for (let i = 0; i < frames; i++) {
    step(s, inputs);
    ev.push(...s.events);
  }
  return ev;
}

/** A (arch under test) and a Duelist B, `gap` px apart, facing each other, settled. */
function duel(arch: Arch, gap: number) {
  const s = createMatch([{ id: 1, name: 'A', arch }, { id: 2, name: 'B', arch: 'duelist' }]);
  run(s, 5);
  const [a, b] = s.players;
  b.x = a.x + gap;
  a.facing = 1;
  b.facing = -1;
  run(s, 30);
  return { s, a, b };
}

test('the Duelist kit keeps the numbers the sim had hard-coded', () => {
  const k = KITS.duelist;
  assert.equal(k.parryWindow, 16);
  assert.equal(k.cancelWindow, 12);
  assert.equal(k.airDashes, 1);
  assert.equal(k.finisherChain, 2);
  assert.equal(k.lightOpener, 'jab');
  assert.deepEqual([...k.lightClips!].sort(), ['hhl', 'hl', 'hll', 'l1', 'l2', 'l3', 'lhl']);
  assert.deepEqual([...k.noLightCancel!].sort(), ['downLight', 'upLight']);
  assert.deepEqual([...k.stickyLinks].sort(), ['ghostStep', 'hl', 'jab', 'sideLight']);
  assert.deepEqual([...k.heavyLinks!.moves].sort(), ['hh', 'sideHeavy']);
  assert.equal(k.heavyLinks!.maxDamage, 80);
  assert.equal(HEAVY_LINK_MAX_DAMAGE, 80);
  assert.deepEqual([...k.heavyLinks!.heldAtAnyDamage], ['hh']);
  assert.deepEqual([...k.fixedLaunchLinks!], ['upHeavy']);
  assert.equal(k.heavyArmor, undefined);
  for (const flag of ['sameTierCancel', 'cancelOnBlock', 'dashAttacks', 'airDashCancel', 'attackMomentum', 'parryCancel', 'feint', 'airOverheads'] as const) {
    assert.equal(k[flag], true, flag);
  }
});

test('the Duelist kit reads the same frame data and enders the sim did (same tables, not copies)', () => {
  assert.equal(KITS.duelist.tree, DUELIST_TREE);
  assert.equal(KITS.duelist.enders, DUELIST_ENDERS);
  for (const name of Object.keys(DUELIST_TREE)) assert.equal(kitNode({ arch: 'duelist' }, name), DUELIST_TREE[name]);
  for (const name of Object.keys(DUELIST_ENDERS)) assert.equal(kitEnder({ arch: 'duelist' }, name), DUELIST_ENDERS[name]);
});

test('the travelling string moves keep their old root motion', () => {
  assert.deepEqual(DUELIST_TREE.hlh.travel, { at: 0, vx: 11 }); // Passing moon-cut: slides through at the strike
  assert.deepEqual(DUELIST_TREE.lhl.travel, { at: -2, vx: 3, vy: -8 }); // Sky-piercer: hops 2f before the strike
  assert.deepEqual(DUELIST_TREE.hhh.travel, { at: -8, vx: 3, vy: -7 }); // Rending leap: hops 8f before the strike
  const travelling = Object.entries(DUELIST_TREE).filter(([, n]) => n.travel).map(([k]) => k).sort();
  assert.deepEqual(travelling, ['hhh', 'hlh', 'lhl']);
});

test('the placeholder fighters keep their old traits and nothing of the Duelist\'s', () => {
  assert.equal(KITS.brawler.heavyArmor, 8);
  assert.equal(KITS.skirmisher.airDashes, 2);
  assert.equal(KITS.warden.parryWindow, 19);
  for (const arch of ['brawler', 'skirmisher', 'warden'] as const) {
    const k = KITS[arch];
    if (arch !== 'warden') assert.equal(k.parryWindow, 11, arch);
    if (arch !== 'skirmisher') assert.equal(k.airDashes, 1, arch);
    assert.equal(k.cancelWindow, 6, arch);
    assert.equal(k.tree ?? k.enders ?? k.lightOpener ?? k.finisherChain ?? k.heavyLinks ?? k.fixedLaunchLinks, undefined, arch);
    assert.deepEqual([...k.stickyLinks].sort(), ['ghostStep', 'hl', 'jab', 'sideLight'], arch);
    for (const flag of ['sameTierCancel', 'cancelOnBlock', 'dashAttacks', 'airDashCancel', 'attackMomentum', 'parryCancel', 'feint', 'airOverheads'] as const) {
      assert.equal(k[flag], false, `${arch} ${flag}`);
    }
  }
});

test('every archetype has a kit, and every move a kit names exists', () => {
  const known = (name: string) => !!moveByName(name);
  for (const arch of ARCHETYPES) {
    const k = KITS[arch];
    assert.ok(k, arch);
    const names = [
      ...(k.lightOpener ? [k.lightOpener] : []),
      ...k.stickyLinks, ...(k.noLightCancel ?? []), ...(k.fixedLaunchLinks ?? []),
      ...(k.heavyLinks ? [...k.heavyLinks.moves, ...k.heavyLinks.heldAtAnyDamage] : []),
      ...Object.keys(k.tree ?? {}), ...Object.keys(k.enders ?? {}),
    ];
    for (const n of names) assert.ok(known(n), `${arch}: unknown move ${n}`);
    for (const n of Object.keys(k.enders ?? {})) assert.ok(k.tree?.[n]?.ends, `${arch}: ender ${n} must end a string in the tree`);
    for (const [n, node] of Object.entries(k.tree ?? {})) {
      for (const r of Object.values(node.routes ?? {})) assert.ok(r === 'finisher' || k.tree![r], `${arch}: ${n} routes to ${r}, not in the tree`);
    }
  }
});

test('light swings are the tree\'s light clips only', () => {
  assert.ok(isKitLight({ arch: 'duelist' }, 'jab'));
  assert.ok(isKitLight({ arch: 'duelist' }, 'hhl'));
  assert.ok(!isKitLight({ arch: 'duelist' }, 'sideHeavy'));
  assert.ok(!isKitLight({ arch: 'duelist' }, 'airLight')); // in the tree, but its clip isn't a grounded light
  assert.ok(!isKitLight({ arch: 'brawler' }, 'jab')); // no tree: nothing moves like a Duelist light
});

for (const arch of ARCHETYPES) {
  const k = kitOf({ arch });
  test(`${arch}: L in a heavy's windup ${k.parryCancel ? 'parry-cancels into guard' : 'does nothing (no parry-cancel)'}`, () => {
    const { s, a } = duel(arch, 300);
    run(s, 1, { 1: B.HEAVY });
    run(s, 3);
    assert.equal(a.mode, 'attack');
    run(s, 1, { 1: B.SHIELD });
    const mode = s.players[0].mode; // read afresh: the assert above narrowed a.mode
    assert.equal(mode === 'shield', k.parryCancel, `mode ${mode}`);
  });

  test(`${arch}: K in a ground dash ${k.dashAttacks ? 'is the dash attack' : 'waits for the dash to end'}`, () => {
    const { s, a } = duel(arch, 600);
    run(s, 1, { 1: B.RIGHT | B.DASH });
    run(s, 3, { 1: B.RIGHT });
    run(s, 1, { 1: B.RIGHT | B.HEAVY });
    assert.equal(a.mode === 'attack' && a.move === 'dashThrust', k.dashAttacks, `mode ${a.mode} ${a.move}`);
  });

  test(`${arch}: ${k.airDashes} air dash${k.airDashes > 1 ? 'es' : ''} per jump`, () => {
    const { s, a } = duel(arch, 600);
    run(s, 3, { 1: B.JUMP });
    run(s, 4);
    assert.equal(a.airDashes, k.airDashes);
    let dashes = 0;
    for (;;) {
      assert.ok(!a.grounded, 'still in the air');
      const before = a.airDashes;
      run(s, 1, { 1: B.UP | B.DASH });
      if (a.airDashes === before) break;
      dashes++;
      run(s, 12); // the up dash runs out (11f)...
      a.dashCd = 0; // ...and the cooldown is skipped: this counts air dashes, not cooldown
    }
    assert.equal(dashes, k.airDashes);
  });

  test(`${arch}: a ${k.parryWindow}f base parry window (plus the grace)`, () => {
    const { s, a, b } = duel(arch, 300);
    run(s, 1, { 1: B.SHIELD });
    run(s, 1); // a tap: L up, the window keeps running as a parry
    const pressedAt = a.shieldPressFrame;
    while (a.mode === 'parry') run(s, 1);
    assert.equal(s.frame - pressedAt - 1, k.parryWindow + 4, 'window + PARRY_GRACE');
    assert.ok(b.mode === 'idle');
  });
}

test('brawler heavies soak a hit up to its armour; a Duelist heavy does not', () => {
  for (const arch of ['brawler', 'duelist'] as const) {
    const { s, a } = duel(arch, 70);
    run(s, 1, { 1: 0, 2: B.LIGHT }); // B's light (3 dmg) lands ~15f from now...
    run(s, 7);
    const ev = run(s, 1, { 1: B.HEAVY, 2: 0 }); // ...inside the windup of the heavy A starts now
    ev.push(...run(s, 12));
    const armour = ev.some((e) => e.k === 'armor' && e.v === a.id);
    assert.equal(armour, arch === 'brawler', `${arch} armour event`);
  }
});

console.log(`fighterKit: ${passed} passed`);
