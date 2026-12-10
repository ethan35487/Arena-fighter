// Match stats: the per-player counters only count what the sim already did (parries, blocks, guard breaks).
// Run: npx tsx test/matchStats.test.ts
import assert from 'node:assert/strict';
import { createMatch, step, GameState } from '../src/shared/sim';
import { B } from '../src/shared/input';

const P = (s: GameState, id: number) => s.players.find((p) => p.id === id)!;

const s = createMatch([{ id: 1, name: 'A', arch: 'duelist' }, { id: 2, name: 'B', arch: 'duelist' }]);
assert.deepEqual(P(s, 1).stats, { parries: 0, perfectParries: 0, blocks: 0, guardBreaks: 0, bursts: 0, overheads: 0, bestCombo: 0, ripostes: 0 });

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
// Two hits with B back on its feet in between are two combos of 1, not a combo of 2.
const t = createMatch([{ id: 1, name: 'A', arch: 'duelist' }, { id: 2, name: 'B', arch: 'duelist' }]);
for (let i = 0; i < 5; i++) step(t, {});
P(t, 2).x = P(t, 1).x + 45;
P(t, 1).facing = 1;
P(t, 2).facing = -1;
for (let i = 0; i < 400 && P(t, 2).comboHits === 0; i++) step(t, { 1: i === 0 ? B.LIGHT : 0 });
assert.equal(P(t, 1).stats.bestCombo, 1, 'one hit = combo of 1');
for (let i = 0; i < 120; i++) step(t, {});
assert.equal(P(t, 2).comboHits, 0, 'count clears once the target can act');
console.log(`matchStats: ok (B blocks ${b.blocks}, parries ${b.parries})`);
