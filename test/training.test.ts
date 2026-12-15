// Training drills: every drill must be clearable with real inputs on the real sim.
// Each drill is played by its own "Show me" demo where it has one, and by a simple scripted player otherwise.
// Run: npx tsx test/training.test.ts
import assert from 'node:assert/strict';
import { B } from '../src/shared/input';
import { ADVANCED, DRILLS, OPTIONAL_CHAPTERS, TrainingRun, CYAN, AMBER, ME, enderOf } from '../src/shared/training';
import { TRAINING_IDS } from '../src/shared/trainingReward';
import { duelistNode } from '../src/shared/duelistTree';
import type { Player } from '../src/shared/sim';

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
const idx = (id: string) => DRILLS.findIndex((d) => d.id === id);

/** A scripted player: holds and taps like a person would (presses need a release in between). */
class Pilot {
  last = 0;
  chainTag = '';
  constructor(public run: TrainingRun) {}
  get me() { return this.run.me; }
  tap(bit: number) { return this.last & bit ? 0 : bit; }
  toward(p: Player) { return p.x > this.me.x ? B.RIGHT : B.LEFT; }
  /** Press `bit` once per move, as soon as the current move's combo window opens. */
  chain(bit: number) {
    const me = this.me;
    const node = me.mode === 'attack' && me.move ? duelistNode(me.move) : undefined;
    const tag = `${me.move}@${this.run.swing}`;
    if (node?.win && me.moveFrame >= node.win[0] && tag !== this.chainTag) { this.chainTag = tag; return bit; }
    return 0;
  }
  send(m: number) { this.last = m; return m; }
}

/** Play until the drill clears or `max` frames pass. Returns frames used. */
function play(run: TrainingRun, brain: (p: Pilot) => number, max = 60 * 60) {
  const pilot = new Pilot(run);
  for (let f = 0; f < max; f++) {
    run.tick(pilot.send(brain(pilot)));
    if (run.cleared) return f;
  }
  assert.fail(`${run.drill.id} not cleared in ${max} frames: ${JSON.stringify(run.prog)}`);
}
function demoOnly(run: TrainingRun, max = 600) {
  run.startDemo();
  for (let f = 0; f < max && run.demoOn; f++) run.tick(0);
}

const parryBrain = (p: Pilot) => {
  const run = p.run;
  if (p.me.riposte > 0) return p.tap(B.LIGHT);
  const cy = run.player(CYAN);
  if (cy.guardBroken > 0) return p.tap(B.LIGHT);
  const inc = run.incoming().find((i) => i.left <= 2);
  return inc ? p.tap(B.SHIELD) : 0;
};

test('seventeen drills, every goal has text, ids are unique', () => {
  assert.equal(DRILLS.length, 17);
  assert.equal(new Set(DRILLS.map((d) => d.id)).size, DRILLS.length);
  for (const d of DRILLS) {
    assert.equal(new Set(d.goals.map((g) => g.id)).size, d.goals.length, d.id);
    for (const g of d.goals) if (g.after) assert.ok(d.goals.some((x) => x.id === g.after), `${d.id}.${g.id} unlocks after a missing goal`);
  }
});

test('enderOf names the three kinds of string ender', () => {
  assert.equal(enderOf('finisher'), 'LLL');
  assert.equal(enderOf('downHeavy'), 'LLH');
  assert.equal(enderOf('hll'), 'other');
  assert.equal(enderOf('jab'), '');
});

test('move drill: the demo hops onto a platform and drops back through it', () => {
  const run = new TrainingRun(idx('move'));
  run.startDemo();
  let onPlat = false, dropped = false;
  for (let f = 0; f < 400 && run.demoOn; f++) {
    run.tick(0);
    if (run.me.grounded && run.me.y < 600) onPlat = true;
    if (run.me.dropTimer > 0) dropped = true;
  }
  assert.ok(onPlat, 'demo never landed on a platform');
  assert.ok(dropped, 'demo never dropped through');
  assert.deepEqual(run.prog, {}, 'a demo must not tick goals');
});

test('move drill: clears with plain inputs, one small step at a time', () => {
  const run = new TrainingRun(idx('move'));
  let t = 0;
  const frames = play(run, (p) => {
    const me = p.me;
    t++;
    if ((run.prog.gates ?? 0) < 2) return run.flags.gateL ? B.RIGHT : B.LEFT;
    if (!run.done('plat')) {
      // stand under the right low platform, jump, then jump again near the top
      if (me.grounded && me.y > 600 && Math.abs(me.x - 1045) > 30) return me.x < 1045 ? B.RIGHT : B.LEFT;
      if (me.grounded) { t = 0; return p.tap(B.UP); }
      return t > 18 && t < 26 ? p.tap(B.UP) : 0;
    }
    return B.DOWN;
  });
  assert.ok(frames < 60 * 12, `took ${frames} frames`);
});

test('move drill: a single jump does not reach the low platforms (why the drill teaches the double jump)', () => {
  const run = new TrainingRun(idx('move'));
  let minY = 999;
  for (let f = 0; f < 90; f++) { run.tick(f < 20 ? B.UP : 0); minY = Math.min(minY, run.me.y); }
  assert.ok(minY > 470, `single jump peaked at ${minY}`);
});

test('dash drill: cleared by its demo-style inputs', () => {
  const run = new TrainingRun(idx('dash'));
  let t = 0;
  play(run, (p) => {
    t++;
    const k = t % 120;
    if (!run.done('dash')) return k < 3 ? (t % 240 < 120 ? B.RIGHT : B.LEFT) | B.DASH : 0;
    if (!run.done('air')) return k < 12 ? B.UP : k > 20 && k < 23 ? B.DASH | B.RIGHT : 0;
    return k < 3 ? B.DASH | (t % 240 < 120 ? B.LEFT : B.RIGHT) : k >= 9 && k < 18 ? B.UP : 0;
  });
});

test('recovery drill: double jump, air dash, up special, three times back on stage', () => {
  const run = new TrainingRun(idx('recover'));
  play(run, (p) => {
    const me = p.me;
    if (me.grounded || me.mode === 'dead') return 0;
    const toward = me.x > 800 ? B.LEFT : B.RIGHT;
    const falling = me.vy > 0 && me.mode === 'air';
    if (falling && me.jumps > 0) return toward | p.tap(B.UP);
    if (falling && me.airDashes > 0 && me.y > 560) return toward | (p.tap(B.DASH) ? B.UP | B.DASH : 0);
    if (falling && !me.usedUpSpecial && me.y > 560) return p.tap(B.SPECIAL) ? B.UP | B.SPECIAL : toward;
    return toward;
  });
});

test('recovery demo flies back but ticks nothing', () => {
  const run = new TrainingRun(idx('recover'));
  for (let f = 0; f < 75; f++) run.tick(0);
  run.startDemo();
  let back = false;
  for (let f = 0; f < 300; f++) { run.tick(0); if (run.me.grounded && run.me.x > 320 && run.me.x < 1280) back = true; }
  assert.ok(back, 'demo did not get back on stage');
  assert.deepEqual(run.prog, {});
});

test('strike drill: lights, heavies and a running light', () => {
  const run = new TrainingRun(idx('strike'));
  play(run, (p) => {
    const cy = run.player(CYAN);
    const gap = Math.abs(cy.x - p.me.x);
    if (p.me.mode !== 'idle') return 0;
    if (!run.done('light')) return gap > 70 ? p.toward(cy) : p.tap(B.LIGHT);
    if (!run.done('heavy')) return gap > 70 ? p.toward(cy) : p.tap(B.HEAVY);
    // back off, then run in and swing
    if (!run.flags.backed) { if (gap < 300) return p.toward(cy) === B.RIGHT ? B.LEFT : B.RIGHT; run.flags.backed = true; }
    return gap > 90 ? p.toward(cy) : p.toward(cy) | p.tap(B.LIGHT);
  });
});

test('combo drill: J J J, J J K, then J J J on the run', () => {
  const run = new TrainingRun(idx('combo'));
  play(run, (p) => {
    const cy = run.player(CYAN);
    const seq = !run.done('lll') ? 'LLL' : !run.done('llh') ? 'LLH' : 'LLL';
    const bit = (c: string) => (c === 'L' ? B.LIGHT : B.HEAVY);
    const gap = Math.abs(cy.x - p.me.x);
    if (p.me.mode === 'idle') {
      if (cy.mode !== 'idle') return 0;
      if (run.done('llh') && !run.flags.backed) { if (gap < 260) return p.toward(cy) === B.RIGHT ? B.LEFT : B.RIGHT; run.flags.backed = true; }
      if (gap > (run.done('llh') ? 150 : 70)) return p.toward(cy); // the 14f opener carries further off a run, so start it further out
      return (run.done('llh') ? p.toward(cy) : 0) | p.tap(bit(seq[0]));
    }
    if (run.flags.backed && p.me.mode === 'attack' && !p.me.move) run.flags.backed = false;
    return p.chain(bit(seq[Math.min(2, run.stringLen)])); // let go of the direction once the string starts
  });
});

test('block drill: holding L blocks the lights, then the heavies', () => {
  const run = new TrainingRun(idx('block'));
  let t = 0;
  // hold L, letting go for a moment every 2.5 s so the guard never runs dry
  play(run, () => (t++ % 150 < 140 ? B.SHIELD : 0));
});

test('a held guard stays up after blocking a hit (it used to drop after the first block)', () => {
  const run = new TrainingRun(idx('block'));
  let blocks = 0, afterBlock = 0;
  for (let f = 0; f < 200; f++) {
    const ev = run.tick(B.SHIELD);
    if (ev.some((e) => e.k === 'block')) blocks++;
    if (blocks && run.me.mode !== 'shieldstun') { afterBlock++; assert.equal(run.me.mode, 'shield'); }
  }
  assert.ok(blocks >= 1 && afterBlock > 10);
});

test('block demo holds the guard', () => {
  const run = new TrainingRun(idx('block'));
  run.startDemo();
  let shield = 0;
  for (let f = 0; f < 140; f++) { run.tick(0); if (run.me.mode === 'shield' || run.me.mode === 'shieldstun') shield++; }
  assert.ok(shield > 100, `shield for ${shield} frames`);
});

test('parry drill: well-timed taps parry, perfect parry and riposte', () => {
  play(new TrainingRun(idx('parry')), parryBrain);
});

test('break drill: three parries break Cyan, then a punish lands', () => {
  play(new TrainingRun(idx('break')), parryBrain);
});

test('parry drill: the timing ring sees the swing coming', () => {
  const run = new TrainingRun(idx('parry'));
  let seen = false;
  for (let f = 0; f < 400 && !seen; f++) { run.tick(0); seen = run.incoming().some((i) => i.p.id === CYAN && i.left > 0); }
  assert.ok(seen);
});

test('turtle drill: punish two blocks, then block until your own guard breaks', () => {
  const run = new TrainingRun(idx('turtle'));
  play(run, (p) => {
    const cy = run.player(CYAN);
    if (!run.done('punish')) {
      // hold L while Cyan swings; once the swing is blocked and you're free, let go and jab
      if (p.me.mode === 'shieldstun') return B.SHIELD;
      const blockedRecently = run.frames - ((run.flags.blockAt as number) || -999) <= 50;
      if (!blockedRecently) return B.SHIELD;
      if (p.me.mode !== 'idle') return 0;
      return Math.abs(cy.x - p.me.x) > 55 ? p.toward(cy) : p.tap(B.LIGHT);
    }
    return B.SHIELD;
  });
});

test('overhead drill: air lights over the block, a Leaping slash breaks it, then parry Cyan\'s leap', () => {
  const run = new TrainingRun(idx('overhead'));
  let t = 0;
  play(run, (p) => {
    const cy = run.player(CYAN);
    if (run.done('leap')) return parryBrain(p);
    const gap = Math.abs(cy.x - p.me.x);
    if (p.me.grounded && p.me.mode === 'idle') {
      const [near, far] = run.done('air') ? [95, 125] : [70, 110];
      if (gap > far) return p.toward(cy);
      if (gap < near) return p.toward(cy) === B.RIGHT ? B.LEFT : B.RIGHT;
      t = 0;
      return p.tap(B.UP);
    }
    t++;
    return t === 10 ? (run.done('air') ? B.HEAVY : B.LIGHT) : 0;
  });
});

test('overhead demo jumps in and lands an air light on the block', () => {
  const run = new TrainingRun(idx('overhead'));
  for (let f = 0; f < 30; f++) run.tick(0); // Cyan's guard settles
  run.startDemo();
  let hit = false;
  for (let f = 0; f < 200; f++) { run.tick(0); if (run.state.events.some((e) => e.k === 'hit' && e.a === ME && e.v === CYAN)) hit = true; }
  assert.ok(hit, 'demo never hit Cyan');
  assert.deepEqual(run.prog, {});
});

test('switch drill: focus, tap to switch, hit, then switch mid-string', () => {
  const run = new TrainingRun(idx('switch'));
  play(run, (p) => {
    const cy = run.player(CYAN), am = run.player(AMBER);
    const me = p.me;
    if (!run.done('focus')) return me.mode === 'idle' ? p.tap(B.LIGHT) | (me.facing > 0 ? 0 : B.RIGHT) : 0;
    if (!run.done('tap')) return me.mode === 'idle' && !(p.last & p.toward(am)) ? p.toward(am) : 0;
    if (!run.done('hit')) return me.mode === 'idle' ? p.tap(B.LIGHT) : 0;
    // one string: jab whoever is focused, tap toward the other mid-swing, chain the next light
    if (me.mode === 'idle') return p.tap(B.LIGHT);
    if (me.mode === 'attack') {
      const other = me.focus === CYAN ? am : cy;
      if (!run.flags.tapped && run.stringLen >= 1) { run.flags.tapped = true; return p.toward(other); }
      const c = p.chain(B.LIGHT);
      if (c) run.flags.tapped = false;
      return c;
    }
    return 0;
  });
});

test('crowd drill: focus, switch, and a heavy that catches both', () => {
  const run = new TrainingRun(idx('crowd'));
  play(run, (p) => {
    const cy = run.player(CYAN), am = run.player(AMBER);
    if (p.me.mode !== 'idle') return 0;
    if (!run.done('focus')) return Math.abs(cy.x - p.me.x) > 70 ? p.toward(cy) : p.toward(cy) | p.tap(B.LIGHT);
    if (!run.done('switch')) return Math.abs(am.x - p.me.x) > 70 ? p.toward(am) : p.toward(am) | p.tap(B.LIGHT);
    if (run.flags.lineUpAt) return 0;
    const mid = (cy.x + am.x) / 2;
    const near = Math.abs(cy.x - p.me.x) < Math.abs(am.x - p.me.x) ? cy : am;
    return Math.abs(near.x - p.me.x) > 64 ? p.toward(near) : (mid > p.me.x ? B.RIGHT : B.LEFT) | p.tap(B.HEAVY);
  });
});

test('spar: 12 hits, a parry and a string against two real bots', () => {
  const run = new TrainingRun(idx('spar'));
  play(run, (p) => {
    const foes = run.state.players.filter((q) => q.id !== ME && q.mode !== 'dead' && q.mode !== 'out');
    if (!foes.length) return 0;
    const near = foes.sort((a, b) => Math.abs(a.x - p.me.x) - Math.abs(b.x - p.me.x))[0];
    const inc = run.incoming().find((i) => i.left <= 2 && Math.abs(i.p.x - p.me.x) < 120);
    if (inc && p.me.mode === 'idle') return p.tap(B.SHIELD);
    if (p.me.riposte > 0) return p.tap(B.LIGHT);
    if (p.me.mode === 'attack') return p.chain(B.LIGHT);
    if (p.me.mode !== 'idle') return 0;
    if (Math.abs(near.x - p.me.x) > 70 || Math.abs(near.y - p.me.y) > 30) return p.toward(near);
    return p.toward(near) | p.tap(B.LIGHT);
  }, 60 * 120);
});

test('demos never tick goals, and any key takes over', () => {
  const run = new TrainingRun(idx('strike'));
  run.startDemo();
  for (let f = 0; f < 40; f++) run.tick(0);
  assert.ok(run.demoOn);
  run.tick(B.LEFT);
  assert.ok(!run.demoOn);
  demoOnly(new TrainingRun(idx('combo')));
});

test('drills keep everyone at 0% so knockback stays small', () => {
  const run = new TrainingRun(idx('strike'));
  const pilot = new Pilot(run);
  let hits = 0;
  for (let f = 0; f < 60 * 6; f++) {
    const cy = run.player(CYAN);
    const m = run.me.mode !== 'idle' ? 0 : Math.abs(cy.x - run.me.x) > 70 ? pilot.toward(cy) : pilot.tap(B.HEAVY);
    hits += run.tick(pilot.send(m)).filter((e) => e.k === 'hit').length;
    assert.equal(cy.damage, 0);
  }
  assert.ok(hits >= 2, `only ${hits} hits`);
  assert.ok(run.player(CYAN).lives === 9, 'Cyan fell off');
});

test('feint drill: feint a heavy to bait the parry, then punish the whiff', () => {
  const run = new TrainingRun(idx('feint'));
  let t = 0;
  play(run, (p) => {
    const me = p.me;
    t++;
    const cy = run.player(CYAN);
    if (me.mode === 'attack' && me.moveFrame >= 5) return p.tap(B.SPECIAL);
    if (run.flags.feintAt !== undefined && run.flags.feintAt !== -999 && cy.mode !== 'shield' && cy.mode !== 'parry' && me.mode === 'idle') return p.tap(B.LIGHT);
    if (run.flags.feintAt !== -999 && run.flags.feintAt !== undefined && me.mode === 'idle' && Math.abs(cy.x - me.x) > 70) return p.toward(cy);
    if ((run.flags.feintAt === undefined || run.flags.feintAt === -999) && me.mode === 'idle' && Math.abs(cy.x - me.x) < 120 && t % 40 === 0) return p.tap(B.HEAVY);
    return 0;
  });
  assert.ok(run.done('feint') && run.done('punish'));
});

test('Advanced drills are optional: they sit after the core drills and do not count toward the reward', () => {
  const adv = DRILLS.filter((d) => d.chapter === ADVANCED).map((d) => d.id);
  assert.deepEqual(adv, ['feint', 'chain', 'reversal', 'overguard']);
  assert.deepEqual(DRILLS.slice(-adv.length).map((d) => d.id), adv);
  assert.equal(TRAINING_IDS.length, DRILLS.length - adv.length);
  assert.ok(adv.every((id) => !TRAINING_IDS.includes(id)));
});

test('chain drill: parry two swings in a row for stacks, then riposte at 3 stacks', () => {
  const run = new TrainingRun(idx('chain'));
  play(run, (p) => {
    if (p.me.riposte > 0 && run.done('three')) return p.tap(B.LIGHT);
    const inc = run.incoming().find((i) => i.left <= 2);
    return inc ? p.tap(B.SHIELD) | p.toward(inc.p) : 0;
  });
  assert.ok(run.done('two') && run.done('three') && run.done('riposte'));
});

test('chain drill: a human-paced player (one tap per blade, held 6 frames) clears it, with parries well inside 1 s', () => {
  // Before: the second bot's blade slipped through the parry freeze, so the next tap whiffed and broke the chain,
  // and after a perfect parry the next swing came exactly 60 frames later, right on the chain window's edge.
  const run = new TrainingRun(idx('chain'));
  let pressedFor = '';
  let hold = 0;
  let lastParry = -1;
  const gaps: number[] = [];
  for (let f = 0; f < 60 * 20 && !run.cleared; f++) {
    const me = run.me;
    let m = 0;
    if (me.riposte > 0 && run.done('three')) m = B.LIGHT;
    else {
      const inc = run.incoming().find((i) => i.left <= 3);
      const tag = inc ? `${inc.p.id}@${f - inc.p.moveFrame}` : '';
      if (inc && tag !== pressedFor) { pressedFor = tag; hold = 6; m = inc.p.x > me.x ? B.RIGHT : B.LEFT; }
    }
    if (hold > 0) { hold--; m |= B.SHIELD; }
    for (const e of run.tick(m)) {
      if (e.k === 'parry' && e.v === ME) { if (lastParry >= 0) gaps.push(f - lastParry); lastParry = f; }
      assert.ok(!(e.k === 'hit' && e.v === ME), `got hit at f${f}`);
    }
  }
  assert.ok(run.cleared, JSON.stringify(run.prog));
  assert.ok(gaps.length >= 3 && Math.max(...gaps) <= 50, `parry gaps ${gaps}`);
});

/** Hold L (a fresh press after any action) and swing J out of the guard on the first frame after block-stun. */
const reversalBrain = (p: Pilot) => {
  const me = p.me;
  if (me.mode === 'shield' && me.blockRev > 0) return B.SHIELD | p.tap(B.LIGHT);
  if (me.mode === 'attack') return 0;
  return me.mode === 'idle' && p.last & B.SHIELD ? 0 : B.SHIELD;
};

test('reversal drill: block, swing straight out of the guard twice, then beat a mashed string', () => {
  const run = new TrainingRun(idx('reversal'));
  let gotHit = 0;
  play(run, (p) => {
    if (run.state.events.some((e) => e.k === 'hit' && e.v === ME)) gotHit++;
    return reversalBrain(p);
  });
  assert.equal(gotHit, 0, 'a first-frame reversal never gets hit');
});

test('reversal drill: letting go of L before swinging does not count, and the coach says why', () => {
  const run = new TrainingRun(idx('reversal'));
  const lines: string[] = [];
  for (let f = 0; f < 60 * 12; f++) {
    const me = run.me;
    // block, then let go and jab like the turtle drill teaches
    const m = me.mode === 'shield' && me.blockRev > 0 ? 0 : me.mode === 'idle' && run.done('block') && run.frames - Number(run.flags.blockAt) < 30 ? B.LIGHT : me.mode === 'attack' ? 0 : B.SHIELD;
    run.tick(m);
    lines.push(...run.toasts.map((t) => t.msg));
  }
  assert.ok(!run.done('rev'), JSON.stringify(run.prog));
  assert.ok(lines.some((l) => l.startsWith('You let go of L')), lines.join(' | '));
});

test('reversal demo swings out of a held guard and ticks nothing', () => {
  const run = new TrainingRun(idx('reversal'));
  run.startDemo();
  let rev = false;
  for (let f = 0; f < 600 && run.demoOn; f++) { run.tick(0); if (run.me.mode === 'attack' && run.reversal) rev = true; }
  assert.ok(rev, 'demo never reversed');
  assert.ok(!run.demoOn);
  assert.deepEqual(run.prog, {});
});

test('overguard drill: a ground swing gets blocked and reversed, air lights go over, a leap breaks it, then survive two leaps', () => {
  const run = new TrainingRun(idx('overguard'));
  let t = 0;
  play(run, (p) => {
    const cy = run.player(CYAN);
    if (run.done('crack')) return parryBrain(p);
    const gap = Math.abs(cy.x - p.me.x);
    if (!run.done('see')) {
      if (p.me.mode !== 'idle') return 0;
      return gap > 70 ? p.toward(cy) : p.tap(B.LIGHT);
    }
    if (cy.guardBroken > 0 && p.me.grounded) return p.me.mode === 'idle' ? (gap > 60 ? p.toward(cy) : p.tap(B.LIGHT)) : 0;
    if (p.me.grounded && p.me.mode === 'idle') {
      const [near, far] = run.done('air') ? [95, 125] : [70, 110];
      if (gap > far) return p.toward(cy);
      if (gap < near) return p.toward(cy) === B.RIGHT ? B.LEFT : B.RIGHT;
      t = 0;
      return p.tap(B.UP);
    }
    t++;
    return t === 10 ? (run.done('air') ? B.HEAVY : B.LIGHT) : 0;
  }, 60 * 90);
});

test('overguard drill: holding L against the leap fails with a coach line and does not count', () => {
  const run = new TrainingRun(idx('overguard'));
  Object.assign(run.prog, { see: 1, air: 2, crack: 1 });
  const lines: string[] = [];
  for (let f = 0; f < 150; f++) { // a turtle: guard up from the start, held through Cyan's first leap
    run.tick(B.SHIELD);
    lines.push(...run.toasts.map((t) => t.msg));
  }
  assert.ok(!run.done('dodge'), JSON.stringify(run.prog));
  assert.ok(lines.some((l) => l.startsWith('A held block can’t stop the leap')), lines.join(' | '));
});

test('misses without progress make the drill stuck; progress clears it', () => {
  const run = new TrainingRun(idx('block'));
  for (let f = 0; f < 60 * 12 && !run.stuck; f++) run.tick(0); // never block: Cyan keeps hitting
  assert.ok(run.stuck, `fails ${run.fails}`);
  let last = 0;
  for (let f = 0; f < 60 * 12 && !run.prog.block; f++) run.tick(last = run.me.mode === 'idle' && last & B.SHIELD ? 0 : B.SHIELD);
  assert.ok(run.prog.block && run.fails === 0, `block ${run.prog.block}, fails ${run.fails}`);
  assert.ok(!run.stuck);
});

test('controls stay live through the CLEAR banner', () => {
  const run = new TrainingRun(idx('dash'));
  run.cleared = true;
  run.tick(B.RIGHT);
  run.tick(B.RIGHT);
  assert.ok(run.me.vx > 0, 'you can still move after clearing');
});

test('Optional chapters cover exactly the drills after the core ones', () => {
  const firstOptional = DRILLS.findIndex((d) => d.chapter in OPTIONAL_CHAPTERS);
  assert.ok(DRILLS.slice(firstOptional).every((d) => d.chapter in OPTIONAL_CHAPTERS));
  assert.equal(firstOptional, TRAINING_IDS.length);
});

test('parry, guard break and feint demos show the move without ticking goals', () => {
  const want: Record<string, (e: { k: string; a?: number; v?: number; act?: string; id?: number }) => boolean> = {
    parry: (e) => e.k === 'parry' && e.v === ME,
    break: (e) => e.k === 'guardbreak' && e.a === ME,
    feint: (e) => e.k === 'act' && e.id === ME && e.act === 'feint',
  };
  for (const [id, seen] of Object.entries(want)) {
    const run = new TrainingRun(idx(id));
    run.startDemo();
    let ok = false;
    for (let f = 0; f < 900 && run.demoOn; f++) if (run.tick(0).some((e) => seen(e as never))) ok = true;
    assert.ok(ok, `${id} demo never showed it`);
    assert.deepEqual(run.prog, {}, id);
  }
});

test('reversal drill: the masher mashes every string, and only a reversal off the first block counts', () => {
  const run = new TrainingRun(idx('reversal'));
  Object.assign(run.prog, { block: 1, rev: 2 });
  const strings: number[] = [];
  let links = 0, last = 0;
  for (let f = 0; f < 60 * 12; f++) {
    // a turtle that never swings: guard held (one let-go after any stun), so Cyan's strings play out in full
    run.tick(last = run.me.mode === 'idle' && last & B.SHIELD ? 0 : B.SHIELD);
    const b = run.bots.get(CYAN)!;
    if (b.links) links = b.links;
    else if (links) { strings.push(links); links = 0; }
  }
  assert.ok(strings.length >= 3 && strings.every((n) => n >= 2), `Cyan's strings: ${strings}`);
  assert.ok(!run.done('string'), 'blocking alone never ticks it');
});

console.log(`\ntraining tests passed (${passed})`);
