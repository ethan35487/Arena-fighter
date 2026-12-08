// Match stats: the per-player counters only count what the sim already did (parries, blocks, guard breaks).
// Run: npx tsx test/matchStats.test.ts
import assert from 'node:assert/strict';
import { createMatch, step, GameState } from '../src/shared/sim';
import { B } from '../src/shared/input';

const P = (s: GameState, id: number) => s.players.find((p) => p.id === id)!;

const s = createMatch([{ id: 1, name: 'A', arch: 'duelist' }, { id: 2, name: 'B', arch: 'duelist' }]);
assert.deepEqual(P(s, 1).stats, { parries: 0, perfectParries: 0, blocks: 0, guardBreaks: 0, bursts: 0, overheads: 0, bestChain: 0, ripostes: 0 });

// A is placed next to B (who faces A) and swings every few frames while B holds guard: blocks and parries count for B only.
for (let i = 0; i < 5; i++) step(s, {});
P(s, 2).x = P(s, 1).x + 45;
P(s, 2).y = P(s, 1).y;
P(s, 1).facing = 1;
P(s, 2).facing = -1;
for (let i = 0; i < 600; i++) {
  const swing = i % 20 < 2 ? B.LIGHT : 0;
  step(s, { 1: swing, 2: B.SHIELD });
}
const a = P(s, 1).stats;
const b = P(s, 2).stats;
assert.equal(a.blocks + a.parries, 0, 'the attacker defended nothing');
assert.ok(b.blocks + b.parries > 0, 'the defender blocked or parried at least once');
assert.ok(b.perfectParries <= b.parries);
assert.equal(b.bestChain > 0, b.parries > 0);
console.log(`matchStats: ok (B blocks ${b.blocks}, parries ${b.parries})`);
