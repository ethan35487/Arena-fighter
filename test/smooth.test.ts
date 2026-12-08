// Render smoothing: interpolation between ticks, easing of snapshot corrections, snapping on teleports,
// and the predictor reporting corrections measured at the same tick.
import assert from 'node:assert/strict';
import { createMatch, cloneState, step } from '../src/shared/sim';
import { RenderSmoother, SNAP_DIST } from '../src/client/smooth';
import { Predictor } from '../src/client/predict';
import { B } from '../src/shared/input';

const match = () => createMatch([{ id: 1, name: 'A', arch: 'duelist' }, { id: 2, name: 'B', arch: 'duelist' }]);
const near = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} vs ${b}`);

// 1. interpolation between the last two ticks
{
  const s = match();
  const sm = new RenderSmoother();
  sm.onTick(s);
  const x0 = s.players[0].x;
  s.players[0].x += 10;
  sm.onTick(s);
  near(sm.pos(1, s.players[0].x, s.players[0].y, 0).x, x0);
  near(sm.pos(1, s.players[0].x, s.players[0].y, 0.5).x, x0 + 5);
  near(sm.pos(1, s.players[0].x, s.players[0].y, 1).x, x0 + 10);
  // the view is a copy: the sim state is untouched
  const v = sm.view(s, 0.5);
  near(v.players[0].x, x0 + 5);
  near(s.players[0].x, x0 + 10);
}

// 2. a small snapshot correction is hidden at first, then fades out
{
  const s = match();
  const sm = new RenderSmoother();
  sm.onTick(s);
  const x0 = s.players[1].x;
  s.players[1].x += 20; // corrected by the snapshot, not moved
  sm.onTick(s, new Map([[2, { dx: 20, dy: 0 }]]));
  near(sm.pos(2, s.players[1].x, s.players[1].y, 1).x, x0); // no visible jump
  for (let i = 0; i < 30; i++) sm.decay(1 / 60);
  near(sm.pos(2, s.players[1].x, s.players[1].y, 1).x, x0 + 20, 0.1); // settled on the truth within 0.5 s
}

// 3. teleports (respawn, big corrections) snap instead of sliding
{
  const s = match();
  const sm = new RenderSmoother();
  sm.onTick(s);
  s.players[0].x += SNAP_DIST + 50;
  sm.onTick(s, new Map([[1, { dx: SNAP_DIST + 50, dy: 0 }]]));
  near(sm.pos(1, s.players[0].x, s.players[0].y, 0).x, s.players[0].x);
  s.players[1].y -= 400; // respawn without a correction record
  sm.onTick(s);
  near(sm.pos(2, s.players[1].x, s.players[1].y, 0).y, s.players[1].y);
}

// 4. predictor: perfect prediction reports zero correction; a server disagreement reports it at the same tick
{
  const server = match();
  const p = new Predictor(1);
  p.reset(cloneState(server));
  for (let i = 0; i < 4; i++) p.tick(B.RIGHT);
  // server applies the first 2 inputs exactly as predicted
  for (let i = 0; i < 2; i++) step(server, { 1: B.RIGHT, 2: 0 });
  p.onSnapshot(cloneState(server), 2);
  p.tick(B.RIGHT);
  const c = p.corrections!.get(1)!;
  near(c.dx, 0); near(c.dy, 0);
  // now the server says player 2 is 15 px away from where we had them
  const shifted = cloneState(server);
  for (let i = 0; i < 2; i++) step(shifted, { 1: B.RIGHT, 2: 0 });
  shifted.players[1].x += 15;
  p.onSnapshot(shifted, 4);
  p.tick(B.RIGHT);
  near(p.corrections!.get(2)!.dx, 15, 0.5);
  p.tick(B.RIGHT);
  assert.equal(p.corrections, null); // only on the tick a snapshot landed
}

console.log('smooth tests passed');
