// Phaser scene that draws the game state. Placeholder art in the Cyber-Neon /
// Hard-Light direction: every fighter is a procedural skeletal rig with a dark
// chassis, one neon trim colour, and bright white reserved for live hitboxes.
// Swapping in real rigs later only means replacing drawFighter().
import Phaser from 'phaser';
import { activeHit, hitboxRect, GameEvent, GameState, Player } from '../shared/sim';
import { moveByName } from '../shared/moves';
import { STAGE, VIEW_H, VIEW_W, PLAYER_H } from '../shared/stage';
import { DuelistViews } from './duelistView';
import { tellOn, tellU } from './tells';

// Trim colours live in the shared cosmetics list; the sim gives each player a unique one (Player.trim).
export { TRIM_HEX as TRIMS, TRIM_CSS } from '../shared/cosmetics';
import { TRIM_HEX as TRIMS, TRIM_CSS } from '../shared/cosmetics';
const CHASSIS = 0x121624;
const CHASSIS_EDGE = 0x1e2438;
const WHITE = 0xffffff;
/** Stage edges: a dim steel line, so the stage never competes with a fighter's trim (cyan is a trim). */
const STAGE_EDGE = 0x5d7396;
/** Readability caps for crowded matches (8 players). Effects must never be bigger than a fighter. */
const SPARK_MAX = 24; // hit spark radius cap (a fighter is ~77 px tall)
const OTHERS_FX = 0.7; // effects between two other players are drawn smaller and fainter than your own

interface Fx {
  kind: 'spark' | 'core' | 'ring' | 'glitch' | 'shards';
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
  private world!: Phaser.GameObjects.Graphics;
  private fxg!: Phaser.GameObjects.Graphics;
  private labels = new Map<number, Phaser.GameObjects.Text>();
  private fx: Fx[] = [];
  private trails = new Map<number, { x: number; y: number }[]>();
  private seed = 1;
  private fxLocal = false;
  private duelists!: DuelistViews;
  /** Show "Tap L to parry or dodge" over opponents' guard-break glyphs (the first few matches only). */
  gbHint = false;
  /** Key name of the parry/guard binding, for the hint. */
  shieldKey = 'L';
  private hints = new Map<number, Phaser.GameObjects.Text>();

  constructor() {
    super('arena');
  }

  create() {
    const bg = this.add.graphics();
    drawBackground(bg);
    this.world = this.add.graphics();
    this.fxg = this.add.graphics().setDepth(10); // above the rigs (depth 5)
    this.duelists = new DuelistViews(this);
  }

  /** Feed authoritative events (hits, kills) for effects. */
  playEvents(ev: GameEvent[], s: GameState) {
    for (const e of ev) {
      const trimOf = (id: number) => TRIMS[(s.players.find((p) => p.id === id)?.trim ?? 0) % TRIMS.length];
      // Screen shake and flashes only for hits you are part of: with 8 players, everyone else's hits would shake constantly.
      const mine = (...ids: number[]) => ids.includes(this.myId);
      switch (e.k) {
        case 'hit': {
          this.fxLocal = mine(e.a, e.v);
          // Small white impact core, then shards in the attacker's trim: you can see who hit, and the spark never hides the fighters.
          this.addFx('spark', e.x, e.y, trimOf(e.a), Math.min(SPARK_MAX, 12 + e.kb * 0.5), 12);
          this.addFx('core', e.x, e.y, WHITE, Math.min(14, 6 + e.kb * 0.2), 5);
          if (e.riposte) this.addFx('glitch', e.x, e.y, trimOf(e.a), 46, 12); // the riposte lands: hard-light glitch burst
          if (e.kb > 14 && this.fxLocal) this.cameras.main.shake(80 + e.kb * 3, Math.min(0.018, e.kb * 0.0005));
          break;
        }
        case 'block':
          this.fxLocal = mine(e.a, e.v);
          this.addFx('ring', e.x, e.y, trimOf(e.v), 30, 12);
          break;
        case 'parry':
          this.duelists.deflect(e.v, e.y);
          this.fxLocal = mine(e.a, e.v);
          if (e.perfect) {
            // perfect: white ring and a glitch burst in the parrier's trim (a white burst read as a live hitbox and
            // covered everyone nearby). The screen flash is only for the two fighters involved. Late: a thin trim ring.
            this.addFx('ring', e.x, e.y, WHITE, 44, 16);
            this.addFx('glitch', e.x, e.y, trimOf(e.v), 54, 10);
            if (this.fxLocal) this.cameras.main.flash(60, 255, 255, 255, false);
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
        case 'armor':
          this.fxLocal = mine(e.a, e.v);
          this.addFx('ring', e.x, e.y, trimOf(e.v), 40, 10);
          break;
        case 'shieldbreak':
          if (e.heavy) {
            // guard-break Heavy: the guard shatters into white shards, then a glitch burst in the defender's trim.
            // The screen kicks only if you're the breaker or the broken.
            this.fxLocal = mine(e.v, e.a ?? -1);
            this.addFx('shards', e.x, e.y, WHITE, 56, 22);
            this.addFx('ring', e.x, e.y, trimOf(e.v), 40, 10);
            this.addFx('glitch', e.x, e.y, trimOf(e.v), 50, 12);
            if (this.fxLocal) this.cameras.main.shake(140, 0.012);
            break;
          }
          this.fxLocal = mine(e.v);
          this.addFx('shards', e.x, e.y, trimOf(e.v), 60, 30);
          if (this.fxLocal) this.cameras.main.shake(200, 0.01);
          break;
        case 'kill':
        case 'selfdestruct': {
          const x = Math.max(30, Math.min(VIEW_W - 30, e.x));
          const y = Math.max(30, Math.min(VIEW_H - 30, e.y));
          // A KO is big news for everyone, so it always gets a burst, but only a small shake unless it's you.
          this.fxLocal = e.k === 'kill' ? mine(e.killer, e.victim) : mine(e.victim);
          this.addFx('glitch', x, y, trimOf(e.victim), 90, 36);
          this.cameras.main.shake(this.fxLocal ? 260 : 120, this.fxLocal ? 0.016 : 0.004);
          break;
        }
      }
    }
  }

  private addFx(kind: Fx['kind'], x: number, y: number, color: number, size: number, life: number) {
    this.seed = (this.seed * 16807) % 2147483647;
    const local = this.fxLocal || this.myId < 0; // spectators see everything at full size
    this.fx.push({ kind, x, y, t: 0, life, color, size: local ? size : size * OTHERS_FX, seed: this.seed, local });
  }

  update(_time: number, deltaMs: number) {
    const s = this.getState();
    const g = this.world;
    g.clear();
    this.fxg.clear();
    if (!s) {
      this.duelists.endFrame(null);
      return;
    }

    drawBlastZones(g, s);
    for (const it of s.items) drawSword(g, it.x, it.y - 6, it.thrownBy >= 0 ? (s.frame * 0.6) % (Math.PI * 2) : 0, it.thrownBy >= 0 ? WHITE : 0x8fa3c7, 46);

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
      if (p.arch === 'duelist' && this.duelists.draw(p, s, trim, deltaMs / 1000)) drawOverlays(this.fxg, p, trim, false);
      else drawFighter(g, p, trim, s.frame, this.trail(p));
      drawOffscreenArrow(g, p, trim);
      label.setDepth(20).setVisible(true);
      label.setText((s.leader === p.id ? '♛ ' : '') + p.name);
      if (s.leader === p.id) drawLeaderGround(g, p, trim, s.frame);
      tags.push({ l: label, x: Math.max(40, Math.min(VIEW_W - 40, p.x)), y: Math.max(TAG_H + 2, p.y - PLAYER_H - 24), p });
    }
    // Name tags never overlap: in a pile-up, later tags step up above earlier ones (your own tag stays lowest,
    // nearest your fighter). A thin tick links a raised tag back to its fighter.
    tags.sort((a, b) => (a.p.id === this.myId ? -1 : b.p.id === this.myId ? 1 : a.y - b.y || a.x - b.x));
    const placed: { x1: number; x2: number; y: number }[] = [];
    for (const t of tags) {
      const w = t.l.width + 6;
      let y = t.y;
      for (let tries = 0; tries < 8; tries++) {
        const hit = placed.find((q) => t.x - w / 2 < q.x2 && t.x + w / 2 > q.x1 && Math.abs(q.y - y) < TAG_H);
        if (!hit) break;
        y = hit.y - TAG_H;
      }
      y = Math.max(TAG_H + 2, y);
      placed.push({ x1: t.x - w / 2, x2: t.x + w / 2, y });
      t.l.setPosition(t.x, y);
      const trim = TRIMS[t.p.trim % TRIMS.length];
      if (t.y - y > 4) this.fxg.lineStyle(1, trim, 0.5).lineBetween(t.x, y + 1, t.x, t.y + 4);
      if (s.leader === t.p.id) drawLeaderChevrons(this.fxg, t.x, y - TAG_H + 2, trim, s.frame);
      // guard-break glyph / cracked shield sit just above this fighter's tag (and its leader chevrons)
      const gy = Math.max(18, y - TAG_H - (s.leader === t.p.id ? 30 : 16));
      drawTells(this.fxg, t.p, trim, t.x, gy);
      this.hint(t.p, t.x, gy);
    }
    for (const [id, l] of this.labels) if (!seen.has(id)) {
      l.destroy();
      this.labels.delete(id);
    }
    for (const [id, h] of this.hints) if (!seen.has(id) || !tellOn(s.players.find((q) => q.id === id)!)) h.setVisible(false);

    this.duelists.endFrame(s);

    this.fx = this.fx.filter((f) => f.t++ < f.life);
    for (const f of this.fx) drawFx(this.fxg, f);
  }

  /** First-matches hint over an opponent's guard-break glyph: what beats it. */
  private hint(p: Player, x: number, gy: number) {
    if (!this.gbHint || p.id === this.myId || !tellOn(p)) return;
    let h = this.hints.get(p.id);
    if (!h) {
      h = this.add.text(0, 0, '', { fontFamily: 'Rajdhani, system-ui, sans-serif', fontSize: '15px', color: '#ffffff', fontStyle: '600' });
      h.setOrigin(0.5, 1).setStroke('#05060a', 4).setDepth(21);
      this.hints.set(p.id, h);
    }
    h.setText(`Tap ${this.shieldKey} to parry or dodge`);
    h.setPosition(Math.max(90, Math.min(VIEW_W - 90, x)), Math.max(18, gy - 20)).setVisible(true);
  }

  private label(p: Player) {
    let l = this.labels.get(p.id);
    if (!l) {
      l = this.add.text(0, 0, p.name, { fontFamily: 'Rajdhani, system-ui, sans-serif', fontSize: '18px', color: TRIM_CSS[p.trim % 8], fontStyle: '600' });
      l.setOrigin(0.5, 1);
      l.setStroke('#05060a', 4);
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

function drawBackground(g: Phaser.GameObjects.Graphics) {
  g.fillStyle(0x07080d, 1).fillRect(0, 0, VIEW_W, VIEW_H);
  g.lineStyle(1, 0x111a2e, 1);
  for (let x = 0; x <= VIEW_W; x += 50) g.lineBetween(x, 0, x, VIEW_H);
  for (let y = 0; y <= VIEW_H; y += 50) g.lineBetween(0, y, VIEW_W, y);
  // Horizon glow behind the stage.
  for (let i = 0; i < 12; i++) {
    g.fillStyle(0x0b2a4a, 0.05).fillEllipse(800, 640, 1500 - i * 90, 500 - i * 30);
  }
  for (const pl of STAGE.platforms) {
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

function drawBlastZones(g: Phaser.GameObjects.Graphics, s: GameState) {
  if (!s.suddenDeath) return;
  const b = s.blast;
  const a = 0.5 + 0.3 * Math.sin(s.frame * 0.2);
  g.lineStyle(3, 0xff3355, a);
  if (b.l > 0) g.lineBetween(b.l, 0, b.l, VIEW_H);
  if (b.r < VIEW_W) g.lineBetween(b.r, 0, b.r, VIEW_H);
  if (b.t > 0) g.lineBetween(0, b.t, VIEW_W, b.t);
  if (b.b < VIEW_H) g.lineBetween(0, b.b, VIEW_W, b.b);
  g.fillStyle(0xff3355, 0.07);
  if (b.l > 0) g.fillRect(0, 0, b.l, VIEW_H);
  if (b.r < VIEW_W) g.fillRect(b.r, 0, VIEW_W - b.r, VIEW_H);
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
  const coil = tellU(p); // guard-break windup: sink low and draw the arm far back
  crouch += 10 * coil;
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
      const wind = coil > 0 ? { x: shoulder.x - f * 24, y: shoulder.y - 12 } : { x: shoulder.x - f * 14, y: shoulder.y + 6 };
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
  const stunned = p.mode === 'hitstun' || p.mode === 'stunned';
  // guard broken: the neon goes dark for the stagger, relighting briefly every 8 frames
  const seam = p.mode === 'shieldbreak' ? (frame % 8 < 6 ? mixColor(trim, 0x000000, 0.72) : trim) : stunned && frame % 4 < 2 ? WHITE : trim;
  // guard-break windup: the striking arm and blade charge from trim to white
  const u = tellU(p);
  const charged = u > 0 ? mixColor(seam, WHITE, 0.15 + 0.85 * u * u) : seam;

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
  limb(g, pose.shoulder, pose.elbowF, pose.handF, charged, alpha);

  // Hard-light smear behind the striking hand.
  if (trail.length > 1) {
    for (let i = 1; i < trail.length; i++) {
      g.lineStyle(10 * (i / trail.length), WHITE, 0.35 * (i / trail.length)).lineBetween(trail[i - 1].x, trail[i - 1].y, trail[i].x, trail[i].y);
    }
  }

  // Held sword.
  if (p.weapon === 'sword') {
    const dx = pose.handF.x - pose.shoulder.x;
    const dy = pose.handF.y - pose.shoulder.y;
    const ang = p.mode === 'attack' || p.mode === 'dash' ? Math.atan2(dy, dx) : f > 0 ? -1.0 : Math.PI + 1.0;
    drawSword(g, pose.handF.x, pose.handF.y, ang, activeHit(p) ? WHITE : charged, 50, true);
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

  if (p.flash > 0) g.lineStyle(3, WHITE, p.flash / 10).strokeCircle(p.x, p.y - PLAYER_H / 2, 44);

  // Tapped parry: a white arc on the side it covers, while the window is live.
  if (p.mode === 'parry') {
    const a0 = p.facing === 1 ? -Math.PI / 2 : Math.PI / 2;
    g.lineStyle(3, WHITE, 0.9).beginPath().arc(p.x, p.y - PLAYER_H / 2, 34, a0, a0 + Math.PI, p.facing !== 1).strokePath();
  }

  // Shield bubble: shrinks as it drains. Only once L is clearly held (a tap never flashes it).
  if ((p.mode === 'shield' && p.timer >= 4) || p.mode === 'shieldstun') {
    const r = 22 + 26 * (p.shieldHp / 100);
    g.fillStyle(trim, 0.18).fillCircle(p.x, p.y - PLAYER_H / 2, r);
    g.lineStyle(2, trim, 0.9).strokeCircle(p.x, p.y - PLAYER_H / 2, r);
  }
}

function drawSword(g: Phaser.GameObjects.Graphics, x: number, y: number, ang: number, edge: number, len: number, inHand = false) {
  const c = Math.cos(ang);
  const s = Math.sin(ang);
  const start = inHand ? 4 : -len / 2;
  const x1 = x + c * start;
  const y1 = y + s * start;
  const x2 = x + c * (start + len);
  const y2 = y + s * (start + len);
  g.lineStyle(7, CHASSIS, 1).lineBetween(x1, y1, x2, y2);
  g.lineStyle(2.5, edge, 1).lineBetween(x1, y1, x2, y2);
  // Crossguard.
  g.lineStyle(4, edge, 1).lineBetween(x1 - s * 8, y1 + c * 8, x1 + s * 8, y1 - c * 8);
  if (!inHand) g.lineStyle(10, edge, 0.15).lineBetween(x1, y1, x2, y2);
}

// ---------------------------------------------------------------- guard-break tells

const DARK = 0x0a0e14;



function mixColor(a: number, b: number, t: number): number {
  const ch = (sh: number) => Math.round(((a >> sh) & 255) * (1 - t) + ((b >> sh) & 255) * t) << sh;
  return ch(16) | ch(8) | ch(0);
}

/**
 * Guard-break tells, drawn on the fighters (never the HUD):
 * - the unblockable glyph: a white hard-light diamond with a crack through it, outlined in the attacker's trim.
 *   It snaps in large and settles (4f), pulses once just past halfway, and shatters on the hit frame;
 * - a cracked shield in the defender's trim over a broken guard, for the stagger.
 */
function drawTells(g: Phaser.GameObjects.Graphics, p: Player, trim: number, x: number, y: number) {
  if (tellOn(p)) {
    const u = tellU(p);
    const snap = Math.min(1, p.moveFrame / 4);
    const pulse = u > 0.55 && u < 0.8 ? Math.sin(((u - 0.55) / 0.25) * Math.PI) : 0;
    const k = 1.35 - 0.35 * snap + 0.18 * pulse;
    const R = 15 * k, w = 11 * k;
    const pts = [{ x, y: y - R }, { x: x + w, y }, { x, y: y + R }, { x: x - w, y }];
    g.fillStyle(WHITE, snap).fillPoints(pts, true);
    g.lineStyle(2.2, trim, snap).strokePoints(pts, true);
    g.lineStyle(2.4 * k, DARK, snap).strokePoints([{ x: x + 3 * k, y: y - R + 2 * k }, { x: x - 2.5 * k, y: y - 3 * k }, { x: x + 3 * k, y: y + 2 * k }, { x: x - 2 * k, y: y + R - 2 * k }], false);
    if (pulse > 0) g.lineStyle(2, trim, 0.8 * pulse).strokeCircle(x, y, 16 + 14 * ((u - 0.55) / 0.25));
  } else if (p.mode === 'attack' && p.gbreak && p.moveFrame <= p.mvStartup + 8) {
    // shatter: six white shards on fixed paths (deterministic, so every client sees the same burst)
    const t = (p.moveFrame - p.mvStartup) / 8;
    const out = 1 - (1 - t) * (1 - t);
    g.fillStyle(WHITE, 1 - t);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + 0.4;
      const d = 4 + out * 28;
      const px = x + Math.cos(a) * d, py = y + Math.sin(a) * d * 0.8;
      const sz = 5 * (1 - t * 0.6), r = a + t * 2;
      g.fillTriangle(px + Math.cos(r) * sz, py + Math.sin(r) * sz, px + Math.cos(r + 2.3) * sz * 0.6, py + Math.sin(r + 2.3) * sz * 0.6, px + Math.cos(r + 3.9) * sz * 0.7, py + Math.sin(r + 3.9) * sz * 0.7);
    }
  }
  if (p.mode === 'shieldbreak') {
    const a = Math.min(1, p.timer / 8); // fades over the last 8 frames
    const pts = [{ x: x - 10, y: y - 11 }, { x: x + 10, y: y - 11 }, { x: x + 10, y: y + 1 }, { x: x + 7, y: y + 8 }, { x, y: y + 14 }, { x: x - 7, y: y + 8 }, { x: x - 10, y: y + 1 }];
    g.fillStyle(DARK, 0.85 * a).fillPoints(pts, true);
    g.lineStyle(2.4, trim, a).strokePoints(pts, true);
    g.lineStyle(4, DARK, a).strokePoints([{ x: x + 2, y: y - 14 }, { x: x - 3.5, y: y - 3 }, { x: x + 3.5, y: y + 3 }, { x: x - 1, y: y + 17 }], false);
  }
}

/** Height of one name tag row, for stacking. */
const TAG_H = 20;

/** Leader mark, part 1 (cosmetics rule 5): a flat ground ring in the leader's own trim, 1 Hz pulse.
 *  Replaces the old gold disc, which covered the fighter and looked like the yellow trim. */
function drawLeaderGround(g: Phaser.GameObjects.Graphics, p: Player, trim: number, frame: number) {
  const pulse = 0.5 + 0.5 * Math.sin((frame / 60) * Math.PI * 2);
  g.lineStyle(2, trim, 0.45 + 0.35 * pulse).strokeEllipse(p.x, p.y + 1, 58, 12);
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

function drawOffscreenArrow(g: Phaser.GameObjects.Graphics, p: Player, trim: number) {
  const cy = p.y - PLAYER_H / 2;
  const off = p.x < 0 || p.x > VIEW_W || cy < 0 || cy > VIEW_H;
  if (!off) return;
  const ax = Math.max(18, Math.min(VIEW_W - 18, p.x));
  const ay = Math.max(18, Math.min(VIEW_H - 18, cy));
  const ang = Math.atan2(cy - ay, p.x - ax);
  const c = Math.cos(ang);
  const s = Math.sin(ang);
  g.fillStyle(trim, 0.95).fillTriangle(ax + c * 14, ay + s * 14, ax - s * 9, ay + c * 9, ax + s * 9, ay - c * 9);
}

function drawFx(g: Phaser.GameObjects.Graphics, f: Fx) {
  const k = f.t / f.life;
  let r = f.seed;
  const rnd = () => ((r = (r * 16807) % 2147483647) / 2147483647);
  switch (f.kind) {
    case 'spark': {
      for (let i = 0; i < 8; i++) {
        const a = rnd() * Math.PI * 2;
        const d0 = f.size * 0.3 + f.size * k;
        const d1 = d0 + f.size * 0.6 * (1 - k);
        g.lineStyle(3 * (1 - k) + 1, f.color, 1 - k).lineBetween(f.x + Math.cos(a) * d0, f.y + Math.sin(a) * d0, f.x + Math.cos(a) * d1, f.y + Math.sin(a) * d1);
      }
      break;
    }
    case 'core':
      g.fillStyle(f.color, 1 - k).fillCircle(f.x, f.y, f.size * (1 - k * 0.5));
      break;
    case 'ring':
      g.lineStyle(4 * (1 - k) + 1, f.color, 1 - k).strokeCircle(f.x, f.y, f.size * (0.4 + k));
      break;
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
