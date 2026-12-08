// Lag that FPS and ping don't show: own-fighter rubber-banding from the server's input queue.
// Virtual-time model of the real Room + Predictor with Wi-Fi jitter and server stalls (test/netfeel.harness.ts).
import assert from 'node:assert/strict';
import { runNet } from './netfeel.harness';
import { takeInput, TRIM_WINDOW, Member } from '../server/room';
import { NetStats } from '../src/client/netStats';

const mem = (n: number, b = 1) => ({ queue: Array.from({ length: n }, (_, i) => ({ s: i + 1, b })) }) as unknown as Member;

// jitter buffer: a hiccup's backlog is kept, not thrown away
{
  const m = mem(10);
  for (let i = 0; i < 5; i++) takeInput(m);
  assert.equal(m.queue.length, 5, 'no bulk drop when inputs pile up');
  assert.equal(m.dropped ?? 0, 0);
  console.log('  ok  backlog after a stall is kept');
}
// ...and trimmed one at a time once the cushion went unused for a whole window, never losing a press
{
  const m = mem(40);
  m.queue[3].b = 5; // a press in the middle
  for (let i = 0; i < TRIM_WINDOW; i++) { takeInput(m); m.queue.push({ s: 0, b: 1 }); }
  assert.equal(m.dropped, 1, 'trims a single input per window');
  assert.equal(m.queue.length, 39);
  const m2 = mem(5); m2.queue[0].b = 5; m2.queue[1].b = 1; m2.qTicks = TRIM_WINDOW - 1; m2.qMin = 5;
  const first = takeInput(m2);
  assert.equal(first?.b, 5, 'the press survives the trim');
  console.log('  ok  slow trim, presses kept');
}
{
  const m = mem(0);
  assert.equal(takeInput(m), undefined);
  assert.equal(m.starved, 1);
  console.log('  ok  starved ticks counted');
}

// end to end: school Wi-Fi jitter and a throttled server
const jitter = runNet({ oneWay: 10, jitter: 15, seconds: 20, players: 2 });
assert.ok(jitter.avgPx < 14, `jitter: own-fighter snaps average ${jitter.avgPx.toFixed(1)} px (was ~19)`);
console.log(`  ok  15 ms jitter: ${jitter.corrPerSec.toFixed(2)} snaps/s, avg ${jitter.avgPx.toFixed(1)} px`);
const stall = runNet({ oneWay: 15, jitter: 2, stallEvery: 5000, stallMs: 300, seconds: 20, players: 2 });
assert.equal(stall.dropped, 0, 'a 300 ms server stall drops no inputs');
assert.ok(stall.worst < 25, `stall: worst own-fighter snap ${stall.worst.toFixed(1)} px (was ~57 avg)`);
console.log(`  ok  300 ms server stalls: worst snap ${stall.worst.toFixed(1)} px, 0 inputs dropped`);
const clean = runNet({ oneWay: 15, jitter: 0, seconds: 10, players: 2 });
assert.equal(clean.corrPerSec, 0, 'a clean connection never snaps');
console.log('  ok  clean connection: no snaps');

// overlay line
{
  const n = new NetStats();
  n.snap(0); n.snap(33); n.snap(150, [0.4, 18, 2, 0, 0]);
  for (let t = 183; t <= 1020; t += 33) n.snap(t);
  n.correction(10, 1100); n.correction(0.2, 1100);
  const line = n.line(30, 1200);
  assert.match(line, /^srv 0\.4\/18 ms · snap 117 ms · fix 0\.5\/s 10px · in 48 ms$/, line);
  console.log('  ok  F3 line:', line);
}
