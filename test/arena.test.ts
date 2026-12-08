// Bigger arena (Ethan, 8 Dec): 2 to 4 players keep Neon Foundry, 5+ get the wide Foundry XL. Plus the per-player
// camera (weighted framing, readable zoom limits, deadband, combo nudge).
// Run: npx tsx test/arena.test.ts
import assert from 'node:assert/strict';
import { createMatch, step, stageOf, GameState, PlayerSetup } from '../src/shared/sim';
import { STAGES, stageFor, VIEW_W, VIEW_H, PLAYER_H } from '../src/shared/stage';
import { cameraTarget, CameraRig, zoomLimits, framingWeight, camBounds, FIGHTER_WORLD_PX, MIN_FIGHTER_PX, MAX_FIGHTER_PX, CamFighter, CamTarget } from '../src/client/camera';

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

const setups = (n: number): PlayerSetup[] => Array.from({ length: n }, (_, i) => ({ id: i + 1, name: 'P' + i, arch: 'duelist' }));
const S = STAGES.foundry;
const XL = STAGES.foundryXL;
const deckW = (st = S) => st.platforms[0].x2 - st.platforms[0].x1;
const view = (c: CamTarget) => ({ l: c.x - VIEW_W / 2 / c.zoom, r: c.x + VIEW_W / 2 / c.zoom, t: c.y - VIEW_H / 2 / c.zoom, b: c.y + VIEW_H / 2 / c.zoom });
const inView = (c: CamTarget, f: CamFighter) => { const v = view(c); return f.x > v.l && f.x < v.r && f.y - PLAYER_H > v.t && f.y < v.b; };

// ---------------------------------------------------------------- stages

test('2 to 4 players play on Neon Foundry, 5 to 8 on Foundry XL', () => {
  for (let n = 1; n <= 8; n++) {
    const s = createMatch(setups(n));
    assert.equal(s.stage, n >= 5 ? 'foundryXL' : 'foundry', `${n} players`);
    assert.equal(stageOf(s), stageFor(n));
  }
});

test('the XL deck is 1600 px, two thirds wider than the small one', () => {
  assert.equal(deckW(XL), 1600);
  assert.ok(Math.abs(deckW(XL) / deckW(S) - 5 / 3) < 0.01);
});

test('XL blast zones sit as far from the deck as the small stage (same KO percentages)', () => {
  const m = (st = S) => ({ l: st.platforms[0].x1 - st.blast.l, r: st.blast.r - st.platforms[0].x2, b: st.blast.b - st.platforms[0].y });
  assert.deepEqual(m(XL), m(S));
  const top = (st = S) => Math.min(...st.platforms.map((p) => p.y)) - st.blast.t;
  assert.equal(top(XL), top(S));
});

test('every XL platform is one full jump above the one below it', () => {
  const JUMP_RISE = (16 * 16) / (2 * 0.75); // JUMP_V^2 / 2g = 170 px
  const ys = [...new Set(XL.platforms.map((p) => p.y))].sort((a, b) => b - a);
  for (let i = 1; i < ys.length; i++) assert.ok(ys[i - 1] - ys[i] <= JUMP_RISE - 15, `tier gap ${ys[i - 1] - ys[i]}`);
});

test('respawn and weapon spawns sit on XL platforms, inside the sudden-death minimum', () => {
  for (const sp of [...XL.respawn, ...XL.weaponSpawns]) {
    assert.ok(XL.platforms.some((p) => sp.x > p.x1 && sp.x < p.x2 && sp.y <= p.y && p.y - sp.y <= 10), `${sp.x},${sp.y}`);
    assert.ok(sp.x > XL.blastMin.l && sp.x < XL.blastMin.r && sp.y > XL.blastMin.t);
  }
});

test('8 players spawn spread across the XL deck, facing the middle, and stand there', () => {
  const s = createMatch(setups(8));
  for (let i = 0; i < 30; i++) step(s, {});
  const xs = s.players.map((p) => p.x);
  for (let i = 1; i < xs.length; i++) assert.ok(xs[i] - xs[i - 1] >= 180, 'about 200 px each');
  for (const p of s.players) {
    assert.ok(p.grounded && p.y === XL.platforms[0].y, 'on the deck');
    assert.equal(p.facing, p.x < XL.centerX ? 1 : -1);
  }
});

test('XL sudden death shrinks to its own minimum', () => {
  const s = createMatch(setups(6), { ...createMatch(setups(6)).config, suddenDeathSeconds: 1, suddenDeathShrinkSeconds: 1 });
  for (let i = 0; i < 200; i++) step(s, {});
  assert.deepEqual(s.blast, XL.blastMin);
});

test('a fighter knocked past the XL side zone is KOd there, not at the old small-stage line', () => {
  const s: GameState = createMatch(setups(5));
  for (let i = 0; i < 5; i++) step(s, {});
  const p = s.players[4];
  p.x = 2000 + 20; // past the small stage's right zone (1920) but well inside XL's (2740)
  p.y = 800; p.grounded = false;
  step(s, {});
  assert.notEqual(p.mode, 'dead');
  p.x = XL.blast.r + 30;
  step(s, {});
  assert.equal(p.mode, 'dead');
});

// ---------------------------------------------------------------- camera

const me = (x: number, y = XL.platforms[0].y): CamFighter => ({ x, y, me: true });
const foe = (x: number, y = XL.platforms[0].y, focus = false): CamFighter => ({ x, y, focus });

test('zoom limits keep fighters 80 to 130 screen px tall', () => {
  for (const scale of [0.6, 0.85, 1, 1.2, 1.6]) {
    for (const st of [S, XL]) {
      const { min, max } = zoomLimits(st, scale);
      assert.ok(FIGHTER_WORLD_PX * min * scale >= MIN_FIGHTER_PX - 1e-9, `min at ${scale}`);
      assert.ok(max >= min);
      if (max > min) assert.ok(FIGHTER_WORLD_PX * max * scale <= MAX_FIGHTER_PX + 1e-9, `max at ${scale}`);
      assert.ok(min >= st.camera.minZoom);
    }
  }
});

test('two close fighters: the camera zooms in on them', () => {
  const c = cameraTarget([me(1250), foe(1350)], XL, 1.2);
  assert.ok(c.zoom > 1.2, `zoom ${c.zoom}`);
  assert.ok(inView(c, me(1250)) && inView(c, foe(1350)));
});

test('a spread crowd on a big screen: the whole XL deck fits', () => {
  const pts = [me(560), foe(1300), foe(2040), foe(800, 750), foe(1840, 750)];
  const c = cameraTarget(pts, XL, 1.4);
  for (const f of pts) assert.ok(inView(c, f));
});

test('you are always in shot, even when the crowd is far wider than the view', () => {
  for (const x of [520, 900, 1300, 2080]) {
    const pts = [me(x), foe(560), foe(2040), foe(1300, 450), foe(-100, 300)];
    const c = cameraTarget(pts, XL, 0.85); // small laptop: readability floor stops it fitting everyone
    assert.ok(inView(c, pts[0]), `me at ${x}`);
  }
});

test('stragglers pull the frame less than fighters near you', () => {
  assert.equal(framingWeight(foe(1500), me(1300)), 1);
  assert.ok(framingWeight(foe(2600, 300), me(700)) < 0.5);
  assert.equal(framingWeight(foe(2600, 300, true), me(700)), 1, 'your focus target always counts fully');
  const near = cameraTarget([me(1000), foe(1300)], XL, 1);
  const withFar = cameraTarget([me(1000), foe(1300), foe(2500, 200)], XL, 1);
  const allFull = (2500 + 1000) / 2;
  assert.ok(withFar.x < allFull - 150, 'the far fighter does not drag the centre to the midpoint');
  assert.ok(withFar.x >= near.x);
});

test('the view never leaves the blast zones or sinks far under the deck', () => {
  const b = camBounds(XL);
  for (const pts of [[me(-120, 300)], [me(2700, 1400)], [me(1300, -350)]]) {
    const v = view(cameraTarget(pts, XL, 1));
    assert.ok(v.l >= b.l - 1e-6 && v.r <= b.r + 1e-6 && v.t >= b.t - 1e-6 && v.b <= b.b + 1e-6);
  }
});

test('the small stage never zooms out past the old fixed view', () => {
  const c = cameraTarget([me(330), foe(1270), foe(800, 310)], S, 1.5);
  assert.ok(c.zoom >= 1);
});

test('combo nudge pushes in about 5% towards your focus target', () => {
  const pts = [me(1000), foe(1100, undefined, true), foe(1700)];
  const calm = cameraTarget(pts, XL, 1);
  const hot = cameraTarget(pts, XL, 1, true);
  assert.ok(Math.abs(hot.zoom / calm.zoom - 1.05) < 0.001);
  assert.ok(Math.abs(hot.x - 1050) < Math.abs(calm.x - 1050));
});

test('zoom deadband: a small change in spread does not move the zoom; a real one does, over about half a second', () => {
  const rig = new CameraRig();
  rig.update({ x: 1300, y: 700, zoom: 1.2 }, 1 / 60, XL);
  for (let i = 0; i < 60; i++) rig.update({ x: 1300, y: 700, zoom: 1.2 * 1.03 }, 1 / 60, XL);
  assert.equal(rig.cur!.zoom, 1.2, 'within the deadband: no pumping');
  let frames = 0;
  while (Math.abs(rig.cur!.zoom - 1.0) > 0.01 && frames < 300) { rig.update({ x: 1300, y: 700, zoom: 1.0 }, 1 / 60, XL); frames++; }
  assert.ok(frames >= 15 && frames <= 45, `settled in ${frames} frames`);
});

test('the pan is quicker than the zoom', () => {
  const rig = new CameraRig();
  rig.update({ x: 1000, y: 700, zoom: 1.2 }, 1 / 60, XL);
  for (let i = 0; i < 15; i++) rig.update({ x: 1300, y: 700, zoom: 0.9 }, 1 / 60, XL);
  const panDone = (rig.cur!.x - 1000) / 300;
  const zoomDone = Math.log(1.2 / rig.cur!.zoom) / Math.log(1.2 / 0.9);
  assert.ok(panDone > zoomDone, `pan ${panDone.toFixed(2)} vs zoom ${zoomDone.toFixed(2)}`);
});

console.log(`arena: ${passed} passed`);
