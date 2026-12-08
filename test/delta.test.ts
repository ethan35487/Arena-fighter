// Delta snapshots: a real match, diffed and patched every snapshot, must rebuild the exact server state.
import assert from 'node:assert/strict';
import { createMatch, step } from '../src/shared/sim';
import { applyPatch, diff } from '../src/shared/delta';
import { B } from '../src/shared/input';

// generic cases
const cases: [unknown, unknown][] = [
  [{ a: 1, b: [1, 2, 3] }, { a: 2, b: [1, 2] }],
  [{ a: 1, b: { c: 1 } }, { b: { c: 1, d: null } }],
  [[{ x: 1 }], [{ x: 1 }, { x: 2 }, 'z']],
  [{ a: [1] }, { a: { k: 1 } }],
  [{ a: null }, { a: { k: 1 } }],
];
for (const [a, b] of cases) {
  const p = diff(a, b);
  const out = p === undefined ? a : applyPatch(structuredClone(a), p);
  assert.deepEqual(out, b);
}
assert.equal(diff({ a: [1, { b: 2 }] }, { a: [1, { b: 2 }] }), undefined);
console.log('  ok  generic diff/patch round trips');

// a real 8-player match: the client copy, patched every 2 frames, equals the server state; deltas are small
const s = createMatch(Array.from({ length: 8 }, (_, i) => ({ id: i + 1, name: 'P' + i, arch: (['duelist', 'brawler', 'skirmisher', 'warden'] as const)[i % 4] })));
let sent = JSON.parse(JSON.stringify(s));
let client = structuredClone(sent);
let full = 0, delta = 0;
for (let f = 1; f <= 1200; f++) {
  const inputs: Record<number, number> = {};
  for (const p of s.players) inputs[p.id] = [B.RIGHT, B.LEFT | B.LIGHT, B.JUMP, B.HEAVY ?? 0, 0][(f / 20 + p.id) % 5 | 0];
  step(s, inputs);
  if (f % 2) continue;
  const json = JSON.stringify(s);
  const cur = JSON.parse(json);
  const p = diff(sent, cur);
  if (p) client = applyPatch(client, p);
  assert.deepEqual(client, cur, `frame ${f}`);
  full += json.length;
  delta += JSON.stringify(p ?? {}).length;
  sent = cur;
}
console.log(`  ok  600 snapshots rebuilt exactly; deltas are ${(full / delta).toFixed(1)}x smaller (${(delta / 600 / 1024).toFixed(2)} KB vs ${(full / 600 / 1024).toFixed(2)} KB each)`);
assert.ok(delta * 2 < full);
console.log('delta tests passed');
