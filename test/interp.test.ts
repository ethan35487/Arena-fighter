// Snapshot interpolation for other fighters (src/client/interp.ts): drawn between server snapshots on a render
// clock, counters at 60 Hz, teleports snap, coasting when snapshots stop, an adaptive delay, delayed events.
import assert from 'node:assert/strict';
import { createMatch, cloneState, GameState } from '../src/shared/sim';
import { RemoteInterp, eventIds, INTERP_MIN, INTERP_MAX, MAX_COAST } from '../src/client/interp';
import { SNAP_DIST } from '../src/client/smooth';

const STEP = 1000 / 60;
const near = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);
const match = () => createMatch([{ id: 1, name: 'A', arch: 'duelist' }, { id: 2, name: 'B', arch: 'duelist' }]);
/** A copy of `s` at `frame` with fighter 2 at x. */
const at = (s: GameState, frame: number, x: number) => {
  const c = cloneState(s);
  c.frame = frame;
  c.players[1].x = x;
  return c;
};

// 1. drawn between the two snapshots around the clock, one snapshot interval behind; your fighter is untouched
{
  const s = match();
  const it = new RemoteInterp();
  // snapshots every 2 frames, each arriving 1 ms after the server made it; fighter 2 runs 6 px a frame
  for (let f = 2; f <= 40; f += 2) it.push(at(s, f, 100 + f * 6), f * STEP + 1);
  near(it.delay, INTERP_MIN); // a steady connection needs only one snapshot interval
  it.advance(40 * STEP + 1);
  const r = it.renderFrame!;
  near(r, 40 - INTERP_MIN, 1e-6);
  const view = at(s, 44, 9999); // the predicted state: fighter 2 extrapolated somewhere else
  view.players[0].x = 321;
  let v = it.apply(view, 1, 0);
  near(v.players[1].x, 100 + r * 6);
  assert.equal(v.players[0].x, 321, 'your own fighter keeps its predicted position');
  assert.equal(view.players[1].x, 9999, 'the predicted state itself is not changed');
  it.advance(40 * STEP + 1 + STEP / 2); // half a frame later, between two snapshots
  v = it.apply(view, 1, STEP / 2000);
  near(v.players[1].x, 100 + it.renderFrame! * 6, 1e-6);
  assert.ok(it.renderFrame! % 2 !== 0, 'the clock really is between snapshots');
}

// 2. counters tick at 60 Hz between snapshots; hit-stop (counter held) and a new move wait for the next snapshot
{
  const s = match();
  const it = new RemoteInterp();
  const snap = (f: number, mode: 'attack' | 'idle', move: string | null, moveFrame: number) => {
    const c = at(s, f, 500);
    Object.assign(c.players[1], { mode, move, moveFrame });
    it.push(c, f * STEP);
  };
  snap(10, 'attack', 'jab', 4);
  snap(12, 'attack', 'jab', 6);
  snap(14, 'attack', 'jab', 6); // hit-stop: the counter stood still
  snap(16, 'idle', null, 0);
  const show = (frame: number) => {
    (it as unknown as { clock: number }).clock = frame;
    return it.apply(at(s, 30, 0), 1, 0).players[1];
  };
  assert.equal(show(10).moveFrame, 4);
  assert.equal(show(11).moveFrame, 5, 'in-between frame shows the swing one tick on, not a 30 fps step');
  assert.equal(show(13).moveFrame, 6, 'hit-stop holds the frame');
  assert.equal(show(15).mode, 'attack', 'the next state shows at its own snapshot, never early');
  assert.equal(show(16).mode, 'idle');
}

// 3. a respawn snaps: the old spot holds until the new snapshot, never a slide across the stage
{
  const s = match();
  const it = new RemoteInterp();
  it.push(at(s, 10, 200), 10 * STEP);
  it.push(at(s, 12, 200 + SNAP_DIST + 300), 12 * STEP);
  (it as unknown as { clock: number }).clock = 11.5;
  assert.equal(it.apply(at(s, 20, 0), 1, 0).players[1].x, 200);
  (it as unknown as { clock: number }).clock = 12;
  assert.equal(it.apply(at(s, 20, 0), 1, 0).players[1].x, 200 + SNAP_DIST + 300);
}

// 4. snapshots stop: coast on velocity for MAX_COAST frames, hold, then ease (not pop) back onto the server's path
{
  const s = match();
  const it = new RemoteInterp();
  for (let f = 2; f <= 20; f += 2) {
    const c = at(s, f, f * 5);
    c.players[1].vx = 5;
    it.push(c, f * STEP);
  }
  const clock = (f: number) => ((it as unknown as { clock: number }).clock = f);
  clock(20);
  it.apply(at(s, 30, 0), 1, 0);
  clock(22);
  near(it.apply(at(s, 30, 0), 1, 1 / 60).players[1].x, 110, 1e-6);
  clock(20 + MAX_COAST + 6);
  near(it.apply(at(s, 30, 0), 1, 1 / 60).players[1].x, 100 + MAX_COAST * 5, 1e-6);
  // the server says they stopped at 104 the whole time: the next frame starts where we were, then settles
  const late = at(s, 32, 104);
  it.push(late, 32 * STEP);
  clock(31);
  const first = it.apply(at(s, 40, 0), 1, 1 / 60).players[1].x;
  assert.ok(Math.abs(first - (100 + MAX_COAST * 5)) < 3, `no pop when coasting ends (${first})`);
  let x = first;
  for (let i = 0; i < 30; i++) x = it.apply(at(s, 40, 0), 1, 1 / 60).players[1].x;
  assert.ok(Math.abs(x - 104) < 1, `settles on the server's path (${x})`);
}

// 5. the delay grows with jitter, never past INTERP_MAX, and shrinks back once the connection is steady
{
  const s = match();
  const it = new RemoteInterp();
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  let f = 2;
  for (; f <= 120; f += 2) it.push(at(s, f, 0), f * STEP + 10 + rnd() * 60);
  assert.ok(it.delay > INTERP_MIN + 1, `jitter grows the buffer (${it.delay})`);
  assert.ok(it.delay <= INTERP_MAX);
  for (let i = 0; i < 400; i++) it.push(at(s, f, 0), (f += 2) * STEP + 300 + rnd() * 1000);
  near(it.delay, INTERP_MAX); // capped
  for (let i = 0; i < 70; i++) it.push(at(s, f, 0), (f += 2) * STEP + 5);
  near(it.delay, INTERP_MIN); // back to the minimum after ~2 s of a steady connection
}

// 6. events between other fighters wait for the render clock; every id an event names is found
{
  const s = match();
  const it = new RemoteInterp();
  for (let f = 2; f <= 20; f += 2) it.push(at(s, f, 0), f * STEP);
  assert.deepEqual(eventIds({ k: 'hit', a: 2, v: 3, dmg: 5, x: 0, y: 0, kb: 1 }), [2, 3]);
  assert.deepEqual(eventIds({ k: 'kill', killer: 4, victim: 2, x: 0, y: 0, lifeGained: false }), [4, 2]);
  assert.deepEqual(eventIds({ k: 'end', winner: 1 }), []);
  const hit = { k: 'block' as const, a: 2, v: 3, x: 0, y: 0 };
  it.queue([hit], 20);
  it.advance(20.5 * STEP); // clock = 18.5
  assert.deepEqual(it.due(), [], 'not before the drawn fighters get there');
  it.advance(21.5 * STEP); // clock = 19.5: the middle of the snapshot's 2-frame window has passed
  assert.deepEqual(it.due(), [hit]);
  assert.deepEqual(it.due(), []);
}

console.log('interp tests passed');
