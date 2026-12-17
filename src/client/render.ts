// Phaser scene that draws the game state. Placeholder art in the Cyber-Neon /
// Hard-Light direction: every fighter is a procedural skeletal rig with a dark
// chassis, one neon trim colour, and bright white reserved for live hitboxes.
// Swapping in real rigs later only means replacing drawFighter().
import Phaser from 'phaser';
import { activeHit, hitboxRect, liveFocus, GameEvent, GameState, Player, GUARD_PIPS, FOCUS_RANGE, FOCUS_FRAMES, streakTier } from '../shared/sim';
import { moveByName } from '../shared/moves';
import { FEINT_GLINT, FEINT_RECOVERY } from '../shared/feint';
import { PLAYER_H, Stage, VIEW_H, VIEW_W } from '../shared/stage';
import { stageOf } from '../shared/sim';
import { cameraWant, CameraRig, CamKick, CROWD_PLAYERS } from './camera';
import { OffscreenArrows } from './offscreenArrows';
import { getUiScale } from './uiScale';
import type { RenderSmoother } from './smooth';
import type { RemoteInterp } from './interp';

/** Hard cap on live hit effects, so an 8-player pile-up can't snowball the draw cost. */
const MAX_FX = 60;
const BURST_WAVE_LIFE = 20; // frames the burst shockwave takes to reach its radius and fade
/** World px around the view inside which fighters and effects are still drawn (a long swing can reach in). */
const CULL_PAD = 160;
import { DuelistViews } from './duelistView';

// Trim colours live in the shared cosmetics list; the sim gives each player a unique one (Player.trim).
export { TRIM_HEX as TRIMS, TRIM_CSS } from '../shared/cosmetics';
import { TRIM_HEX as TRIMS, TRIM_CSS } from '../shared/cosmetics';
import { playCue } from './audio';
import { cueFor } from './audioMix';
import { crushBlockPlan, drawEnderFx, enderPlan } from './enderFx';
import type { EnderPlan } from './enderFx';
const CHASSIS = 0x121624;
const CHASSIS_EDGE = 0x1e2438;
const WHITE = 0xffffff;
/** Stage edges: a dim steel line, so the stage never competes with a fighter's trim (cyan is a trim). */
const STAGE_EDGE = 0x5d7396;
/** Readability caps for crowded matches (8 players). Effects must never be bigger than a fighter. */
const SPARK_MAX = 30; // hit spark radius cap (a fighter is ~77 px tall)
/** Name tag and HUD sizes are in screen (css) px at 100% interface size; the arena works in canvas px, so these
 *  convert. The canvas scale is clamped so a huge or tiny window doesn't blow the tags up or shrink them to dots. */
const TAG_FONT_PX = 22;
const TAG_ROW_PX = 28;
const CANVAS_SCALE_MIN = 0.55;
const CANVAS_SCALE_MAX = 1.5;
/** Re-measure the HUD's height (css px) this often, in frames, to keep arrows clear of it. */
const HUD_MEASURE_EVERY = 20;
const HUD_GAP_PX = 8;
/** The match timer strip on top that arrows keep clear of (css px at 100%). */
const ARROW_TOP_PX = 52;
/** Camera kick sizes (screen px at the peak). A hit kicks KICK_PER_KB per knockback unit, up to KICK_HIT_MAX. */
const KICK_PER_KB = 0.35;
const KICK_HIT_MAX = 12;
const KICK_SMALL = 4;
const KICK_MEDIUM = 8;
const KICK_KO = 14;
/** Screen flash on a kill-move ender you are part of, ms (shorter than the perfect parry's). */
const ENDER_FLASH_MS = 45;
/** Parry glint: shown from this many frames before a foe's hitbox comes out, down to this many. */
const GLINT_LEAD = [8, 2];
const SLASH_ANGLE = (40 * Math.PI) / 180; // Run-up Uppercut slash mark, above forward (other cuts follow the blade tip)
/** Feint tell: trim seams either side of the fighter, px out from the centre, and the on/off stutter step in frames. */
const FEINT_SEAM_X = 22;
const FEINT_STUTTER = 2;
const OTHERS_FX = 0.7; // effects between two other players are drawn smaller and fainter than your own

interface Fx {
  kind: 'spark' | 'core' | 'ring' | 'glitch' | 'shards' | 'slash' | 'wave' | 'beam' | 'floorwave' | 'arc';
  /** Direction (radians, screen space) for 'slash' and 'beam'; the foe's starting side (±1) for 'arc'. */
  dir?: number;
  x: number;
  y: number;
  t: number;
  life: number;
  color: number;
  size: number;
  seed: number;
  /** Involves the local player: full size and the chromatic split. Everyone else's effects stay quiet. */
  local: boolean;
}

export class ArenaScene extends Phaser.Scene {
  getState: () => GameState | null = () => null;
  myId = -1;
  /** Extra world-space drawing on top of the fighters (Training's gates, platform glow and parry ring). */
  extraDraw: ((g: Phaser.GameObjects.Graphics, s: GameState) => void) | null = null;
  private world!: Phaser.GameObjects.Graphics;
  private fxg!: Phaser.GameObjects.Graphics;
  private labels = new Map<number, Phaser.GameObjects.Text>();
  private arrows!: OffscreenArrows;
  private hudHeightPx = 0;
  private hudMeasured = 0;
  private fx: Fx[] = [];
  private trails = new Map<number, { x: number; y: number }[]>();
  private seed = 1;
  private fxLocal = false;
  private duelists!: DuelistViews;
  private bg!: Phaser.GameObjects.Graphics;
  /** Stage the background was drawn for; a new match on another stage redraws it and snaps the camera. */
  private bgStage = '';
  private camRig = new CameraRig();
  private camKick = new CamKick();
  /** Visual smoothing of fighter positions (interpolation + snapshot-correction easing). Set by main. */
  smoother: RenderSmoother | null = null;
  getAlpha: () => number = () => 1;
  /** Called each render frame with your own fighter (F3 press-to-motion meter). */
  onFrame: ((me: Player | undefined) => void) | null = null;
  /** Snapshot interpolation for other fighters (online only; Training has none). Set by main. */
  getInterp: () => RemoteInterp | null = () => null;
  /** Low FX setting: no shake/flash, no effects between other fighters. */
  lowFx = false;

  constructor() {
    super('arena');
  }

  create() {
    this.bg = this.add.graphics();
    this.bg.setDepth(-1);
    this.world = this.add.graphics();
    this.fxg = this.add.graphics().setDepth(10); // above the rigs (depth 5)
    this.duelists = new DuelistViews(this);
  }

  /** Feed authoritative events (hits, kills) for effects. */
  playEvents(ev: GameEvent[], s: GameState) {
    for (const e of ev) {
      const cue = cueFor(e, this.myId);
      if (cue) playCue(cue);
      const trimOf = (id: number) => TRIMS[(s.players.find((p) => p.id === id)?.trim ?? 0) % TRIMS.length];
      // Screen shake and flashes only for hits you are part of: with 8 players, everyone else's hits would shake constantly.
      const mine = (...ids: number[]) => ids.includes(this.myId);
      switch (e.k) {
        case 'hit': {
          this.fxLocal = mine(e.a, e.v);
          // Small white impact core, then shards in the attacker's trim: you can see who hit, and the spark never hides the fighters.
          this.addFx('spark', e.x, e.y, trimOf(e.a), Math.min(SPARK_MAX, 12 + e.kb * 0.5), 12);
          this.addFx('core', e.x, e.y, WHITE, Math.min(18, 8 + e.kb * 0.2), 5);
          if (e.riposte) this.addFx('glitch', e.x, e.y, trimOf(e.a), 46, 12); // the riposte lands: hard-light glitch burst
          {
            // Any Duelist blade cut lands: a clean white slash line across them along the cut's real direction
            // (the uppercut keeps its fixed rising diagonal; the pommel strike has no blade, so no slash).
            const atk = s.players.find((p) => p.id === e.a);
            const vic = s.players.find((p) => p.id === e.v);
            const base = atk?.move;
            if (atk && vic && atk.arch === 'duelist' && base && base !== 'hl') {
              const dir = base === 'dashThrust' ? Math.atan2(-Math.sin(SLASH_ANGLE), atk.facing * Math.cos(SLASH_ANGLE)) : this.duelists.cutDir(atk.id);
              if (dir !== null) {
                const f = this.addFx('slash', vic.x, (e.y + vic.y - PLAYER_H * 0.55) / 2, trimOf(e.a), 30, 18);
                if (f) f.dir = dir;
              }
            }
          }
          const atk = s.players.find((p) => p.id === e.a);
          const vic = s.players.find((p) => p.id === e.v);
          // a landed ender's confirm replaces the plain kick with its own directional one
          if (e.ender && atk && vic) this.playPlan(enderPlan(e.ender, e.x, e.y, atk, vic, trimOf(e.a)));
          else if (e.kb > 14 && this.fxLocal) this.kickAlong(s, e.a, e.v, Math.min(KICK_HIT_MAX, e.kb * KICK_PER_KB));
          break;
        }
        case 'block': {
          this.fxLocal = mine(e.a, e.v);
          this.addFx('ring', e.x, e.y, trimOf(e.v), 30, 12);
          const atk = s.players.find((p) => p.id === e.a);
          if (e.crush && atk) this.playPlan(crushBlockPlan(e.x, e.y, atk, trimOf(e.v)));
          break;
        }
        case 'parry':
          this.duelists.deflect(e.v, e.y);
          this.fxLocal = mine(e.a, e.v);
          if (e.perfect) {
            // perfect: white ring and a glitch burst in the parrier's trim (a white burst read as a live hitbox and
            // covered everyone nearby). The screen flash is only for the two fighters involved. Late: a thin trim ring.
            this.addFx('ring', e.x, e.y, WHITE, 44, 16);
            this.addFx('glitch', e.x, e.y, trimOf(e.v), 54, 10);
            if (this.fxLocal) this.flash(60, 255, 255, 255, false);
          } else this.addFx('ring', e.x, e.y, trimOf(e.v), 36, 12);
          break;
        case 'clash':
          this.fxLocal = mine(e.a, e.v);
          // blades meet: white spark plus both fighters' trims ringing off the contact
          this.addFx('spark', e.x, e.y, WHITE, SPARK_MAX, 12);
          this.addFx('ring', e.x, e.y, trimOf(e.a), 34, 14);
          this.addFx('ring', e.x, e.y, trimOf(e.v), 22, 14);
          break;
        case 'mash': {
          // mashed parry whiffed: the trim glitches over the head while they're open
          const p = s.players.find((q) => q.id === e.v);
          this.fxLocal = mine(e.v);
          if (p) this.addFx('glitch', p.x, p.y - PLAYER_H - 14, trimOf(e.v), 22, 16);
          break;
        }
        case 'shell':
          // kill-streak shell shattered: white shards (the danger colour), like a guard break but smaller
          this.fxLocal = mine(e.a, e.v);
          this.addFx('shards', e.x, e.y, WHITE, 44, 22);
          if (this.fxLocal) this.kickAlong(s, e.a, e.v, KICK_SMALL);
          break;
        case 'streak': {
          const p = s.players.find((q) => q.id === e.id);
          this.fxLocal = mine(e.id);
          if (p) this.addFx('ring', p.x, p.y - PLAYER_H / 2, e.tier === 2 ? WHITE : trimOf(e.id), 56, 18);
          break;
        }
        case 'armor':
          this.fxLocal = mine(e.a, e.v);
          this.addFx('ring', e.x, e.y, trimOf(e.v), 40, 10);
          break;
        case 'shieldbreak':
          this.fxLocal = mine(e.v);
          this.addFx('shards', e.x, e.y, trimOf(e.v), 60, 30);
          if (this.fxLocal) this.kick(0, 1, KICK_MEDIUM); // the shield gives way: a downward thud
          break;
        case 'guardbreak':
          // the guard meter filled: the guard shatters into white shards, then a glitch burst in the broken
          // fighter's trim. The screen kicks only if you're the breaker or the broken.
          this.fxLocal = mine(e.v, e.a);
          this.addFx('shards', e.x, e.y, WHITE, 56, 22);
          this.addFx('ring', e.x, e.y, trimOf(e.v), 40, 10);
          this.addFx('glitch', e.x, e.y, trimOf(e.v), 50, 12);
          if (this.fxLocal) this.kickAlong(s, e.a, e.v, KICK_MEDIUM);
          break;
        case 'burst': {
          // hit-stun cap reached: a hard-light shockwave in the burster's trim, drawn at the push's true reach so
          // everyone can see who got shoved and why. Trim only: it does no damage, so no white.
          this.fxLocal = mine(e.v);
          const f = this.addFx('wave', e.x, e.y - PLAYER_H / 2, trimOf(e.v), e.r, BURST_WAVE_LIFE);
          if (f) f.size = e.r; // keep the real radius even for other players' bursts
          if (this.fxLocal) this.kick(0, 1, KICK_SMALL);
          break;
        }
        case 'kill':
        case 'selfdestruct': {
          const v = this.cameras.main.worldView; // the burst sits on the screen edge nearest the KO
          const x = Math.max(v.x + 30, Math.min(v.right - 30, e.x));
          const y = Math.max(v.y + 30, Math.min(v.bottom - 30, e.y));
          // A KO is big news for everyone, so it always gets a burst, but only a small shake unless it's you.
          this.fxLocal = e.k === 'kill' ? mine(e.killer, e.victim) : mine(e.victim);
          this.addFx('glitch', x, y, trimOf(e.victim), 90, 36);
          // the view is yanked towards the KO
          this.kick(e.x - v.centerX, e.y - v.centerY, this.fxLocal ? KICK_KO : KICK_SMALL);
          break;
        }
      }
    }
  }

  private backdrop: Phaser.GameObjects.RenderTexture | null = null;
  /**
   * The grid and horizon glow are hundreds of shapes that Phaser would re-tessellate every frame. Bake them once
   * per stage into a half-resolution texture (they're dark and soft, so half res is invisible). Platforms stay
   * live vector so their edges stay crisp: they're gameplay.
   */
  private bakeBackdrop(st: Stage) {
    this.backdrop?.destroy();
    const r = backdropRect(st);
    const tmp = this.make.graphics({}, false);
    drawBackdrop(tmp, st);
    tmp.setScale(BACKDROP_RES);
    const rt = this.add.renderTexture(r.x0, r.y0, Math.ceil((r.x1 - r.x0) * BACKDROP_RES), Math.ceil((r.y1 - r.y0) * BACKDROP_RES));
    rt.setOrigin(0, 0).setScale(1 / BACKDROP_RES).setDepth(-2);
    rt.draw(tmp, -r.x0 * BACKDROP_RES, -r.y0 * BACKDROP_RES);
    tmp.destroy();
    this.backdrop = rt;
  }

  /** Directional camera kick (screen px at its peak). Never random: Ethan's rule. */
  private kick(dx: number, dy: number, px: number) {
    if (!this.lowFx) this.camKick.hit(dx, dy, px);
  }

  /** Kick along the line from attacker a to victim v (the way the hit pushes). */
  private kickAlong(s: GameState, a: number, v: number, px: number) {
    const pa = s.players.find((p) => p.id === a);
    const pv = s.players.find((p) => p.id === v);
    if (pa && pv) this.kick(pv.x - pa.x || pa.facing, pv.y - pa.y, px);
  }

  /** Spawns a combo ender's confirm (enderFx.ts); the kick and flash only for enders you are part of. */
  private playPlan(plan: EnderPlan) {
    if (this.lowFx && !this.fxLocal) return; // low FX: other players' enders show only the plain hit
    for (const f of plan.fx) {
      const fx = this.addFx(f.kind, f.x, f.y, f.color, f.size, f.life);
      if (fx && f.dir !== undefined) fx.dir = f.dir;
      if (fx && f.kind === 'arc') fx.size = f.size; // the arc runs through the foe, so keep its real radius
    }
    if (!this.fxLocal) return;
    this.kick(plan.kick.dx, plan.kick.dy, plan.kick.px);
    if (plan.flash) this.flash(ENDER_FLASH_MS, 255, 255, 255, false);
  }

  private flash(ms: number, r: number, g: number, b: number, force: boolean) {
    if (!this.lowFx) this.cameras.main.flash(ms, r, g, b, force);
  }

  private addFx(kind: Fx['kind'], x: number, y: number, color: number, size: number, life: number) {
    if (this.lowFx && !this.fxLocal && this.myId >= 0 && kind !== 'glitch') return null; // KO bursts still show
    if (this.fx.length >= MAX_FX) this.fx.shift();
    this.seed = (this.seed * 16807) % 2147483647;
    const local = this.fxLocal || this.myId < 0; // spectators see everything at full size
    const f: Fx = { kind, x, y, t: 0, life, color, size: local ? size : size * OTHERS_FX, seed: this.seed, local };
    this.fx.push(f);
    return f;
  }

  private ring = { id: -1, x: 0, y: 0, fx: 0, fy: 0, t: 0 }; // focus ring slide
  update(_time: number, deltaMs: number) {
    const raw = this.getState();
    this.onFrame?.(raw?.players.find((p) => p.id === this.myId));
    this.smoother?.decay(Math.min(0.1, deltaMs / 1000));
    // draw (and frame the camera on) smoothed positions; the sim state itself is untouched
    const smoothed = raw && this.smoother ? this.smoother.view(raw, this.getAlpha()) : raw;
    const interp = this.getInterp();
    interp?.advance(performance.now());
    const s = smoothed && interp ? interp.apply(smoothed, this.myId, Math.min(0.1, deltaMs / 1000)) : smoothed;
    const due = interp?.due();
    if (s && due?.length) this.playEvents(due, s);
    this.duelists.lowFx = this.lowFx;
    this.duelists.myId = this.myId;
    const g = this.world;
    g.clear();
    this.fxg.clear();
    if (!s) {
      this.duelists.endFrame(null);
      return;
    }
    const st = stageOf(s);
    if (this.bgStage !== st.id) {
      this.bg.clear();
      this.bakeBackdrop(st);
      drawPlatforms(this.bg, st);
      this.bgStage = st.id;
      this.camRig.reset(); // new stage: snap, don't sweep across from the old one
    }
    this.updateCamera(s, st, deltaMs / 1000);
    const cam = this.cameras.main;
    // this frame's view (cam.worldView only catches up at render time)
    const view = new Phaser.Geom.Rectangle(cam.midPoint.x - VIEW_W / 2 / cam.zoom, cam.midPoint.y - VIEW_H / 2 / cam.zoom, VIEW_W / cam.zoom, VIEW_H / cam.zoom);
    const canvasScale = Math.min(CANVAS_SCALE_MAX, Math.max(CANVAS_SCALE_MIN, this.scale.displaySize.width / VIEW_W));
    const cssK = 1 / (cam.zoom * canvasScale); // world px per css px: tags and arrows keep their on-screen size at any zoom
    const inv = cssK * getUiScale(); // tag scale (the font is TAG_FONT_PX css px at 100% interface size)
    const tagH = TAG_ROW_PX * inv;
    this.arrows ??= new OffscreenArrows(this);
    const arrowView = this.arrowView(view, 1 / (cam.zoom * (this.scale.displaySize.width / VIEW_W)), s.frame);
    const arrowFrame = { view: arrowView, k: inv };
    this.arrows.begin();

    drawBlastZones(g, s, view);

    const seen = new Set<number>();
    const tags: { l: Phaser.GameObjects.Text; x: number; y: number; p: Player }[] = [];
    for (const p of s.players) {
      seen.add(p.id);
      const label = this.label(p);
      if (p.mode === 'dead' || p.mode === 'out') {
        label.setVisible(false);
        this.trails.delete(p.id);
        continue;
      }
      const trim = TRIMS[p.trim % TRIMS.length];
      // culling: a fighter fully outside the view (with room for a long swing) only gets its edge arrow
      const onScreen = p.x > view.x - CULL_PAD && p.x < view.right + CULL_PAD && p.y > view.y - CULL_PAD && p.y - PLAYER_H < view.bottom + CULL_PAD;
      const arrowed = this.arrows.draw(this.fxg, p, trim, view, arrowFrame);
      if (!onScreen) {
        if (p.arch === 'duelist' && this.duelists.draw(p, s, trim, deltaMs / 1000)) this.duelists.cull(p.id);
        else this.trail(p);
        label.setVisible(false);
        continue;
      }
      if (p.arch === 'duelist' && this.duelists.draw(p, s, trim, deltaMs / 1000)) drawOverlays(this.fxg, p, trim, false);
      else drawFighter(g, p, trim, s.frame, this.trail(p));
      label.setDepth(20).setVisible(!arrowed).setScale(inv);
      if (arrowed) continue; // the arrow already names them (colour and %), so no tag on top
      label.setText((s.leader === p.id ? '♛ ' : '') + p.name);
      if (s.leader === p.id) drawLeaderGround(g, p, trim, s.frame);
      tags.push({ l: label, x: Math.max(view.x + 40 * inv, Math.min(view.right - 40 * inv, p.x)), y: Math.max(arrowView.y + tagH + 2, p.y - PLAYER_H - 24), p });
    }
    // Parry tell (Ethan, 8 Dec): a brief white glint on a foe's blade 8 to 2 frames before its hitbox comes out,
    // the moment to tap L for a perfect parry. Not on your own swings. A feint throws the same glint (the bait).
    // Timing comes from the predicted state, not the interpolated one: others are drawn a few frames in the past,
    // and the glint must still mark the moment to press. It is drawn on the blade where it is on screen.
    for (const p of (raw ?? s).players) {
      if (p.id === this.myId) continue;
      const u = glintPhase(p);
      if (u === null) continue;
      const d = s.players.find((q) => q.id === p.id) ?? p;
      const tip = (p.arch === 'duelist' && this.duelists.tip(p.id)) || [d.x + d.facing * 30, d.y - PLAYER_H * 0.6];
      drawGlint(this.fxg, tip[0], tip[1], TRIMS[p.trim % TRIMS.length], u);
    }
    // Your focus (combo assist): a thin ring in your trim under whoever you last hit. Only you see yours.
    const me = s.players.find((p) => p.id === this.myId);
    const foe = me && me.mode !== 'dead' && me.mode !== 'out' ? liveFocus(s, me) : null;
    if (me && foe) {
      // a new focus: the ring slides over from the old one (ease-out) instead of popping
      const ring = this.ring;
      if (ring.id !== foe.id) { Object.assign(ring, ring.id >= 0 ? { fx: ring.x, fy: ring.y } : { fx: foe.x, fy: foe.y }, { id: foe.id, t: 0 }); }
      ring.t += deltaMs / 1000;
      const e = 1 - (1 - Math.min(1, ring.t / RING_SLIDE)) ** 3;
      ring.x = ring.fx + (foe.x - ring.fx) * e;
      ring.y = ring.fy + (foe.y - ring.fy) * e;
      drawFocusRing(g, ring.x, ring.y, TRIMS[me.trim % TRIMS.length], Math.abs(foe.x - me.x) <= FOCUS_RANGE, Math.min(1, (FOCUS_FRAMES - me.focusAge) / 30));
    } else this.ring.id = -1;
    this.extraDraw?.(this.fxg, s);
    // Name tags never overlap: in a pile-up, later tags step up above earlier ones (your own tag stays lowest,
    // nearest your fighter). A thin tick links a raised tag back to its fighter.
    tags.sort((a, b) => (a.p.id === this.myId ? -1 : b.p.id === this.myId ? 1 : a.y - b.y || a.x - b.x));
    const placed: { x1: number; x2: number; y: number }[] = [];
    for (const t of tags) {
      const w = (t.l.width + 6) * inv;
      const top = arrowView.y + tagH + 2; // below the timer strip
      let y = Math.max(top, t.y);
      for (let tries = 0; tries < 8; tries++) {
        const hit = placed.find((q) => t.x - w / 2 < q.x2 && t.x + w / 2 > q.x1 && Math.abs(q.y - y) < tagH);
        if (!hit) break;
        y = hit.y - tagH >= top ? hit.y - tagH : hit.y + tagH; // out of room above: stack downwards instead of piling on
      }
      placed.push({ x1: t.x - w / 2, x2: t.x + w / 2, y });
      t.l.setPosition(t.x, y);
      const trim = TRIMS[t.p.trim % TRIMS.length];
      if (t.y - y > 4) this.fxg.lineStyle(1, trim, 0.5).lineBetween(t.x, y + 1, t.x, t.y + 4);
      if (s.leader === t.p.id) drawLeaderChevrons(this.fxg, t.x, y - tagH + 2, trim, s.frame);
      drawStreakBars(this.fxg, t.p, trim, t.x - w / 2 - 4 * inv, y - tagH / 2, inv);
      drawParryChain(this.fxg, t.p, trim, t.x + w / 2 + 4 * inv, y - tagH / 2, inv);
      // guard meter pips / broken-guard shield sit just above this fighter's tag (and its leader chevrons)
      drawGuardMeter(this.fxg, t.p, trim, t.x, Math.max(view.y + 14, y - tagH - (s.leader === t.p.id ? 26 : 10)));
    }
    this.arrows.end();
    for (const [id, l] of this.labels) if (!seen.has(id)) {
      l.destroy();
      this.labels.delete(id);
    }

    this.duelists.endFrame(s);

    const ticks = Math.min(6, (deltaMs / 1000) * 60);
    this.fx = this.fx.filter((f) => (f.t += ticks) < f.life);
    for (const f of this.fx) if (f.x > view.x - CULL_PAD && f.x < view.right + CULL_PAD && f.y > view.y - CULL_PAD && f.y < view.bottom + CULL_PAD) drawFx(this.fxg, f);
  }

  /** Your camera: anchored on you, leaning towards the action, zoom in calm steps (rules in camera.ts). */
  private updateCamera(s: GameState, st: Stage, dt: number) {
    const live = s.players.filter((p) => p.mode !== 'dead' && p.mode !== 'out');
    const me = live.find((p) => p.id === this.myId);
    const foe = me ? liveFocus(s, me) : null;
    const pts = live.map((p) => ({ x: p.x, y: p.y, me: p === me, focus: p === foe, grounded: p.grounded }));
    const screenScale = this.scale.displaySize.width / VIEW_W;
    const step = Math.min(0.1, dt);
    const crowd = s.players.filter((p) => p.mode !== 'out').length >= CROWD_PLAYERS;
    const c = this.camRig.update(cameraWant(pts, st, screenScale, crowd), step, st, screenScale, pts.find((p) => p.me), me?.mode === 'hitstun', crowd);
    this.camKick.update(step);
    const cam = this.cameras.main;
    cam.setZoom(c.zoom);
    cam.centerOn(c.x + this.camKick.x / c.zoom, c.y + this.camKick.y / c.zoom);
  }

  /** The view the edge arrows may sit in: the real view minus the HUD card row at the bottom and the timer strip on top. */
  private arrowView(view: Phaser.Geom.Rectangle, worldPerCss: number, frame: number) {
    if (frame - this.hudMeasured >= HUD_MEASURE_EVERY || frame < this.hudMeasured) {
      this.hudMeasured = frame;
      const hud = document.getElementById('hud')?.getBoundingClientRect();
      const cv = this.game.canvas.getBoundingClientRect();
      this.hudHeightPx = hud && hud.height > 0 ? Math.max(0, cv.bottom - hud.top) : 0;
    }
    const top = ARROW_TOP_PX * getUiScale() * worldPerCss;
    const bottom = (this.hudHeightPx + HUD_GAP_PX) * worldPerCss;
    return new Phaser.Geom.Rectangle(view.x, view.y + top, view.width, Math.max(0, view.height - top - bottom));
  }

  private label(p: Player) {
    let l = this.labels.get(p.id);
    if (!l) {
      l = this.add.text(0, 0, p.name, { fontFamily: 'Rajdhani, system-ui, sans-serif', fontSize: `${TAG_FONT_PX}px`, color: TRIM_CSS[p.trim % 8], fontStyle: '700' });
      l.setOrigin(0.5, 1);
      l.setStroke('#05060a', 5);
      this.labels.set(p.id, l);
    }
    if (p.id === this.myId) l.setColor('#ffffff');
    return l;
  }

  /** Recent positions of the lead hand during an attack, for a hard-light smear. */
  private trail(p: Player) {
    let t = this.trails.get(p.id);
    if (!t) this.trails.set(p.id, (t = []));
    const mv = p.mode === 'attack' && p.move ? moveByName(p.move) : null;
    if (!mv || mv.dmg === 0) {
      t.length = 0;
      return t;
    }
    const pose = rig(p, 0);
    t.push({ x: pose.handF.x, y: pose.handF.y });
    if (t.length > 6) t.shift();
    return t;
  }
}

// ---------------------------------------------------------------- stage

const BACKDROP_RES = 0.5;

/** Everything the camera can show (the blast zones) plus a margin for screen shake. */
function backdropRect(st: Stage) {
  const b = st.blast;
  return { x0: Math.floor((b.l - 200) / 50) * 50, y0: Math.floor((b.t - 200) / 50) * 50, x1: b.r + 200, y1: b.b + 200 };
}

function drawBackdrop(g: Phaser.GameObjects.Graphics, st: Stage) {
  const { x0, y0, x1, y1 } = backdropRect(st);
  g.fillStyle(0x07080d, 1).fillRect(x0, y0, x1 - x0, y1 - y0);
  g.lineStyle(1 / BACKDROP_RES, 0x111a2e, 1); // baked at half res: keep the grid 1 screen px wide
  for (let x = x0; x <= x1; x += 50) g.lineBetween(x, y0, x, y1);
  for (let y = y0; y <= y1; y += 50) g.lineBetween(x0, y, x1, y);
  // Horizon glow behind the stage, sized to the main deck.
  const deck = st.platforms[0];
  const dw = deck.x2 - deck.x1;
  for (let i = 0; i < 12; i++) {
    g.fillStyle(0x0b2a4a, 0.05).fillEllipse(st.centerX, deck.y, dw * 1.56 - i * dw * 0.094, 500 - i * 30);
  }
}

function drawPlatforms(g: Phaser.GameObjects.Graphics, st: Stage) {
  for (const pl of st.platforms) {
    if (pl.soft) {
      g.fillStyle(0x0c1220, 1).fillRect(pl.x1, pl.y, pl.x2 - pl.x1, 10);
      g.lineStyle(3, STAGE_EDGE, 0.9).lineBetween(pl.x1, pl.y, pl.x2, pl.y);
      g.lineStyle(8, STAGE_EDGE, 0.1).lineBetween(pl.x1, pl.y + 2, pl.x2, pl.y + 2);
    } else {
      g.fillStyle(0x0d1322, 1).fillRect(pl.x1, pl.y, pl.x2 - pl.x1, pl.h);
      g.fillStyle(0x0a0f1b, 1).fillTriangle(pl.x1, pl.y + pl.h, pl.x2, pl.y + pl.h, (pl.x1 + pl.x2) / 2, pl.y + pl.h + 120);
      g.lineStyle(4, STAGE_EDGE, 1).lineBetween(pl.x1, pl.y, pl.x2, pl.y);
      g.lineStyle(14, STAGE_EDGE, 0.1).lineBetween(pl.x1, pl.y + 3, pl.x2, pl.y + 3);
      g.lineStyle(1, 0x1f3a5c, 1);
      for (let x = pl.x1 + 40; x < pl.x2; x += 80) g.lineBetween(x, pl.y + 8, x, pl.y + pl.h - 6);
    }
  }
}

/** Sudden death: the closing blast zones, drawn wherever they cross the view. */
function drawBlastZones(g: Phaser.GameObjects.Graphics, s: GameState, v: Phaser.Geom.Rectangle) {
  if (!s.suddenDeath) return;
  const b = s.blast;
  const a = 0.5 + 0.3 * Math.sin(s.frame * 0.2);
  const L = v.x - 100, R = v.right + 100, T = v.y - 100, D = v.bottom + 100;
  g.lineStyle(3, 0xff3355, a);
  g.strokeRect(b.l, b.t, b.r - b.l, b.b - b.t);
  g.fillStyle(0xff3355, 0.07);
  if (b.l > L) g.fillRect(L, T, b.l - L, D - T);
  if (b.r < R) g.fillRect(b.r, T, R - b.r, D - T);
  if (b.t > T) g.fillRect(Math.max(L, b.l), T, Math.min(R, b.r) - Math.max(L, b.l), b.t - T);
  if (b.b < D) g.fillRect(Math.max(L, b.l), b.b, Math.min(R, b.r) - Math.max(L, b.l), D - b.b);
}

// ---------------------------------------------------------------- fighters

interface Pt { x: number; y: number }
interface Pose {
  hip: Pt; chest: Pt; head: Pt; shoulder: Pt;
  handF: Pt; handB: Pt; elbowF: Pt; elbowB: Pt;
  footF: Pt; footB: Pt; kneeF: Pt; kneeB: Pt;
  width: number;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const lp = (a: Pt, b: Pt, t: number): Pt => ({ x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) });

/** Procedural skeleton for a player this frame. */
function rig(p: Player, frame: number): Pose {
  const f = p.facing;
  const x = p.x;
  const y = p.y;
  const width = p.arch === 'brawler' ? 15 : p.arch === 'skirmisher' ? 10 : 12;
  let crouch = 0;
  if (p.mode === 'jumpsquat' || p.mode === 'landing') crouch = 8;
  if (p.mode === 'idle' && p.btn & 8) crouch = 10;
  const hip = { x, y: y - 30 + crouch };
  const chest = { x: x + f * 2, y: y - 52 + crouch };
  const head = { x: x + f * 3, y: y - 63 + crouch };
  const shoulder = { x: chest.x, y: chest.y + 2 };

  // Legs.
  let footF = { x: x + f * 9, y };
  let footB = { x: x - f * 9, y };
  if (p.grounded && Math.abs(p.vx) > 1 && p.mode === 'idle') {
    const ph = frame * 0.32 * Math.min(1, Math.abs(p.vx) / 7);
    footF = { x: x + Math.sin(ph) * 14, y: y - Math.max(0, Math.cos(ph)) * 6 };
    footB = { x: x - Math.sin(ph) * 14, y: y - Math.max(0, -Math.cos(ph)) * 6 };
  } else if (!p.grounded) {
    footF = { x: x + f * 10, y: y - 10 };
    footB = { x: x - f * 6, y: y - 4 };
  }
  const knee = (foot: Pt, out: number): Pt => ({ x: (hip.x + foot.x) / 2 + f * out, y: (hip.y + foot.y) / 2 - 2 });

  // Arms: guard position by default.
  let handF = { x: x + f * 16, y: chest.y + 12 };
  let handB = { x: x + f * 6, y: chest.y + 16 };

  if (p.mode === 'attack' && p.move) {
    const mv = moveByName(p.move);
    if (mv.dmg > 0) {
      const box = hitboxRect(p, mv);
      const target = { x: (box.x1 + box.x2) / 2, y: (box.y1 + box.y2) / 2 };
      const dx = target.x - shoulder.x;
      const dy = target.y - shoulder.y;
      const len = Math.hypot(dx, dy) || 1;
      const reach = Math.min(len, 44);
      const strike = { x: shoulder.x + (dx / len) * reach, y: shoulder.y + (dy / len) * reach };
      const wind = { x: shoulder.x - f * 14, y: shoulder.y + 6 };
      const fr = p.moveFrame;
      if (fr <= p.mvStartup) handF = lp(handF, wind, fr / Math.max(1, p.mvStartup));
      else if (fr <= p.mvStartup + p.mvActive) handF = strike;
      else handF = lp(strike, handF, (fr - p.mvStartup - p.mvActive) / Math.max(1, p.mvTotal - p.mvStartup - p.mvActive));
      if (mv.name.includes('down') && !mv.aerial) {
        footF = { x: x + f * 26, y };
      }
      if (mv.aerial && mv.name.includes('downAir')) footF = { x: x + f * 2, y: y + 6 };
    }
  } else if (p.mode === 'hitstun') {
    handF = { x: x - f * 6, y: chest.y - 12 };
    handB = { x: x - f * 16, y: chest.y - 6 };
  } else if (p.mode === 'dash') {
    handF = { x: x + p.dashX * 20, y: chest.y + 6 + p.dashY * 10 };
    handB = { x: x - p.dashX * 18, y: chest.y + 4 };
  }
  const elbow = (hand: Pt, down: number): Pt => ({ x: (shoulder.x + hand.x) / 2 - f * 3, y: (shoulder.y + hand.y) / 2 + down });

  return {
    hip, chest, head, shoulder, handF, handB,
    elbowF: elbow(handF, 5), elbowB: elbow(handB, 6),
    footF, footB, kneeF: knee(footF, 4), kneeB: knee(footB, 3), width,
  };
}

function limb(g: Phaser.GameObjects.Graphics, a: Pt, b: Pt, c: Pt, trim: number, alpha: number) {
  g.lineStyle(7, CHASSIS, alpha).beginPath().moveTo(a.x, a.y).lineTo(b.x, b.y).lineTo(c.x, c.y).strokePath();
  g.lineStyle(2, trim, alpha * 0.9).beginPath().moveTo(a.x, a.y).lineTo(b.x, b.y).lineTo(c.x, c.y).strokePath();
  g.fillStyle(trim, alpha).fillCircle(b.x, b.y, 2.5);
}

function drawFighter(g: Phaser.GameObjects.Graphics, p: Player, trim: number, frame: number, trail: Pt[]) {
  const pose = rig(p, frame);
  const f = p.facing;
  let alpha = 1;
  if (p.invuln > 0) alpha = frame % 6 < 3 ? 0.35 : 0.75;
  const stunned = p.mode === 'hitstun' || p.mode === 'stunned' || p.mode === 'shieldbreak';
  // broken guard: the neon goes dark for the whole break, relighting briefly every 8 frames
  const seam = p.guardBroken > 0 && frame % 8 < 6 ? mixColor(trim, 0x000000, 0.72) : stunned && frame % 4 < 2 ? WHITE : trim;

  // Back limbs first.
  limb(g, pose.hip, pose.kneeB, pose.footB, seam, alpha * 0.8);
  limb(g, pose.shoulder, pose.elbowB, pose.handB, seam, alpha * 0.8);
  if (p.arch === 'warden') {
    // Shoulder shield plate on the back arm.
    g.fillStyle(CHASSIS_EDGE, alpha).fillRect(pose.handB.x - 6, pose.handB.y - 14, 12, 24);
    g.lineStyle(2, seam, alpha).strokeRect(pose.handB.x - 6, pose.handB.y - 14, 12, 24);
  }

  // Torso: armoured chassis with an energy seam.
  const w = pose.width;
  const { chest, hip } = pose;
  const torso = [
    { x: chest.x - w, y: chest.y - 4 }, { x: chest.x + w, y: chest.y - 4 },
    { x: hip.x + w * 0.7, y: hip.y }, { x: hip.x - w * 0.7, y: hip.y },
  ];
  g.fillStyle(CHASSIS, alpha).fillPoints(torso, true);
  g.lineStyle(2, CHASSIS_EDGE, alpha).strokePoints(torso, true);
  g.lineStyle(2, seam, alpha).lineBetween(chest.x + f * 3, chest.y, hip.x + f * 2, hip.y - 2);
  if (p.arch === 'brawler') {
    g.fillStyle(CHASSIS_EDGE, alpha).fillCircle(chest.x - w, chest.y, 7).fillCircle(chest.x + w, chest.y, 7);
    g.lineStyle(2, seam, alpha).strokeCircle(chest.x + f * w, chest.y, 7);
  }

  // Head with visor.
  const h = pose.head;
  const headPts = [{ x: h.x - 8, y: h.y }, { x: h.x, y: h.y - 9 }, { x: h.x + 8, y: h.y }, { x: h.x, y: h.y + 8 }];
  g.fillStyle(CHASSIS, alpha).fillPoints(headPts, true);
  g.lineStyle(1.5, CHASSIS_EDGE, alpha).strokePoints(headPts, true);
  g.lineStyle(3, seam, alpha).lineBetween(h.x + f * 1, h.y - 1, h.x + f * 7, h.y - 1);
  if (p.arch === 'duelist') g.fillStyle(seam, alpha).fillTriangle(h.x - f * 2, h.y - 8, h.x - f * 12, h.y - 16, h.x - f * 4, h.y - 3);
  if (p.arch === 'skirmisher') {
    const sway = Math.sin(frame * 0.2) * 3 - p.vx;
    g.lineStyle(3, seam, alpha * 0.8).beginPath().moveTo(chest.x, chest.y - 2).lineTo(chest.x - f * 14 + sway, chest.y + 4).lineTo(chest.x - f * 22 + sway * 1.5, chest.y + 10).strokePath();
  }

  // Front limbs.
  limb(g, pose.hip, pose.kneeF, pose.footF, seam, alpha);
  limb(g, pose.shoulder, pose.elbowF, pose.handF, seam, alpha);

  // Hard-light smear behind the striking hand.
  if (trail.length > 1) {
    for (let i = 1; i < trail.length; i++) {
      g.lineStyle(10 * (i / trail.length), WHITE, 0.35 * (i / trail.length)).lineBetween(trail[i - 1].x, trail[i - 1].y, trail[i].x, trail[i].y);
    }
  }

  drawOverlays(g, p, trim, true);
}

/** Hitbox, parry flash and shield bubble. Shared by the placeholder and the rigged fighters. */
function drawOverlays(g: Phaser.GameObjects.Graphics, p: Player, trim: number, solidHitbox: boolean) {
  // Active hitbox in white. The rig's white blade and smear already show the swing, so it only gets a faint outline of the real box.
  const live = activeHit(p);
  if (live) {
    const r = hitboxRect(p, live);
    g.fillStyle(WHITE, solidHitbox ? 0.28 : 0.06).fillRect(r.x1, r.y1, r.x2 - r.x1, r.y2 - r.y1);
    g.lineStyle(solidHitbox ? 2 : 1, WHITE, solidHitbox ? 0.9 : 0.35).strokeRect(r.x1, r.y1, r.x2 - r.x1, r.y2 - r.y1);
  }

  // Kill streak (steady, never pulsing: pulse is the leader's): tier 1 a faint trim halo, tier 2 a stronger one.
  const tier = streakTier(p);
  if (tier > 0 && p.mode !== 'dead' && p.mode !== 'out') {
    g.lineStyle(tier === 2 ? 7 : 5, trim, tier === 2 ? 0.3 : 0.18).strokeRoundedRect(p.x - 24, p.y - PLAYER_H - 8, 48, PLAYER_H + 10, 18);
  }
  // Hard-light shell: a white hexagon that shatters on the next clean hit.
  if (p.shell && p.mode !== 'dead' && p.mode !== 'out') {
    const cy = p.y - PLAYER_H / 2;
    const pts = Array.from({ length: 6 }, (_, i) => ({ x: p.x + Math.cos(Math.PI / 6 + (i * Math.PI) / 3) * 46, y: cy + Math.sin(Math.PI / 6 + (i * Math.PI) / 3) * 46 }));
    g.fillStyle(WHITE, 0.05).fillPoints(pts, true);
    g.lineStyle(2, WHITE, 0.75).strokePoints(pts, true);
  }

  // Feint tell (everyone sees it, the feinter too): the trim seams either side stutter hard on and off through the
  // recovery. A stutter, never a pulse (pulse is the leader's), so a sharp player can tell a feint from a real glint.
  if (p.feintTimer > 0 && Math.floor(p.feintTimer / FEINT_STUTTER) % 2 === 0) {
    const top = p.y - PLAYER_H;
    g.lineStyle(3, trim, 0.95);
    for (const sx of [-1, 1]) g.lineBetween(p.x + sx * FEINT_SEAM_X, top, p.x + sx * FEINT_SEAM_X, p.y - 4);
  }

  if (p.flash > 0) g.lineStyle(3, WHITE, p.flash / 10).strokeCircle(p.x, p.y - PLAYER_H / 2, 44);

  // Tapped parry: a white ring all round (parry works from every side), while the window is live.
  if (p.mode === 'parry') g.lineStyle(3, WHITE, 0.9).strokeCircle(p.x, p.y - PLAYER_H / 2, 34);

  // Shield: a full hard-light ring (block works from every side) that shrinks as it drains. Only once L is
  // clearly held (a tap never flashes it).
  if ((p.mode === 'shield' && p.timer >= 4) || p.mode === 'shieldstun') drawShieldRing(g, p, trim);
}

const SHIELD_R_MIN = 22; // px, ring radius on an empty shield
const SHIELD_R_GROW = 26; // px added at full shield
const SHIELD_PLATES = 6; // hard-light plates around the ring
const SHIELD_GAP = 0.12; // rad, seam between plates

/**
 * Full guard ring: six trim plates with dark seams and a faint fill. The half facing forward is drawn
 * heavier, because a block from behind costs more meter. Static geometry, no motion besides the drain.
 */
function drawShieldRing(g: Phaser.GameObjects.Graphics, p: Player, trim: number) {
  const r = SHIELD_R_MIN + SHIELD_R_GROW * (p.shieldHp / 100);
  const cy = p.y - PLAYER_H / 2;
  g.fillStyle(trim, 0.12).fillCircle(p.x, cy, r);
  const step = (Math.PI * 2) / SHIELD_PLATES;
  for (let i = 0; i < SHIELD_PLATES; i++) {
    const a0 = i * step - Math.PI / 2 + SHIELD_GAP / 2; // plates start at the top, so seams sit top and bottom
    const mid = a0 + (step - SHIELD_GAP) / 2;
    const front = Math.cos(mid) * p.facing > 0;
    g.lineStyle(front ? 3 : 1.6, trim, front ? 0.95 : 0.6).beginPath().arc(p.x, cy, r, a0, a0 + step - SHIELD_GAP, false).strokePath();
  }
  g.lineStyle(1, trim, 0.3).strokeCircle(p.x, cy, r - 5);
}

// ---------------------------------------------------------------- guard meter

const DARK = 0x0a0e14;

function mixColor(a: number, b: number, t: number): number {
  const ch = (sh: number) => Math.round(((a >> sh) & 255) * (1 - t) + ((b >> sh) & 255) * t) << sh;
  return ch(16) | ch(8) | ch(0);
}

/**
 * Guard meter, drawn on the fighter (never the HUD): three small diamonds over the tag, shown only once one is
 * filled (filled = white, the danger colour; empty = trim outline). While the guard is broken, a cracked shield
 * in the fighter's trim takes their place, fading out over the last 8 frames.
 */
function drawGuardMeter(g: Phaser.GameObjects.Graphics, p: Player, trim: number, x: number, y: number) {
  if (p.guardBroken > 0) {
    const a = Math.min(1, p.guardBroken / 8);
    y -= 6; // the shield is taller than the pips: keep it clear of the tag
    const pts = [{ x: x - 9, y: y - 10 }, { x: x + 9, y: y - 10 }, { x: x + 9, y }, { x: x + 6, y: y + 7 }, { x, y: y + 12 }, { x: x - 6, y: y + 7 }, { x: x - 9, y }];
    g.fillStyle(DARK, 0.85 * a).fillPoints(pts, true);
    g.lineStyle(2.4, trim, a).strokePoints(pts, true);
    g.lineStyle(3.5, DARK, a).strokePoints([{ x: x + 2, y: y - 13 }, { x: x - 3, y: y - 3 }, { x: x + 3, y: y + 2 }, { x: x - 1, y: y + 15 }], false);
    return;
  }
  if (p.guardPips <= 0) return;
  for (let i = 0; i < GUARD_PIPS; i++) {
    const cx = x + (i - (GUARD_PIPS - 1) / 2) * 13;
    const pts = [{ x: cx, y: y - 5 }, { x: cx + 4.5, y }, { x: cx, y: y + 5 }, { x: cx - 4.5, y }];
    const part = Math.max(0, Math.min(1, p.guardPips - i)); // blocking fills part of a pip
    g.fillStyle(part >= 1 ? WHITE : DARK, part >= 1 ? 1 : 0.85).fillPoints(pts, true);
    if (part > 0 && part < 1) {
      // part-filled: white rising from the bottom tip
      const ly = y + 5 - 10 * part;
      const w = 4.5 * (1 - Math.abs(ly - y) / 5);
      const fill = ly >= y
        ? [{ x: cx, y: y + 5 }, { x: cx - w, y: ly }, { x: cx + w, y: ly }]
        : [{ x: cx, y: y + 5 }, { x: cx - 4.5, y }, { x: cx - w, y: ly }, { x: cx + w, y: ly }, { x: cx + 4.5, y }];
      g.fillStyle(WHITE, 1).fillPoints(fill, true);
    }
    g.lineStyle(1.6, trim, 1).strokePoints(pts, true);
  }
}

/** Leader mark, part 1 (cosmetics rule 5): a flat ground ring in the leader's own trim, 1 Hz pulse.
 *  Replaces the old gold disc, which covered the fighter and looked like the yellow trim. */
function drawLeaderGround(g: Phaser.GameObjects.Graphics, p: Player, trim: number, frame: number) {
  const pulse = 0.5 + 0.5 * Math.sin((frame / 60) * Math.PI * 2);
  g.lineStyle(2, trim, 0.45 + 0.35 * pulse).strokeEllipse(p.x, p.y + 1, 58, 12);
}

const RING_SLIDE = 0.12; // s for the focus ring to slide to a new target

/** Focus ring: thin and steady in the local player's trim (the leader ring pulses, wider, in the leader's own trim).
 *  Solid while your next swing would turn to them, dashed when they're out of range. */
function drawFocusRing(g: Phaser.GameObjects.Graphics, x: number, y: number, trim: number, inRange: boolean, alpha: number) {
  const p = { x, y };
  g.lineStyle(2, trim, 0.9 * alpha);
  if (inRange) {
    g.strokeEllipse(p.x, p.y + 1, 46, 10);
    return;
  }
  const n = 16;
  for (let i = 0; i < n; i += 2) {
    const a0 = (i / n) * Math.PI * 2, a1 = ((i + 1) / n) * Math.PI * 2;
    g.lineBetween(p.x + Math.cos(a0) * 23, p.y + 1 + Math.sin(a0) * 5, p.x + Math.cos(a1) * 23, p.y + 1 + Math.sin(a1) * 5);
  }
}

/** Kill-streak tier: one or two upright trim bars just left of the name tag (bars, so they never read as the leader's chevrons). */
function drawStreakBars(g: Phaser.GameObjects.Graphics, p: Player, trim: number, x: number, y: number, inv: number) {
  const tier = streakTier(p);
  for (let i = 0; i < tier; i++) {
    const bx = x - i * 8 * inv;
    g.fillStyle(i === 1 ? WHITE : trim, 1).fillRect(bx - 2 * inv, y - 8 * inv, 4 * inv, 16 * inv);
  }
}

/** Parry chain: one slanted trim slash per stack just right of the name tag (the streak bars sit left), each a
 *  little brighter than the last. Steady, never pulsing, so it can't be mistaken for the leader mark. */
function drawParryChain(g: Phaser.GameObjects.Graphics, p: Player, trim: number, x: number, y: number, inv: number) {
  for (let i = 0; i < p.parryChain; i++) {
    const bx = x + i * 8 * inv;
    g.lineStyle(3.5 * inv, trim, 0.55 + 0.2 * i).lineBetween(bx - 2.5 * inv, y + 8 * inv, bx + 2.5 * inv, y - 8 * inv);
  }
}

/** Leader mark, part 2: three chevrons above the name tag, in the leader's trim. */
function drawLeaderChevrons(g: Phaser.GameObjects.Graphics, x: number, y: number, trim: number, frame: number) {
  const pulse = 0.5 + 0.5 * Math.sin((frame / 60) * Math.PI * 2);
  g.lineStyle(2.5, trim, 0.6 + 0.4 * pulse);
  for (let i = 0; i < 3; i++) {
    const cy = y - i * 6;
    g.beginPath().moveTo(x - 7, cy).lineTo(x, cy - 5).lineTo(x + 7, cy).strokePath();
  }
}

function drawFx(g: Phaser.GameObjects.Graphics, f: Fx) {
  if (drawEnderFx(g, f)) return;
  const k = f.t / f.life;
  let r = f.seed;
  const rnd = () => ((r = (r * 16807) % 2147483647) / 2147483647);
  switch (f.kind) {
    case 'spark': {
      for (let i = 0; i < 8; i++) {
        const a = rnd() * Math.PI * 2;
        const d0 = f.size * 0.3 + f.size * k;
        const d1 = d0 + f.size * 0.6 * (1 - k);
        g.lineStyle(4 * (1 - k) + 1.5, f.color, 1 - k).lineBetween(f.x + Math.cos(a) * d0, f.y + Math.sin(a) * d0, f.x + Math.cos(a) * d1, f.y + Math.sin(a) * d1);
      }
      break;
    }
    case 'core':
      g.fillStyle(f.color, 1 - k).fillCircle(f.x, f.y, f.size * (1 - k * 0.5));
      break;
    case 'slash': {
      // thin hard-light blade-line: cuts across in 2 frames, holds, then fades. Trim glow under a white core.
      const grow = Math.min(1, f.t / 2);
      const half = f.size * grow;
      const fade = k < 0.35 ? 1 : 1 - (k - 0.35) / 0.65;
      const w = 2 * (1 - k) + 0.6;
      const dx = Math.cos(f.dir ?? 0), dy = Math.sin(f.dir ?? 0);
      const nx = -dy, ny = dx;
      const ax = f.x - dx * half * 0.8, ay = f.y - dy * half * 0.8, bx = f.x + dx * half * 1.2, by = f.y + dy * half * 1.2;
      const mx = f.x + dx * half * 0.2, my = f.y + dy * half * 0.2;
      const quad = (q: number) => [new Phaser.Math.Vector2(ax, ay), new Phaser.Math.Vector2(mx + nx * w * q, my + ny * w * q), new Phaser.Math.Vector2(bx, by), new Phaser.Math.Vector2(mx - nx * w * q, my - ny * w * q)];
      g.fillStyle(f.color, 0.55 * fade).fillPoints(quad(2.2), true);
      g.fillStyle(WHITE, fade).fillPoints(quad(1), true);
      break;
    }
    case 'ring':
      g.lineStyle(4 * (1 - k) + 1, f.color, 1 - k).strokeCircle(f.x, f.y, f.size * (0.4 + k));
      break;
    case 'wave': {
      // shockwave: snaps out to full reach (ease-out cubic) as a bright trim band with a soft trailing glow
      const r = f.size * (1 - (1 - k) ** 3);
      g.lineStyle(10 * (1 - k), f.color, 0.25 * (1 - k)).strokeCircle(f.x, f.y, Math.max(1, r - 6));
      g.lineStyle(3 * (1 - k) + 1, f.color, 1 - k * k).strokeCircle(f.x, f.y, Math.max(1, r));
      break;
    }
    case 'shards':
      for (let i = 0; i < 10; i++) {
        const a = rnd() * Math.PI * 2;
        const d = f.size * k * (0.5 + rnd());
        g.fillStyle(f.color, 1 - k).fillTriangle(f.x + Math.cos(a) * d, f.y + Math.sin(a) * d, f.x + Math.cos(a) * d + 6, f.y + Math.sin(a) * d, f.x + Math.cos(a) * d, f.y + Math.sin(a) * d + 8);
      }
      break;
    case 'glitch': {
      // Glitch burst with a cheap chromatic split (red / cyan offsets).
      for (let i = 0; i < 10; i++) {
        const w = 10 + rnd() * f.size * 0.8;
        const h = 3 + rnd() * 14;
        const x = f.x + (rnd() - 0.5) * f.size * 1.6 * (0.5 + k);
        const y = f.y + (rnd() - 0.5) * f.size * 1.2;
        // Chromatic split only on effects you're part of: on everyone's bursts it piles up into noise.
        if (f.local) {
          g.fillStyle(0xff2050, 0.5 * (1 - k)).fillRect(x - w / 2 - 4, y, w, h);
          g.fillStyle(0x20f0ff, 0.5 * (1 - k)).fillRect(x - w / 2 + 4, y, w, h);
        }
        g.fillStyle(f.color, (f.local ? 0.8 : 0.55) * (1 - k)).fillRect(x - w / 2, y, w, h);
      }
      break;
    }
  }
}

/** Where a fighter's parry glint is (0..1), or null for none: a real one before the hitbox, or a feint's fake. */
function glintPhase(p: Player): number | null {
  if (p.mode === 'attack') {
    const left = p.mvStartup - p.moveFrame;
    return left > GLINT_LEAD[0] || left < GLINT_LEAD[1] ? null : (GLINT_LEAD[0] - left) / (GLINT_LEAD[0] - GLINT_LEAD[1]);
  }
  const since = FEINT_RECOVERY - p.feintTimer;
  return p.feintTimer > 0 && since < FEINT_GLINT ? since / FEINT_GLINT : null;
}

/** Parry glint: a white 4-point star with a faint trim halo that swells and fades (u 0..1). */
function drawGlint(g: Phaser.GameObjects.Graphics, x: number, y: number, trim: number, u: number) {
  const a = Math.sin(Math.max(0, Math.min(1, u)) * Math.PI);
  const r = 6 + 8 * a, k = r * 0.22;
  g.fillStyle(trim, 0.35 * a).fillCircle(x, y, r * 0.9);
  g.fillStyle(0xffffff, 0.95 * a).fillPoints([
    { x, y: y - r }, { x: x + k, y: y - k }, { x: x + r, y }, { x: x + k, y: y + k },
    { x, y: y + r }, { x: x - k, y: y + k }, { x: x - r, y }, { x: x - k, y: y - k },
  ] as Phaser.Types.Math.Vector2Like[], true);
}
