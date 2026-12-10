// Bigger arena (Ethan, 8 Dec): 2 to 4 players keep Neon Foundry, 5+ get the wide Foundry XL. Plus the per-player
// camera (focused on you, calm zoom steps, deadzone, directional kick).
// Run: npx tsx test/arena.test.ts
import assert from 'node:assert/strict';
import { createMatch, step, stageOf, GameState, PlayerSetup } from '../src/shared/sim';
import { STAGES, stageFor, VIEW_W, VIEW_H, PLAYER_H } from '../src/shared/stage';
import { cameraWant, CameraRig, CamKick, zoomLimits, zoomSteps, camBounds, FIGHTER_WORLD_PX, MIN_FIGHTER_PX, MAX_FIGHTER_PX, CROWD_FLOOR, CROWD_PLAYERS, LEAN_MAX_X, CamFighter, CamTarget } from '../src/client/camera';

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

test('respawn points sit on XL platforms, inside the sudden-death minimum', () => {
  for (const sp of XL.respawn) {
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

const DECK = XL.platforms[0].y;
const me = (x: number, y = DECK, grounded = true): CamFighter => ({ x, y, me: true, grounded });
const foe = (x: number, y = DECK, focus = false): CamFighter => ({ x, y, focus });
const LAPTOP = 1366 / 1600;
/** Run your camera over a scenario: fighters(t) at each dt, returns every frame's view. */
function run(fighters: (t: number) => CamFighter[], seconds: number, dt: (i: number) => number = () => 1 / 60, hold = () => false) {
  const rig = new CameraRig();
  const out: { t: number; c: CamTarget; step: number }[] = [];
  for (let t = 0, i = 0; t < seconds; i++) {
    const pts = fighters(t);
    const c = rig.update(cameraWant(pts, XL, LAPTOP), dt(i), XL, LAPTOP, pts.find((f) => f.me), hold());
    out.push({ t, c: { ...c }, step: rig.step });
    t += dt(i);
  }
  return out;
}
const stepChanges = (r: { step: number }[]) => r.reduce((n, f, i) => n + (i && f.step !== r[i - 1].step ? 1 : 0), 0);

test('zoom limits keep fighters 120 to 170 screen px tall', () => {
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

test('a crowd of 6 or more widens the zoom floor a little, never below the crowd floor', () => {
  for (const scale of [0.85, 1, 1.2]) {
    const calm = zoomLimits(XL, scale);
    const crowd = zoomLimits(XL, scale, true);
    assert.ok(crowd.min < calm.min, `wider at ${scale}`);
    assert.ok(FIGHTER_WORLD_PX * crowd.min * scale >= MIN_FIGHTER_PX * CROWD_FLOOR - 1e-9);
    assert.equal(crowd.max, calm.max, 'the close end is unchanged');
  }
  assert.ok(CROWD_PLAYERS >= 6);
});

test('the camera stays on you and only leans towards the action', () => {
  const w = cameraWant([me(700), foe(900), foe(2000), foe(2300, 500)], XL, LAPTOP);
  assert.ok(w.x > 700 && w.x - 700 <= LEAN_MAX_X, `leans right a little, not to the crowd (${w.x})`);
  const alone = cameraWant([me(700), foe(2300)], XL, LAPTOP);
  assert.ok(alone.x > 700 && alone.x <= 700 + LEAN_MAX_X);
});

test('a duel zooms in close; a crowd around you steps out', () => {
  const steps = zoomSteps(XL, LAPTOP);
  const duel = run(() => [me(1300), foe(1420)], 3);
  assert.equal(duel.at(-1)!.step, steps.length - 1);
  const crowd = run(() => [me(1300), foe(900), foe(1700), foe(1100, 700), foe(1500, 700)], 3);
  assert.equal(crowd.at(-1)!.step, 0);
});

test('five fighters swirling round you never pump the zoom', () => {
  // they orbit inside the threat radius at different speeds for 10 s
  const r = run((t) => [me(1300), ...[0, 1, 2, 3, 4].map((k) => foe(1300 + Math.cos(t * (1.3 + k * 0.7) + k) * (150 + k * 60), DECK - Math.abs(Math.sin(t * (0.9 + k * 0.4))) * 160))], 10);
  assert.ok(stepChanges(r) <= 1, `${stepChanges(r)} step changes`);
  // after the first second the zoom never changes direction (no in-out wobble)
  const z = r.filter((f) => f.t > 1).map((f) => f.c.zoom);
  let flips = 0;
  for (let i = 2; i < z.length; i++) if ((z[i] - z[i - 1]) * (z[i - 1] - z[i - 2]) < -1e-12) flips++;
  assert.equal(flips, 0);
});

test('someone bouncing in and out of your threat radius does not move the zoom', () => {
  const r = run((t) => [me(1300), foe(1420), foe(Math.floor(t / 0.3) % 2 ? 1300 - 430 : 1300 - 700)], 6);
  assert.equal(stepChanges(r.filter((f) => f.t > 1.5)), 0);
});

test('the zoom steps out after about half a second of crowding, and back in only after a second', () => {
  let crowd = false;
  const r = run((t) => {
    crowd = t >= 3 && t < 6;
    return crowd ? [me(1300), foe(950), foe(1650), foe(1300, 650)] : [me(1300), foe(1420)];
  }, 9);
  const first = (pred: (f: { t: number; step: number }) => boolean) => r.find(pred)!.t;
  const out = first((f) => f.t > 3 && f.step < r[0].step) - 3;
  const back = first((f) => f.t > 6 && f.step === r[0].step) - 6;
  assert.ok(out >= 0.49 && out < 0.55, `out after ${out.toFixed(2)} s`);
  assert.ok(back >= 0.99 && back < 1.05, `in after ${back.toFixed(2)} s`);
});

test('the zoom holds while you are in hit-stun', () => {
  let stunned = false;
  const r = run((t) => (stunned = t > 2, t > 2 ? [me(1300)] : [me(1300), foe(950), foe(1650), foe(1300, 650)]), 5, undefined, () => stunned);
  assert.equal(stepChanges(r.filter((f) => f.t > 2)), 0);
});

test('small sways and a short hop do not move the camera', () => {
  const r = run((t) => [me(1300 + Math.sin(t * 6) * 35, DECK - Math.max(0, Math.sin(t * 3)) * 110, Math.sin(t * 3) <= 0)], 5);
  const late = r.filter((f) => f.t > 1);
  const xs = late.map((f) => f.c.x), ys = late.map((f) => f.c.y);
  assert.ok(Math.max(...xs) - Math.min(...xs) < 1, 'x still');
  assert.ok(Math.max(...ys) - Math.min(...ys) < 1, 'y still');
});

test('a full jump (170 px) moves the camera only a little vertically', () => {
  const r = run((t) => [me(1300, DECK - Math.max(0, Math.sin(t * 3)) * 170, Math.sin(t * 3) <= 0)], 6);
  const ys = r.filter((f) => f.t > 1).map((f) => f.c.y);
  assert.ok(Math.max(...ys) - Math.min(...ys) < 20, `bob ${(Math.max(...ys) - Math.min(...ys)).toFixed(1)}`);
});

test('you stay in shot during a fast launch', () => {
  const r = run((t) => [me(1300 - Math.min(t, 0.5) * 1800, DECK - Math.min(t, 0.5) * 700, false)], 0.7);
  for (const f of r) assert.ok(inView(f.c, me(1300 - Math.min(f.t, 0.5) * 1800, DECK - Math.min(f.t, 0.5) * 700)), `t ${f.t.toFixed(2)}`);
});

test('uneven frame rates give the same camera', () => {
  let seed = 7;
  const jitter = () => 1 / 144 + ((seed = (seed * 16807) % 2147483647) / 2147483647) * (1 / 20 - 1 / 144);
  const scene = (t: number) => [me(1000 + t * 120), foe(1150 + t * 120), foe(t < 2 ? 2400 : 1250)];
  const a = run(scene, 4).at(-1)!;
  const b = run(scene, 4, jitter).at(-1)!;
  assert.equal(a.step, b.step);
  assert.ok(Math.abs(a.c.x - b.c.x) < 6 && Math.abs(a.c.zoom - b.c.zoom) < 0.01, `${a.c.x}/${b.c.x} ${a.c.zoom}/${b.c.zoom}`);
});

test('camera kick goes along the hit, springs back, and is never random', () => {
  const k = new CamKick();
  k.hit(1, 0, 10);
  let peak = 0;
  for (let i = 0; i < 6; i++) { k.update(1 / 60); peak = Math.max(peak, k.x); assert.equal(k.y, 0); }
  assert.ok(peak > 8 && peak <= 10.01, `peak ${peak}`);
  for (let i = 0; i < 12; i++) k.update(1 / 60);
  assert.ok(Math.abs(k.x) < 1, 'settled within ~0.3 s');
});

test('the view never leaves the blast zones or sinks far under the deck', () => {
  const b = camBounds(XL);
  for (const pts of [[me(-120, 300)], [me(2700, 1400)], [me(1300, -350)]]) {
    const v = view(run(() => pts, 1).at(-1)!.c);
    assert.ok(v.l >= b.l - 1e-6 && v.r <= b.r + 1e-6 && v.t >= b.t - 1e-6 && v.b <= b.b + 1e-6);
  }
});

test('spectating (no fighter of your own) frames everyone who fits', () => {
  const pts = [foe(900), foe(1300), foe(1700)]; // close enough that the 120 px readability floor still lets them all fit
  const rig = new CameraRig();
  const c = rig.update(cameraWant(pts, XL, 1.4), 1 / 60, XL, 1.4);
  for (const f of pts) assert.ok(inView(c, f));
});

console.log(`arena: ${passed} passed`);
