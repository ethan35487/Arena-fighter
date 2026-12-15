// Hit-stun cap and burst-out (Ethan approved for crowd fights): nobody stays locked in hit-stun for more than
// STUN_CAP frames in a row. When the cap is reached the victim bursts out: a hard-light shockwave pushes everyone
// close by away, and the burster gets a short spell of invulnerability so they can't be locked straight back in.
// No damage and no KO credit. Shared sim code: deterministic, plain data only.

import type { GameState, Player } from './sim';

/** Frames (1.5 s) of continuous hit-stun, hit-stop included, before the burst. */
export const STUN_CAP = 90;
/** Frames (0.25 s) out of hit-stun that reset the count: a real escape, not a gap between two hits. */
export const STUN_RESET = 15;
/** px from the burster (feet to feet, horizontally) that the shockwave reaches. */
export const BURST_RADIUS = 140;
/** px/frame the shockwave pushes others away (a grounded fighter slides about 65 px). */
export const BURST_PUSH = 12;
/** Frames the pushed fighters reel (or hold their guard) before they can act. */
export const BURST_REEL = 12;
/** Frames (0.5 s) the burster can't be hit. */
export const BURST_IFRAMES = 30;

/** Player.runBy once a second attacker has hit during the same hit-stun run. */
export const RUN_MIXED = -2;

/**
 * Notes who is hitting p in the current hit-stun run. Call on every hit, before its hit-stun is set: a fresh run
 * belongs to its first attacker, and becomes RUN_MIXED as soon as anyone else lands a hit in it.
 */
export function noteRunHit(p: Player, by: number) {
  const fresh = p.mode !== 'hitstun' && p.stunRun === 0;
  p.runBy = fresh || p.runBy === by ? by : RUN_MIXED;
}

/** Counts continuous hit-stun. Runs every frame for every fighter who is in play, hit-stop frames too. */
export function trackStun(p: Player) {
  if (p.mode !== 'hitstun') {
    p.comboHits = 0;
    p.comboBy = -1;
  }
  if (p.mode === 'hitstun') {
    p.stunRun++;
    p.stunFree = 0;
  } else if (p.stunRun !== 0 && ++p.stunFree >= STUN_RESET) { // (a follow-up ender can leave it below 0)
    p.stunRun = 0;
    p.stunFree = 0;
  }
}

/** Bursts out every fighter who reached the cap this frame. Runs after hits are resolved. */
export function burstOuts(s: GameState) {
  for (const p of s.players) {
    if (p.mode === 'hitstun' && p.stunRun >= STUN_CAP) burst(s, p);
  }
}

function burst(s: GameState, p: Player) {
  p.mode = p.grounded ? 'idle' : 'air';
  p.timer = 0;
  p.move = null;
  p.hitstop = 0;
  p.vx = 0;
  p.vy = Math.min(p.vy, 0); // stop the fall: a burst in the air hangs, it doesn't spike you down
  p.invuln = Math.max(p.invuln, BURST_IFRAMES);
  p.stunRun = 0;
  p.stunFree = 0;
  for (const q of s.players) {
    if (q === p || q.mode === 'dead' || q.mode === 'out' || q.invuln > 0) continue;
    const dx = q.x - p.x;
    if (Math.abs(dx) > BURST_RADIUS || Math.abs(q.y - p.y) > BURST_RADIUS) continue;
    const away = dx > 0 ? 1 : dx < 0 ? -1 : -p.facing;
    const guarding = q.mode === 'shield' || q.mode === 'shieldstun';
    q.mode = guarding ? 'shieldstun' : 'hitstun';
    q.timer = BURST_REEL;
    q.move = null;
    q.vx = away * BURST_PUSH;
    q.hitstop = 0;
  }
  p.stats.bursts++;
  s.events.push({ k: 'burst', v: p.id, x: p.x, y: p.y, r: BURST_RADIUS });
}
