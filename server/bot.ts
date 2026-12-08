// A simple practice bot. It is not meant to be good, only to give you something
// to hit when testing alone. It sees the same state as players and outputs a button mask.
import { B } from '../src/shared/input';
import { stageOf, type GameState, type Player } from '../src/shared/sim';

export interface BotBrain {
  last: number;
  cooldown: number;
}

export function botInput(s: GameState, me: Player, brain: BotBrain): number {
  if (me.mode === 'dead' || me.mode === 'out') return 0;
  let b = 0;
  const stage = stageOf(s);
  const main = stage.platforms[0];
  const offstage = me.x < main.x1 - 10 || me.x > main.x2 + 10 || (me.y > main.y + 5 && !me.grounded);
  const tap = (bit: number) => {
    // Buttons only register on press, so alternate frames.
    if (!(brain.last & bit)) b |= bit;
  };

  if (offstage) {
    b |= me.x < stage.centerX ? B.RIGHT : B.LEFT;
    if (me.vy > 0) {
      if (me.jumps > 0) tap(B.JUMP);
      else if (!me.usedUpSpecial && me.y > main.y - 40) {
        b |= B.UP;
        tap(B.SPECIAL);
      } else if (me.airDashes > 0 && me.dashCd === 0) {
        b |= B.UP;
        tap(B.DASH);
      }
    }
    brain.last = b;
    return b;
  }

  // Cash a perfect parry.
  if (me.riposte > 0) {
    tap(B.LIGHT);
    brain.last = b;
    return b;
  }

  // Pick the nearest living enemy.
  let target: Player | null = null;
  let best = Infinity;
  for (const p of s.players) {
    if (p === me || p.mode === 'dead' || p.mode === 'out') continue;
    const d = Math.abs(p.x - me.x) + Math.abs(p.y - me.y);
    if (d < best) {
      best = d;
      target = p;
    }
  }
  if (!target) {
    brain.last = 0;
    return 0;
  }

  const dx = target.x - me.x;
  const dy = target.y - me.y;
  if (brain.cooldown > 0) brain.cooldown--;

  // Do not chase people off the edge.
  const safe = (dir: number) => {
    const nx = me.x + dir * 60;
    return nx > main.x1 + 30 && nx < main.x2 - 30;
  };

  if (Math.abs(dx) < 70 && Math.abs(dy) < 80 && brain.cooldown === 0) {
    if (dx !== 0) b |= dx > 0 ? B.RIGHT : B.LEFT;
    const r = (s.frame * 7 + me.id * 13) % 10;
    if (target.mode === 'attack' && r < 3 && me.grounded) b |= B.SHIELD | (brain.last & B.SHIELD ? 0 : 0);
    else if (dy < -40) {
      b |= B.UP;
      tap(r < 5 ? B.LIGHT : B.HEAVY);
    } else tap(r < 6 ? B.LIGHT : B.HEAVY);
    if (b & (B.LIGHT | B.HEAVY)) brain.cooldown = 14;
  } else {
    const dir = dx > 0 ? 1 : -1;
    if (Math.abs(dx) > 30 && (safe(dir) || target.grounded)) b |= dir > 0 ? B.RIGHT : B.LEFT;
    if (dy < -60 && me.grounded) tap(B.JUMP);
    if (dy > 60 && me.grounded) b |= B.DOWN;
  }
  // Grab a nearby sword.
  if (!me.weapon && s.items.some((i) => Math.abs(i.x - me.x) < 40 && Math.abs(i.y - me.y) < 40)) tap(B.PICKUP);
  brain.last = b;
  return b;
}
