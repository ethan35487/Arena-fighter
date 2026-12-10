// Cosmetics: readability rules, lobby trim assignment, loadout clamps. Run: npx tsx test/cosmetics.test.ts
import assert from 'node:assert/strict';
import {
  ACCOUNT_COSMETICS, COSMETICS, DUELIST_COSMETICS, TRIMS, applyCosmetics, assignTrims, cleanCosmetics,
  lockedCosmeticsRemoved, validateCosmetics,
} from '../src/shared/cosmetics';
import { MOVE_UNLOCKS, sanitizeLoadout } from '../src/shared/progression';
import { createMatch } from '../src/shared/sim';
import { trimSlots } from '../src/shared/cosmetics';

let passed = 0;
function test(name: string, fn: () => void) {
  try { fn(); passed++; console.log('  ok  ' + name); } catch (e) { console.error('FAIL  ' + name); throw e; }
}

test('no cosmetic paints white, every chassis stays dark', () => validateCosmetics());

test('validator catches a white seam and a bright chassis', () => {
  assert.throws(() => validateCosmetics([{ ...DUELIST_COSMETICS[0], seam: { helmet: '<path stroke="{core}"/>' } }]));
  assert.throws(() => validateCosmetics([{ ...DUELIST_COSMETICS[0], palette: { chassis: '#8899AA' } }]));
});

test('ids are unique, namespaced, and avoid the move-unlock levels', () => {
  const ids = COSMETICS.map((c) => c.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.every((id) => id.startsWith('cosmetic:')));
  const moveLevels = new Set(MOVE_UNLOCKS.filter((u) => u.fighter === 'duelist').map((u) => u.level));
  assert.ok(DUELIST_COSMETICS.every((c) => c.level === 1 || !moveLevels.has(c.level)));
  assert.equal(Math.max(...DUELIST_COSMETICS.map((c) => c.level)), 20);
  assert.equal(ACCOUNT_COSMETICS[0].fighter, 'any');
});

test('assignTrims: earlier joiners win, leftovers get the next free trim, all unique', () => {
  const t = assignTrims([{ id: 'a', prefs: ['pink'] }, { id: 'b', prefs: ['pink', 'cyan'] }, { id: 'c', prefs: ['pink'] }, { id: 'd', prefs: [] }]);
  assert.deepEqual(t, { a: 'pink', b: 'cyan', c: 'yellow', d: 'green' });
  const eight = assignTrims(Array.from({ length: 8 }, (_, i) => ({ id: String(i), prefs: ['violet'] })));
  assert.equal(new Set(Object.values(eight)).size, 8);
  assert.equal(TRIMS.length, 8);
});

test('the sim gives every player a unique trim from their preference', () => {
  const s = createMatch([
    { id: 1, name: 'A', arch: 'duelist', loadout: { moves: {}, perks: [], cosmetics: { trim: 'green' } } },
    { id: 2, name: 'B', arch: 'duelist', loadout: { moves: {}, perks: [], cosmetics: { trim: 'green' } } },
    { id: 3, name: 'C', arch: 'brawler' },
  ] as never);
  const trims = s.players.map((p) => TRIMS[p.trim].id);
  assert.deepEqual(trims, ['green', 'pink', 'cyan']);
});

test('server clamp keeps only known slots and ids for that fighter', () => {
  const c = cleanCosmetics('duelist', { trim: 'cyan', visor: 'cosmetic:duelist.visor.twin', smear: 'cosmetic:nope', hack: 'x', chassis: 'cosmetic:any.chassis.void' });
  assert.deepEqual(c, { trim: 'cyan', visor: 'cosmetic:duelist.visor.twin', chassis: 'cosmetic:any.chassis.void' });
  assert.deepEqual(cleanCosmetics('brawler', { visor: 'cosmetic:duelist.visor.twin', trim: 'white' }), {});
  assert.deepEqual(sanitizeLoadout('duelist', { cosmetics: { trim: 'pink', seams: 'cosmetic:duelist.seams.overcharged' } }).cosmetics, { trim: 'pink', seams: 'cosmetic:duelist.seams.overcharged' });
});

test('client drops locked cosmetics but always keeps the trim', () => {
  const lv = 5;
  const out = lockedCosmeticsRemoved('duelist', { trim: 'violet', smear: 'cosmetic:duelist.smear.shard', seams: 'cosmetic:duelist.seams.overcharged' }, (u) => u.level <= lv);
  assert.deepEqual(out, { trim: 'violet', smear: 'cosmetic:duelist.smear.shard' });
});

test('applyCosmetics swaps palette and seams, falls back on locked items, and never touches core', () => {
  const rig = {
    palette: { chassis: '#2F3B4D', chassisHi: '#4A5970', chassisLo: '#19202B', trim: '#FF2E63', trimLo: '#6E1530', core: '#FFFFFF' },
    parts: { helmet: { seam: 'old' }, torso: { seam: '<path stroke-width="2"/>' }, thigh: { seam: '' }, upperArm: { seam: '' }, blade: { seam: '<path stroke-width="1.3"/>', hot: { base: '', seam: '<path stroke-width="2.2"/>' } } },
  };
  const look = applyCosmetics(rig, { trim: 'cyan', chassis: 'cosmetic:duelist.chassis.abyss', visor: 'cosmetic:duelist.visor.twin', seams: 'cosmetic:duelist.seams.overcharged', smear: 'cosmetic:duelist.smear.glitch' });
  assert.equal(look.rig.palette.trim, '#1DDCFF');
  assert.equal(look.rig.palette.chassis, '#1C2340');
  assert.equal(look.rig.palette.core, '#FFFFFF');
  assert.ok(look.rig.parts.helmet.seam!.includes('M 8 -25'));
  assert.ok(look.rig.parts.blade.hot!.seam!.includes('stroke-width="3.19"'));
  assert.equal(look.smear, 'glitch');
  assert.ok(look.mastered);
  const locked = applyCosmetics(rig, { smear: 'cosmetic:duelist.smear.glitch' }, (c) => c.level <= 3);
  assert.equal(locked.smear, 'arc');
  assert.equal(rig.palette.trim, '#FF2E63', 'base rig is not mutated');
});

test('front view uses its own visor and seam art, side view is unchanged', () => {
  const rig = { palette: { chassis: '#2F3B4D', chassisHi: '#4A5970', chassisLo: '#19202B', trim: '#FF2E63', trimLo: '#6E1530', core: '#FFFFFF' }, parts: { helmet: { seam: 'side' }, torso: { seam: '' }, thigh: { seam: '' }, upperArm: { seam: '' }, helmetF: { seam: 'front' }, torsoF: { seam: '' }, thighF: { seam: '' }, upperArmF: { seam: '' } } };
  const loadout = { visor: 'cosmetic:duelist.visor.chevron', seams: 'cosmetic:duelist.seams.circuit' };
  const front = applyCosmetics(rig, loadout, () => true, 'front').rig;
  assert.ok(front.parts.helmetF.seam!.includes('M -11 -27'));
  assert.equal(front.parts.helmet.seam, 'side', 'side helmet untouched in the front view');
  assert.ok(front.parts.torsoF.seam!.includes('circle'));
  assert.equal(applyCosmetics(rig, loadout).rig.parts.helmetF.seam, 'front', 'side view leaves the front helmet alone');
  const slit = applyCosmetics(rig, { visor: 'cosmetic:duelist.visor.slit' }, () => true, 'front').rig;
  assert.equal(slit.parts.helmetF.seam, 'front', 'slit keeps the rig default front visor');
});

test('lobby trim swatches match the colours used in the match', () => {
  const prefs = ['cyan', 'cyan', 'yellow'];
  const lobby = trimSlots(prefs);
  const s = createMatch(prefs.map((t, i) => ({ id: i + 1, name: 'P' + i, arch: 'duelist' as const, loadout: { moves: {}, perks: [], cosmetics: { trim: t } } })));
  assert.deepEqual(s.players.map((p) => p.trim), lobby);
  assert.equal(new Set(lobby).size, 3);
});

console.log(`cosmetics: ${passed} passed`);
