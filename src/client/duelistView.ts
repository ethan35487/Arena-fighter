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
import { ClipDef, FrameState, Pose, RigDef, mix, toWorld } from '../rig/core';
import { Locomotion, LocoTuning, StepGait, follow } from '../rig/locomotion';
import { loadRigTextures, PhaserRig } from '../rig/phaserRig';
import { DUELIST_CLIPS, DUELIST_RIG } from '../fighters/duelist';
import { duelistNode } from '../shared/duelistTree';
import { playCue } from './audio';
import { scrapeCue } from './audioMix';

/** Render scale: the rig's 196-unit body drawn a little taller than the 70 px hurtbox (helmet and stance). */
export const RIG_SCALE = (PLAYER_H / DUELIST_RIG.hurtbox.h) * 1.1;

/** Locomotion tuned to the sim's numbers (px/s on screen). Longer strides than the preview so a
 *  ~77 px fighter at 360 px/s runs at about 3 strides a second with planted feet, not a blur. */
const GAME_TUNING: LocoTuning = { runSpeed: 360, stride: [16, 50], stance: [0.5, 0.28], jumpV: 960 };

const F = 1 / 60;
const SIM_DASH_FRAMES = 11; // sim.ts DASH_FRAMES
/** Light-input clips: the sim lets these move at up to 70% of run speed (sim.ts LIGHT_MOVE), so the legs step under them. */
const LIGHT_CLIPS = new Set(['l1', 'l2', 'l3', 'hl', 'lhl', 'hll', 'hhl']);
/** Legs stepping under a light on the move: the run's cadence at the same speed (never faster, so no
 *  shuffle), a stride capped for attack stances, hips at the rig's pelvis, 88 of the leg's 91 units of reach. */
const STEP_GAIT = { maxStride: 30, minStance: 0.26, maxLift: 16, reach: 88, legs: [
  { ik: 'leg_f', foot: 'foot_f', hip: [3, -98] as [number, number] },
  { ik: 'leg_b', foot: 'foot_b', hip: [-3, -98] as [number, number] },
] };

/** Moves whose blade throws sparks while live (the floor-scrape sparks come from any blade that drags on the ground). */
/** Swing standard (8 Dec): every blade attack throws tip sparks while live and scrapes the floor. */
const SPARK_CLIPS = new Set(Object.keys(DUELIST_CLIPS).filter((k) => DUELIST_CLIPS[k].hitbox?.id === 'blade'));
const LIGHT_SPARK = new Set(['l1', 'l2', 'l3', 'lhl', 'hll', 'hhl', 'dashLight', 'jumpLight']);
const TURN_TIME = 3 / 60; // a turn eases through the flip over this long (looks only)
/** Milliseconds between floor-scrape sounds from one blade, so a long drag reads as grinding, not a buzz. */
const SCRAPE_GAP_MS = 110;
const SPARK_CAP = 160; // streaks alive at once across every fighter (8-player readability)

interface Streak { x: number; y: number; vx: number; vy: number; len: number; life: number; age: number; color: number; w: number }

/** Hard-light spark streaks: short lines that fly off, fall under gravity and fade. Shared by every Duelist view. */
class Sparks {
  private list: Streak[] = [];
  private seed = 7;
  constructor(private g: Phaser.GameObjects.Graphics) {}
  rnd() { this.seed = (this.seed * 16807) % 2147483647; return this.seed / 2147483647; }
  add(st: Omit<Streak, 'age'>) { if (this.list.length < SPARK_CAP) this.list.push({ ...st, age: 0 }); }
  update(dt: number) {
    const g = this.g;
    g.clear();
    for (const l of this.list) {
      l.age += dt;
      l.x += l.vx * dt;
      l.y += l.vy * dt;
      l.vy += 900 * dt;
      const u = l.age / l.life;
      if (u >= 1) continue;
      const m = Math.hypot(l.vx, l.vy) || 1;
      g.lineStyle(l.w, l.color, 1 - u).lineBetween(l.x, l.y, l.x - (l.vx / m) * l.len, l.y - (l.vy / m) * l.len);
    }
    this.list = this.list.filter((l) => l.age < l.life);
  }
}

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
  const base = name;
  if (base === 'finisherRise') return 'l1h'; // Crescent Rise reads as a rising cut
  const node = duelistNode(base); // combo-tree moves name their own clip
  if (node && DUELIST_CLIPS[node.clip]) return node.clip;
  switch (base) {
    case 'jab':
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
    case 'finisher': // Stepping Thrust
    case 'finisherRecoil': // Recoil Cut
      return 'l3';
    case 'finisherRise': // Crescent Rise
      return 'l1h';
    case 'riposte': // perfect-parry counter (riposteLow after a low deflect, picked in update)
      return 'riposte';
    case 'dashThrust':
      return 'dashHeavy';
    case 'ghostStep':
      return 'dashLight';
    case 'downHeavy':
      return 'l2h';
    case 'sideSpecial':
      return 'dashLight';
    case 'airHeavy': // Leaping slash (overhead)
    case 'upAirHeavy':
    case 'downAirHeavy':
      return 'jumpHeavy';
    case 'airLight': // Air slash (overhead)
    case 'upAirLight':
    case 'downAirLight':
      return 'jumpLight';
  }
  const mv = moveByName(name);
  if (/dash|step/i.test(base)) return mv && mv.tier >= 2 ? 'dashHeavy' : 'dashLight';
  if (!mv) return 'l1';
  if (mv.aerial) return 'jumpLight';
  return mv.tier === 1 ? 'l1' : 'heavy';
}


class DuelistView {
  readonly rig: PhaserRig;
  private loco = new Locomotion(GAME_TUNING);
  private last = { mode: '', move: '' as string | null, moveFrame: 0, jumps: 1, hitFrame: -1 };
  private clipStart = 0; // clip time the current timed clip started at
  private reactTotal = 1; // sim frames of the current reaction (stun, shield break)
  private reactLeft = 0;
  private deflectFrames = 0;
  private footY = 0; // feet y at the last update, to tell low from high deflects
  private lowDeflect = false; // the last deflect was low, so the riposte rips upward
  private tilt = { x: 0, v: 0 };
  private dark = false; // broken guard: the rig's neon is dimmed
  private step = new StepGait(GAME_TUNING, STEP_GAIT); // legs stepping under a light swung on the move
  seenAt = 0;

  sparks?: Sparks;
  constructor(scene: Phaser.Scene, rig: RigDef, readonly trim: number, p: Player) {
    this.rig = new PhaserRig(scene, p.x, p.y, rig, DUELIST_CLIPS, { scale: RIG_SCALE, res: 1 });
    this.rig.setDepth(5);
    this.rig.player.play('move');
    this.rig.player.layer = (pose, clip) => this.stepLegs(pose, clip);
    this.loco.reset(p.facing, p.grounded);
  }

  /** Legs step under a light swung on the move (the sim keeps up to 70% of run speed), so the feet don't skate. */
  private stepLegs(pose: Pose, clip: string): Pose {
    return LIGHT_CLIPS.has(clip) ? this.step.apply(pose) : pose;
  }

  /** Played when this player lands a parry. Movement input cancels it. A strike met below the
   *  pelvis (100 rig units above the feet) gets the low deflect, anything higher the normal one. */
  deflect(contactY?: number) {
    const low = contactY !== undefined && contactY > this.footY - 100 * RIG_SCALE;
    this.lowDeflect = low;
    const clip = low ? 'deflectLow' : 'deflect';
    this.deflectFrames = Math.round(DUELIST_CLIPS[clip].duration * 60);
    this.play(clip);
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
    this.footY = p.y;
    const L0 = this.last;
    const frozen = p.hitstop > 0;
    const dt = frozen ? 0 : dtReal;
    const rp = this.rig.player;

    // ---- locomotion (kept running during attacks so recovery blends straight back into movement)
    if (L0.mode === 'dead' || L0.mode === 'out' || L0.mode === '') {
      this.loco.reset(p.facing, p.grounded);
      this.rig.faceVis = p.facing;
      rp.play('move', true);
    }
    if (!p.grounded && p.jumps < L0.jumps && p.vy < 0 && p.mode === 'air') this.loco.airJump();
    this.loco.squat = p.mode === 'jumpsquat';
    const inputDir = (p.btn & B.RIGHT ? 1 : 0) - (p.btn & B.LEFT ? 1 : 0);
    const vx = p.vx * 60;
    const vy = p.vy * 60;
    const loco = this.loco.update({ vx, vy, grounded: p.grounded, facing: p.facing, inputDir, dt, scale: RIG_SCALE, fastFall: p.fastFall });
    // legs stepping under a light on the move: the run's stride cycle carries on through the swing
    // (backwards when backing off) and is handed back to the run when the swing ends
    this.step.update(vx * p.facing, dt, RIG_SCALE, p.mode === 'attack' && p.grounded && LIGHT_CLIPS.has(rp.clip), loco);

    // ---- pick the clip for the sim state
    let clipDt = dt;
    let tiltTarget = 0;
    const entered = p.mode !== L0.mode;
    // (a late parry keeps you in guard or in your tapped parry, so those modes let the deflect play out too)
    const deflectOk = p.mode === 'idle' || p.mode === 'air' || p.mode === 'shield' || p.mode === 'parry';
    if (this.deflectFrames > 0 && (!deflectOk || inputDir !== 0 || p.btn & (B.JUMP | B.UP))) this.deflectFrames = 0;

    switch (p.mode) {
      case 'attack': {
        const name = p.move ?? 'jab';
        if (entered || name !== L0.move || p.moveFrame < L0.moveFrame) {
          // Coming straight out of the previous swing is a combo-tree route: the clip enters at its
          // linkStart, matching the frames the sim trims off the windup.
          const linked = L0.mode === 'attack' && (duelistNode(name)?.link ?? 0) > 0;
          let clip = clipForMove(name);
          if (clip === 'riposte' && this.lowDeflect) clip = 'riposteLow';
          const c = DUELIST_CLIPS[clip];
          this.play(clip, true, linked ? c.linkStart ?? 0 : 0);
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
      case 'shield':
      case 'parry':
        if (this.deflectFrames > 0) {
          if (!frozen) this.deflectFrames--;
          break;
        }
        if (p.mode === 'parry') {
          // Tapped L (let go inside the window): the parry flick, caught up to the frames since the press
          // so the white blade lines up with the sim's window. Its whiff pose plays on into the recovery.
          if (rp.clip !== 'parry') this.play('parry', true, Math.min(s.frame - p.shieldPressFrame, 12) / 60);
          break;
        }
        // Holding L is a guard from the first frame. The parry window is live underneath it, so a
        // well-timed hold still deflects, but it only looks like a parry if it actually parries.
        if (rp.clip !== 'guard') this.play('guard');
        break;
      case 'shieldstun':
        if (entered) this.play('blockstun');
        break;
      case 'hitstun':
        // restart on every fresh hit, then hold the end pose for the rest of the stun
        if (entered || p.lastHitFrame !== L0.hitFrame) this.play('hurt');
        break;
      case 'stunned':
      case 'clash':
      case 'shieldbreak': {
        const clip = p.mode === 'stunned' ? 'parried' : p.mode === 'clash' ? 'clash' : 'guardBreak';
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
        } else if (p.mode === 'landing' && (rp.clip === 'plungeLand' || (entered && rp.clip === 'jumpHeavy'))) {
          // Leaping slash touchdown: the slash landing, time-warped over the sim's landing (short after a hit, long after a whiff)
          if (rp.clip !== 'plungeLand') {
            this.play('plungeLand');
            this.reactTotal = Math.max(1, p.timer + 1);
          }
          const t = ((this.reactTotal - p.timer) / this.reactTotal) * DUELIST_CLIPS.plungeLand.duration;
          clipDt = Math.max(0, t - rp.time);
        } else if (rp.clip === 'parry' && p.mode === 'landing' && rp.time < DUELIST_CLIPS.parry.duration) {
          // a tapped parry that found nothing: let the off-balance whiff pose finish
        } else if (rp.clip !== 'move') rp.play('move');
    }

    // ---- pose
    follow(this.tilt, tiltTarget, 40, Math.max(dtReal, 1e-4));
    const r = this.tilt.x * p.facing;
    const h = 100 * RIG_SCALE; // pivot at the pelvis
    this.rig.setPosition(p.x - h * Math.sin(r), p.y - h + h * Math.cos(r));
    this.rig.setRotation(r);
    this.rig.facing = p.facing;
    // a turn eases through the flip over 3 frames (looks only; the sim turned at once)
    const turnStep = (2 / TURN_TIME) * dtReal;
    const fv = this.rig.faceVis ?? p.facing;
    this.rig.faceVis = Math.abs(p.facing - fv) <= turnStep ? p.facing : fv + Math.sign(p.facing - fv) * turnStep;
    // floor: standing on a surface, so the blade can't cut below the feet (it rides along the ground instead)
    const ctx = { vx: vx * p.facing, vy, loco, floor: p.grounded }; // ClipCtx plus the Locomotion state the move clip reads
    const fs = this.rig.tick(clipDt, ctx);
    this.bladeFx(fs, p, dt);

    // Broken guard: the neon goes dark for the whole break, relighting briefly every 8 frames, so everyone sees who's open.
    const dark = p.guardBroken > 0 && s.frame % 8 < 6;
    if (dark !== this.dark) {
      this.dark = dark;
      for (const o of this.rig.list) {
        const img = o as Phaser.GameObjects.Image;
        if (img.setTint) {
          if (dark) img.setTint(0x4a4a4a);
          else img.clearTint();
        }
      }
    }
    this.rig.setAlpha(p.invuln > 0 ? (s.frame % 6 < 3 ? 0.35 : 0.75) : 1);
    this.rig.setVisible(true);

    this.last = { mode: p.mode, move: p.move, moveFrame: p.moveFrame, jumps: p.jumps, hitFrame: p.lastHitFrame };
  }

  tipPrev: [number, number] | null = null;
  /** Blade tip over the last 4 frames: the cut's real direction, for the slash mark on hit. */
  tipHist: [number, number][] = [];
  private scrapeAt = 0;
  /** Local player id for audio ownership (-1 = spectator); set by DuelistViews each frame. */
  myId = -1;
  /** Sparks: kicked off the floor wherever a fast blade drags along it, and flung off the tip of a spark move while it's live. */
  private bladeFx(fs: FrameState, p: Player, dt: number) {
    const tb = this.rig.rig.trail;
    if (!tb || !this.sparks) return;
    const [t] = this.rig.hitboxToWorld([toWorld(fs.world[tb.bone], tb.tip)]);
    const prev = this.tipPrev;
    this.tipPrev = t;
    if (dt > 0) { this.tipHist.push(t); if (this.tipHist.length > 5) this.tipHist.shift(); }
    if (!prev || dt <= 0 || p.mode !== 'attack') return;
    const vx = (t[0] - prev[0]) / dt, vy = (t[1] - prev[1]) / dt;
    const sp = Math.hypot(vx, vy);
    const spark = SPARK_CLIPS.has(this.rig.player.clip);
    const S = this.sparks;
    if (p.grounded && (fs.floorContact || (spark && t[1] >= p.y - 7 * RIG_SCALE)) && sp > (spark ? 60 : 160)) {
      const now = performance.now();
      if (now - this.scrapeAt > SCRAPE_GAP_MS) {
        this.scrapeAt = now;
        const sc = scrapeCue(p.id, this.myId);
        if (sc) playCue(sc);
      }
      const back = -Math.sign(vx || p.facing);
      for (let i = 0; i < 2; i++)
        S.add({ x: t[0], y: p.y, vx: back * (50 + S.rnd() * 150) + vx * 0.15, vy: -(90 + S.rnd() * 170), len: 3 + S.rnd() * 4, life: 0.14 + S.rnd() * 0.12, color: i ? 0xffffff : this.trim, w: 1.5 });
    }
    if (spark && fs.hot && sp > 250) {
      for (let i = 0, n = LIGHT_SPARK.has(this.rig.player.clip) ? 1 : 2; i < n; i++) {
        const k = 0.35 + S.rnd() * 0.35, j = (S.rnd() - 0.5) * 0.5;
        S.add({ x: t[0], y: t[1], vx: vx * k - vy * j, vy: vy * k + vx * j, len: 4 + S.rnd() * 5, life: 0.1 + S.rnd() * 0.1, color: i ? this.trim : 0xffffff, w: i ? 1 : 1.5 });
      }
    }
  }

  /** Not drawn this frame (dead, respawning): hide, and snap to the respawn pose when next drawn. */
  cull() {
    this.rig.setVisible(false);
  }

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

  private sparks: Sparks;
  private dt = 0;
  /** Low FX: only your own blade throws sparks. */
  lowFx = false;
  myId = -1;

  constructor(private scene: Phaser.Scene) {
    this.sparks = new Sparks(scene.add.graphics().setDepth(10)); // above the rigs (depth 5), with the hit effects
  }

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
    v.myId = this.myId;
    v.sparks = this.lowFx && p.id !== this.myId ? undefined : this.sparks;
    this.dt = Math.max(this.dt, Math.min(dtSec, 0.1));
    v.seenAt = this.tick;
    v.update(p, s, Math.min(dtSec, 0.1));
    return true;
  }

  /** Off-screen: keep the animation running (so it looks right coming back into view) but don't draw it. */
  /** Screen direction of this Duelist's blade tip over its last 4 frames, if it moved enough to read as a cut. */
  cutDir(id: number): number | null {
    const h = this.views.get(id)?.tipHist;
    if (!h || h.length < 2) return null;
    const dx = h[h.length - 1][0] - h[0][0], dy = h[h.length - 1][1] - h[0][1];
    return Math.hypot(dx, dy) < 4 ? null : Math.atan2(dy, dx);
  }

  /** This Duelist's blade tip on screen (last drawn frame), for the parry glint. */
  tip(id: number): [number, number] | null {
    return this.views.get(id)?.tipPrev ?? null;
  }

  cull(id: number) {
    this.views.get(id)?.cull();
  }

  deflect(id: number, contactY?: number) {
    this.views.get(id)?.deflect(contactY);
  }

  /** Call once per render frame after drawing: hides rigs of players that weren't drawn (dead, left). */
  endFrame(s: GameState | null) {
    this.sparks.update(this.dt);
    this.dt = 0;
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
