// Input hold: J and K pressed while you're locked in your own move wait until you can use them, instead of running
// out in the 5-frame buffer. Before, a J pressed in the opener's first 11 frames (or a K in a heavy's first 17)
// expired before the combo window opened and was silently eaten: the classic "button didn't respond".
// Rules it keeps: only J and K are held (W, Space, L, Shift and I keep the plain buffer, so nothing turns into a
// late jump, guard, dash or special cancel), only in your own lockouts (never in hit-stun), and among swings only in
// Duelist combo-tree moves that have routes. Those can only be cancelled on hit into a special, so a held J or K
// becomes the next route or a fresh swing after recovery, never an automatic hit-confirmed cancel.
// Block-stun keeps only the end of the plain buffer: a J or K pressed in its last inputBufferFrames frames waits for
// the first frame you can act (the block reversal, blockEdge.ts), instead of running out a frame or two early. It
// gets that one frame and is then gone, so it never carries into the swing it starts. A press made earlier in the
// block-stun runs out as before. It comes out no sooner than a frame-perfect press, so it beats nothing a perfect
// press couldn't; mashing through the block reaches the same frame (as a mash every 4 frames mostly did before).
// Each button keeps its own countdown, so pressing another button never extends an old press past the cap.
import type { Player } from './sim';
import type { GameConfig } from './config';
import { B } from './input';
import { duelistNode } from './duelistTree';

/** The buttons that can be held. */
export const HOLD_BITS = B.LIGHT | B.HEAVY;

/** Fresh presses this frame: start each held button's own countdown, and mark the ones made late in block-stun. */
export function notePress(p: Player, pressed: number, cfg: GameConfig) {
  if (pressed & B.LIGHT) p.holdLight = [cfg.inputBufferFrames, 0];
  if (pressed & B.HEAVY) p.holdHeavy = [cfg.inputBufferFrames, 0];
  const bits = pressed & HOLD_BITS;
  // p.timer is the block-stun left including this frame (the sim counts it down later in the frame)
  if (p.mode === 'shieldstun' && p.timer <= cfg.inputBufferFrames) p.lateStun |= bits;
  else p.lateStun &= ~bits;
}

/** True while you're locked in a move you chose and a press can't be used yet (see the rules above). */
export function holdsPresses(p: Player): boolean {
  if (p.mode === 'dash' || p.mode === 'parry' || p.mode === 'landing') return true;
  if (p.mode !== 'attack' || p.arch !== 'duelist' || !p.grounded || !p.move) return false;
  return !!duelistNode(p.move)?.routes;
}

/** One frame (skipped in hit-stop, like the buffer): count down unless held, and clear a button that ran out. */
export function tickHold(p: Player, cfg: GameConfig) {
  const holding = holdsPresses(p);
  p.holdLight = tick(p, B.LIGHT, p.holdLight, holding, cfg);
  p.holdHeavy = tick(p, B.HEAVY, p.holdHeavy, holding, cfg);
}

/** [frames left, frames since the press] for one button. */
function tick(p: Player, bit: number, [left, age]: [number, number], holding: boolean, cfg: GameConfig): [number, number] {
  if (!(p.buffer & bit)) { p.lateStun &= ~bit; return [0, 0]; }
  age++;
  if (p.lateStun & bit) {
    if (p.mode === 'shieldstun') return [left, age]; // waits for the end of block-stun
    // the first frame you can act: usable this frame only (left 1, past the hold cap, so nothing holds it after)
    p.lateStun &= ~bit;
    return [1, cfg.inputHoldFrames + 1];
  }
  if (!(holding && age <= cfg.inputHoldFrames)) left--;
  if (left <= 0) p.buffer &= ~bit;
  return [left, age];
}
