// Draws Duelist players with the Hard-Light skeletal rig (src/rig, src/fighters) instead of the
// placeholder stick figure. Visual only: the sim decides everything (position, hitboxes, timing)
// and this reads the predicted state each render frame.
//
// - Free movement is the one Locomotion-driven `move` clip, fed the body's real velocity.
// - Attacks are time-warped so the clip's hitbox window lines up with the sim's active frames
//   (startup -> windup, active -> contact, recovery -> follow-through). The white blade is on
//   exactly when the sim's hitbox is live.
// - Hit-stop freezes the rig. Input never waits for the rig: when the sim changes state the rig
//   follows on the same frame and crossfades.
import Phaser from 'phaser';
import type { GameState, Player } from '../shared/sim';
import { moveByName } from '../shared/moves';
import { B } from '../shared/input';
import { PLAYER_H } from '../shared/stage';
import { ClipDef, RigDef, mix } from '../rig/core';
import { Locomotion, LocoTuning, follow } from '../rig/locomotion';
import { loadRigTextures, PhaserRig } from '../rig/phaserRig';
import { DUELIST_CLIPS, DUELIST_RIG } from '../fighters/duelist';

/** Render scale: the rig's 196-unit body drawn a little taller than the 70 px hurtbox (helmet and stance). */
export const RIG_SCALE = (PLAYER_H / DUELIST_RIG.hurtbox.h) * 1.1;

/** Locomotion tuned to the sim's numbers (px/s on screen). Longer strides than the preview so a
 *  ~77 px fighter at 420 px/s runs at about 3 strides a second with planted feet, not a blur. */
const GAME_TUNING: LocoTuning = { runSpeed: 420, stride: [16, 50], stance: [0.5, 0.28], jumpV: 960 };

const F = 1 / 60;
const SIM_DASH_FRAMES = 11; // sim.ts DASH_FRAMES
const LIGHT_CHAIN: Record<string, string> = { l1: 'l2', l2: 'l3', l3: 'l1' };
/** Frames after a light ends during which the next light continues the l1 -> l2 -> l3 string. */
const CHAIN_GAP = 20;

const rigs = new Map<string, { rig: RigDef; ready: boolean }>();

/** The Duelist with this player's trim colour (palette swap, no art changes). */
function rigFor(scene: Phaser.Scene, trim: number) {
  const hex = '#' + trim.toString(16).padStart(6, '0');
  let r = rigs.get(hex);
  if (!r) {
    const rig: RigDef = {
      ...DUELIST_RIG,
      name: `duelist_${hex.slice(1)}`,
      palette: { ...DUELIST_RIG.palette, trim: hex, trimLo: mix(hex, '#000000', 0.58) },
    };
    const entry = { rig, ready: false };
    rigs.set(hex, entry);
    r = entry;
    // res 1: one texture pixel per rig unit is still ~2.5x the on-screen size.
    loadRigTextures(scene, rig, 1).then(
      () => (entry.ready = true),
      (e) => console.warn('Duelist rig textures failed, keeping the placeholder', e),
    );
  }
  return r;
}

/** Which rig clip shows a sim move. Unknown names (new moves) fall back on tier and air/ground. */
function clipForMove(name: string): string {
  const base = name.replace('sword_', '');
  switch (base) {
    case 'jab':
    case 'throw':
      return 'l1';
    case 'sideLight':
    case 'downLight':
      return 'l2';
    case 'upLight':
    case 'upHeavy':
    case 'upSpecial':
      return 'l1h';
    case 'sideHeavy':
      return 'heavy';
    case 'downHeavy':
      return 'l2h';
    case 'sideSpecial':
      return 'dashLight';
    case 'downAirHeavy':
      return 'jumpHeavy';
    case 'airLight':
    case 'upAirLight':
    case 'downAirLight':
    case 'airHeavy':
    case 'upAirHeavy':
      return 'jumpLight';
  }
  const mv = moveByName(name);
  if (/dash|step/i.test(base)) return mv && mv.tier >= 2 ? 'dashHeavy' : 'dashLight';
  if (!mv) return 'l1';
  if (mv.aerial) return 'jumpLight';
  return mv.tier === 1 ? 'l1' : 'heavy';
}

const isGroundLight = (name: string) => /^(sword_)?(jab|sideLight)$/.test(name);

class DuelistView {
  readonly rig: PhaserRig;
  private loco = new Locomotion(GAME_TUNING);
  private last = { mode: '', move: '' as string | null, moveFrame: 0, jumps: 1, hitFrame: -1 };
  private clipStart = 0; // clip time the current timed clip started at
  private reactTotal = 1; // sim frames of the current reaction (stun, shield break)
  private reactLeft = 0;
  private chain = { clip: '', endFrame: -999 };
  private deflectFrames = 0;
  private tilt = { x: 0, v: 0 };
  private bladeAlpha = -1;
  seenAt = 0;

  constructor(scene: Phaser.Scene, rig: RigDef, readonly trim: number, p: Player) {
    this.rig = new PhaserRig(scene, p.x, p.y, rig, DUELIST_CLIPS, { scale: RIG_SCALE, res: 1 });
    this.rig.setDepth(5);
    this.rig.player.play('move');
    this.loco.reset(p.facing, p.grounded);
  }

  /** Played when this player lands a parry. Movement input cancels it. */
  deflect() {
    this.deflectFrames = Math.round(DUELIST_CLIPS.deflect.duration * 60);
    this.play('deflect');
  }

  private play(name: string, restart = true, startAt = 0) {
    this.rig.player.play(name, restart, startAt);
    this.clipStart = startAt;
  }

  /** Clip time for a sim attack frame: windup, contact and follow-through each map onto their own part. */
  private attackTime(p: Player, c: ClipDef) {
    const f = p.moveFrame;
    const S = p.mvStartup;
    const A = p.mvActive;
    const T = Math.max(p.mvTotal, S + A + 1);
    if (!c.hitbox || A <= 0) return this.clipStart + (f / T) * (c.duration - this.clipStart);
    const [h0, h1] = c.hitbox.window;
    if (f <= S) return this.clipStart + (f / Math.max(1, S)) * Math.max(0, h0 - this.clipStart);
    if (f <= S + A) return h0 + ((f - S) / A) * (h1 - h0);
    return h1 + ((f - S - A) / (T - S - A)) * (c.duration - h1);
  }

  update(p: Player, s: GameState, dtReal: number) {
    const L0 = this.last;
    const frozen = p.hitstop > 0;
    const dt = frozen ? 0 : dtReal;
    const rp = this.rig.player;

    // ---- locomotion (kept running during attacks so recovery blends straight back into movement)
    if (L0.mode === 'dead' || L0.mode === 'out' || L0.mode === '') {
      this.loco.reset(p.facing, p.grounded);
      rp.play('move', true);
    }
    if (!p.grounded && p.jumps < L0.jumps && p.vy < 0 && p.mode === 'air') this.loco.airJump();
    this.loco.squat = p.mode === 'jumpsquat';
    const inputDir = (p.btn & B.RIGHT ? 1 : 0) - (p.btn & B.LEFT ? 1 : 0);
    const vx = p.vx * 60;
    const vy = p.vy * 60;
    const loco = this.loco.update({ vx, vy, grounded: p.grounded, facing: p.facing, inputDir, dt, scale: RIG_SCALE, fastFall: p.fastFall });

    // ---- pick the clip for the sim state
    let clipDt = dt;
    let tiltTarget = 0;
    const entered = p.mode !== L0.mode;
    if (this.deflectFrames > 0 && ((p.mode !== 'idle' && p.mode !== 'air') || inputDir !== 0 || p.btn & (B.JUMP | B.UP))) this.deflectFrames = 0;

    switch (p.mode) {
      case 'attack': {
        const name = p.move ?? 'jab';
        if (entered || name !== L0.move || p.moveFrame < L0.moveFrame) {
          let clip = clipForMove(name);
          const prev = this.chain;
          const linked = s.frame - prev.endFrame <= CHAIN_GAP && prev.clip in LIGHT_CHAIN;
          if (linked && isGroundLight(name)) clip = LIGHT_CHAIN[prev.clip];
          else if (linked && /^(sword_)?sideHeavy$/.test(name)) clip = DUELIST_CLIPS[prev.clip].routes?.heavy ?? clip;
          const c = DUELIST_CLIPS[clip];
          this.play(clip, true, linked ? c.linkStart ?? 0 : 0);
          this.chain = { clip, endFrame: Number.POSITIVE_INFINITY };
        }
        const c = DUELIST_CLIPS[rp.clip];
        clipDt = Math.max(0, this.attackTime(p, c) - rp.time);
        break;
      }
      case 'dash': {
        const clip = p.grounded && p.dashY === 0 ? 'dash' : 'airDash';
        if (entered || rp.clip !== clip) this.play(clip);
        const t = (p.timer / SIM_DASH_FRAMES) * DUELIST_CLIPS[clip].duration;
        clipDt = Math.max(0, t - rp.time);
        // 8-way air dash: the flat dash pose is turned to the dash direction, pivoting at the hips
        if (clip === 'airDash' && p.dashY !== 0) tiltTarget = Math.atan2(p.dashY, Math.abs(p.dashX));
        break;
      }
      case 'shield': {
        // Tap = parry pose for the parry window, hold = guard.
        const clip = s.frame - p.shieldPressFrame < 10 ? 'parry' : 'guard';
        if (rp.clip !== clip) this.play(clip);
        break;
      }
      case 'shieldstun':
        if (entered) this.play('blockstun');
        break;
      case 'hitstun':
        // restart on every fresh hit, then hold the end pose for the rest of the stun
        if (entered || p.lastHitFrame !== L0.hitFrame) this.play('hurt');
        break;
      case 'stunned':
      case 'shieldbreak': {
        const clip = p.mode === 'stunned' ? 'parried' : 'guardBreak';
        if (entered) {
          this.play(clip);
          this.reactTotal = Math.max(1, p.timer + 1);
        }
        const t = ((this.reactTotal - p.timer) / this.reactTotal) * DUELIST_CLIPS[clip].duration;
        clipDt = Math.max(0, t - rp.time);
        break;
      }
      default: // idle, air, jumpsquat, landing
        if (this.deflectFrames > 0) {
          if (!frozen) this.deflectFrames--;
        } else if (rp.clip !== 'move') rp.play('move');
    }
    if (L0.mode === 'attack' && p.mode !== 'attack') this.chain.endFrame = s.frame;

    // ---- pose
    follow(this.tilt, tiltTarget, 40, Math.max(dtReal, 1e-4));
    const r = this.tilt.x * p.facing;
    const h = 100 * RIG_SCALE; // pivot at the pelvis
    this.rig.setPosition(p.x - h * Math.sin(r), p.y - h + h * Math.cos(r));
    this.rig.setRotation(r);
    this.rig.facing = p.facing;
    const ctx = { vx: vx * p.facing, vy, loco }; // ClipCtx plus the Locomotion state the move clip reads
    this.rig.tick(clipDt, ctx);

    // Hard-light blade: a faint projection unarmed, solid once the sword pickup is held.
    const ba = p.weapon === 'sword' ? 1 : 0.38;
    if (ba !== this.bladeAlpha) {
      this.bladeAlpha = ba;
      for (const o of this.rig.list) {
        const key = (o as Phaser.GameObjects.Image).texture?.key ?? '';
        if (/\.(katana|blade)(\.hot)?$/.test(key)) (o as Phaser.GameObjects.Image).setAlpha(ba);
      }
    }
    this.rig.setAlpha(p.invuln > 0 ? (s.frame % 6 < 3 ? 0.35 : 0.75) : 1);
    this.rig.setVisible(true);

    this.last = { mode: p.mode, move: p.move, moveFrame: p.moveFrame, jumps: p.jumps, hitFrame: p.lastHitFrame };
  }

  /** Not drawn this frame (dead, respawning): hide, and snap to the respawn pose when next drawn. */
  hide() {
    this.rig.setVisible(false);
    this.last.mode = 'dead';
  }

  destroy() {
    this.rig.destroy();
  }
}

/** One rig per Duelist player, created when its textures are ready. */
export class DuelistViews {
  private views = new Map<number, DuelistView>();
  private tick = 0;

  constructor(private scene: Phaser.Scene) {}

  /** Draw this player with the rig. Returns false while textures load (caller draws the placeholder). */
  draw(p: Player, s: GameState, trim: number, dtSec: number): boolean {
    let v = this.views.get(p.id);
    if (v && v.trim !== trim) {
      v.destroy();
      this.views.delete(p.id);
      v = undefined;
    }
    if (!v) {
      const r = rigFor(this.scene, trim);
      if (!r.ready) return false;
      v = new DuelistView(this.scene, r.rig, trim, p);
      this.views.set(p.id, v);
    }
    v.seenAt = this.tick;
    v.update(p, s, Math.min(dtSec, 0.1));
    return true;
  }

  deflect(id: number) {
    this.views.get(id)?.deflect();
  }

  /** Call once per render frame after drawing: hides rigs of players that weren't drawn (dead, left). */
  endFrame(s: GameState | null) {
    for (const [id, v] of this.views) {
      if (v.seenAt === this.tick) continue;
      if (!s || !s.players.some((p) => p.id === id)) {
        v.destroy();
        this.views.delete(id);
      } else {
        v.hide();
      }
    }
    this.tick++;
  }
}
