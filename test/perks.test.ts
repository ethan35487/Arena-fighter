// Loadout perk tests. Run: npx tsx test/perks.test.ts
import assert from 'node:assert/strict';
import { createMatch, step, GameState } from '../src/shared/sim';
import { B } from '../src/shared/input';
import { PERKS, PERK_PRESETS, MAX_PERKS, perkMods, sanitizePerks } from '../src/shared/perks';
import { emptyLoadout } from '../src/shared/progression';

const lo = (perks: string[]) => ({ ...emptyLoadout(), perks });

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
const run = (s: GameState, n: number, inp: (f: number) => Record<number, number> = () => ({})) => { for (let i = 0; i < n; i++) step(s, inp(i)); };
const duo = (perksA: string[], perksB: string[] = []) =>
  createMatch([{ id: 1, name: 'A', arch: 'duelist', loadout: lo(perksA) }, { id: 2, name: 'B', arch: 'duelist', loadout: lo(perksB) }]);

test('every preset is a legal loadout that survives sanitising', () => {
  for (const pr of PERK_PRESETS) assert.deepEqual(sanitizePerks(pr.perks, 'duelist'), pr.perks, pr.name);
});

test('every perk has an upside and a cost, within the multiplier caps', () => {
  for (const p of PERKS) {
    assert.ok(p.plus && p.minus, p.id);
    const keys = Object.keys(p.mods);
    assert.ok(keys.length >= 2, `${p.id} needs a plus and a minus`);
    for (const [k, v] of Object.entries(p.mods)) {
      if (!k.endsWith('Mul')) continue;
      const cap = /dmg|Kb/i.test(k) ? 0.15 : 0.35;
      assert.ok(Math.abs((v as number) - 1) <= cap + 1e-9, `${p.id}.${k}`);
    }
  }
  assert.ok(PERKS.length >= 8 && PERKS.length <= 12);
  assert.equal(PERKS.filter((p) => p.level === 0).length, MAX_PERKS, 'a new player can fill every slot');
});

test('loadouts are clamped: 3 max, one per tag, known ids, fighter exclusions', () => {
  assert.deepEqual(sanitizePerks(['perk:snap-dash', 'perk:phase-step', 'perk:bulwark', 'nope', 'perk:chain-link', 'perk:overclock'], 'duelist'), ['perk:snap-dash', 'perk:bulwark', 'perk:chain-link']);
  assert.deepEqual(sanitizePerks(['perk:iron-frame'], 'brawler'), []);
  assert.deepEqual(sanitizePerks('perk:snap-dash', 'duelist'), []);
  assert.deepEqual(sanitizePerks(['perk:snap-dash', 'perk:snap-dash'], 'duelist'), ['perk:snap-dash']);
});

test('no perks means no change', () => {
  const m = perkMods([], 'warden');
  assert.equal(m.kbTakenMul, 1);
  assert.equal(m.dashCdAdd, 0);
});

test('Snap Dash: shorter cooldown, shorter dash', () => {
  const s = duo(['perk:snap-dash']);
  run(s, 5);
  const [a, b] = s.players;
  const ax = a.x, bx = b.x;
  step(s, { 1: B.DASH | B.RIGHT, 2: B.DASH | B.LEFT });
  run(s, 12, () => ({ 1: 0, 2: 0 }));
  assert.ok(Math.abs(a.x - ax) < Math.abs(b.x - bx), 'dash travels less');
  assert.ok(a.dashCd < b.dashCd, 'cooldown is shorter');
});

test('Bulwark / Hair Trigger change shield size', () => {
  const s = duo(['perk:bulwark'], ['perk:hair-trigger']);
  assert.ok(s.players[0].shieldHp > 100 && s.players[1].shieldHp < 100);
});

test('Anchor Core takes less knockback, Overclock deals more damage', () => {
  const hit = (perksA: string[], perksB: string[]) => {
    const s = duo(perksA, perksB);
    run(s, 5);
    const [a, b] = s.players;
    a.x = b.x - 60; a.facing = 1; b.damage = 50;
    step(s, { 1: B.HEAVY | B.RIGHT });
    run(s, 30, () => ({ 1: B.RIGHT })); // the Duelist heavy winds up for 20 frames
    const ev = { dmg: b.damage - 50, speed: Math.hypot(b.vx, b.vy) };
    return ev;
  };
  const base = hit([], []);
  const anchor = hit([], ['perk:anchor-core']);
  const over = hit(['perk:overclock'], []);
  assert.ok(base.dmg > 0, 'the heavy connected');
  assert.ok(over.dmg > base.dmg, `overclock ${over.dmg} vs ${base.dmg}`);
  assert.ok(anchor.speed < base.speed, `anchor ${anchor.speed} vs ${base.speed}`);
});

test('perks stay deterministic', () => {
  const script = (f: number) => ({ 1: f % 17 === 0 ? B.DASH | B.RIGHT : f % 9 === 0 ? B.LIGHT : B.RIGHT, 2: f % 13 === 0 ? B.JUMP : f % 7 === 0 ? B.HEAVY : B.LEFT });
  const mk = () => duo(['perk:featherframe', 'perk:chain-link', 'perk:overclock'], ['perk:anchor-core', 'perk:hair-trigger', 'perk:bounty-hunter']);
  const a = mk(), b = mk();
  run(a, 900, script);
  run(b, 900, script);
  assert.equal(JSON.stringify(a), JSON.stringify(b));
});

console.log(`\n${passed} perk tests passed`);
