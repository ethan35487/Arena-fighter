/**
 * Phaser 3 adapter: rasterises each rig part to its own texture (with baked neon glow)
 * and drives them as Images inside a Container from a RigPlayer.
 *
 *   await loadRigTextures(this, DUELIST_RIG);            // once, in create()
 *   const p1 = new PhaserRig(this, 300, 500, DUELIST_RIG, DUELIST_CLIPS);
 *   // each frame:
 *   p1.facing = body.velocity.x < 0 ? -1 : 1;
 *   p1.player.play(grounded ? (moving ? 'run' : 'idle') : 'jump');
 *   const fs = p1.tick(dt, { vx: body.velocity.x * p1.facing, vy: body.velocity.y });
 *   if (fs.hitbox) testHit(p1.hitboxToWorld(fs.hitbox));
 */
import Phaser from 'phaser';
import { ClipCtx, ClipDef, FrameState, RigDef, RigPlayer, TRAIL_LIFE, Vec, glowFilter, partMarkup } from './core';

const PAD = 10; // room for glow around each part
const GLOW = 'g';

export function partTextureKey(rig: RigDef, boneId: string, hot = false) {
  return `${rig.name}.${boneId}${hot ? '.hot' : ''}`;
}

function svgFor(rig: RigDef, boneId: string, hot: boolean, res: number): { uri: string; w: number; h: number } {
  const bone = rig.bones.find((b) => b.id === boneId)!;
  const [bx, by, bw, bh] = rig.parts[bone.part!].box;
  const w = bw + PAD * 2;
  const h = bh + PAD * 2;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w * res}" height="${h * res}" viewBox="${bx - PAD} ${by - PAD} ${w} ${h}">` +
    `<defs>${glowFilter(GLOW)}</defs>${partMarkup(rig, bone, hot, GLOW)}</svg>`;
  return { uri: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg), w, h };
}

/** Rasterise every part (and hot variants) into the scene's texture manager. `res` = texture pixels per rig unit. */
export async function loadRigTextures(scene: Phaser.Scene, rig: RigDef, res = 2): Promise<void> {
  const jobs: Promise<void>[] = [];
  for (const b of rig.bones) {
    if (!b.part) continue;
    const variants = rig.parts[b.part].hot ? [false, true] : [false];
    for (const hot of variants) {
      const key = partTextureKey(rig, b.id, hot);
      if (scene.textures.exists(key)) continue;
      const { uri } = svgFor(rig, b.id, hot, res);
      jobs.push(
        new Promise((resolve, reject) => {
          const img = new Image();
          img.onload = () => {
            scene.textures.addImage(key, img);
            resolve();
          };
          img.onerror = () => reject(new Error(`Failed to rasterise ${key}`));
          img.src = uri;
        }),
      );
    }
  }
  await Promise.all(jobs);
}

export class PhaserRig extends Phaser.GameObjects.Container {
  readonly player: RigPlayer;
  facing: 1 | -1 = 1;
  rigScale: number;
  showHitbox = false;
  /**
   * 0..1: the hot (white) look charging along the weapon from hilt to tip while it is not live yet
   * (guard-break windup tell). 0 = off. The live window (FrameState.hot) always shows the whole hot part.
   */
  charge = 0;
  private images: { id: string; z: number; w: number; img: Phaser.GameObjects.Image; hot?: Phaser.GameObjects.Image }[] = [];
  private res: number;
  private orderSig = '';
  private trailGfx: Phaser.GameObjects.Graphics;
  private debugGfx: Phaser.GameObjects.Graphics;

  constructor(
    scene: Phaser.Scene,
    x: number,
    y: number,
    readonly rig: RigDef,
    clips: Record<string, ClipDef>,
    opts: { scale?: number; res?: number } = {},
  ) {
    super(scene, x, y);
    this.rigScale = opts.scale ?? 1;
    const res = opts.res ?? 2;
    this.res = res;
    this.player = new RigPlayer(rig, clips);
    this.trailGfx = scene.add.graphics();
    this.trailGfx.setBlendMode(Phaser.BlendModes.ADD);

    const sorted = rig.bones.filter((b) => b.part).sort((a, b) => (a.z ?? 0) - (b.z ?? 0));
    for (const b of sorted) {
      const [bx, by, bw, bh] = rig.parts[b.part!].box;
      const w = bw + PAD * 2;
      const h = bh + PAD * 2;
      const ox = (0 - (bx - PAD)) / w;
      const oy = (0 - (by - PAD)) / h;
      const mk = (hot: boolean) =>
        scene.add.image(0, 0, partTextureKey(rig, b.id, hot)).setOrigin(ox, oy).setScale(1 / res);
      const entry = { id: b.id, z: b.z ?? 0, w: bw, img: mk(false), hot: rig.parts[b.part!].hot ? mk(true) : undefined };
      if (entry.hot) entry.hot.setVisible(false).setBlendMode(Phaser.BlendModes.SCREEN);
      if (b.id === rig.trail?.bone) this.add(this.trailGfx); // smear sits just under the weapon
      this.add(entry.img);
      if (entry.hot) this.add(entry.hot);
      this.images.push(entry);
    }
    if (!this.list.includes(this.trailGfx)) this.add(this.trailGfx);
    this.debugGfx = scene.add.graphics();
    this.add(this.debugGfx);
    scene.add.existing(this);
  }

  /** Advance animation and pose the images. dt in seconds. */
  tick(dt: number, ctx?: ClipCtx): FrameState {
    const s = this.player.update(dt, ctx);
    this.setScale(this.facing * this.rigScale, this.rigScale);
    for (const e of this.images) {
      const w = s.world[e.id];
      const r = Phaser.Math.DegToRad(-w.rot);
      const sx = (w.sx ?? 1) / this.res;
      e.img.setPosition(w.x, w.y).setRotation(r).setScale(sx, 1 / this.res);
      e.hot?.setScale(sx, 1 / this.res);
      if (e.hot) {
        const charging = !s.hot && this.charge > 0.01;
        e.hot.setPosition(w.x, w.y).setRotation(r).setVisible(s.hot || charging);
        e.img.setVisible(!s.hot);
        // charging: crop the hot texture from its hilt end (texture x grows along the part's +x)
        if (charging) e.hot.setCrop(0, 0, (PAD + this.charge * e.w) * this.res, e.hot.frame.realHeight);
        else if (e.hot.isCropped) e.hot.setCrop();
      }
    }
    // per-pose draw order (sword arm passing behind the body)
    const zOf = (e: { id: string; z: number }) => s.z[e.id] ?? e.z;
    const sig = this.images.map(zOf).join(',');
    if (sig !== this.orderSig) {
      this.orderSig = sig;
      const tz = Math.min(...this.images.filter((e) => e.id === this.rig.trail?.bone || e.id === 'katana').map(zOf)) - 0.5;
      const items: [number, Phaser.GameObjects.GameObject][] = [];
      for (const e of this.images) {
        items.push([zOf(e), e.img]);
        if (e.hot) items.push([zOf(e) + 0.01, e.hot]);
      }
      items.push([tz, this.trailGfx]);
      items.sort((a, b) => a[0] - b[0]);
      items.forEach(([, o], i) => this.moveTo(o, i));
      this.bringToTop(this.debugGfx);
    }
    const g = this.trailGfx;
    g.clear();
    const tr = s.trail;
    for (let i = 0; i < tr.length - 1; i++) {
      const a = tr[i];
      const b = tr[i + 1];
      const life = 1 - Math.min(1, b.age / TRAIL_LIFE);
      const col = life > 0.6 ? this.rig.palette.core : this.rig.palette.trim;
      g.fillStyle(Phaser.Display.Color.HexStringToColor(col).color, 0.7 * life * life);
      g.fillPoints(
        [a.tip, b.tip, b.base, a.base].map(([px, py]) => new Phaser.Math.Vector2(px, py)),
        true,
      );
    }
    const d = this.debugGfx;
    d.clear();
    if (this.showHitbox) {
      const hb = this.rig.hurtbox;
      d.lineStyle(1, 0x7fd1ff, 0.6).strokeRect(hb.x, hb.y, hb.w, hb.h);
      if (s.hitbox) {
        d.fillStyle(0xffffff, 0.35).lineStyle(1.5, 0xffffff, 1);
        const pts = s.hitbox.map(([px, py]) => new Phaser.Math.Vector2(px, py));
        d.fillPoints(pts, true).strokePoints(pts, true);
      }
    }
    return s;
  }

  /** Rig-space polygon -> scene world coordinates (accounts for position, facing and scale). */
  hitboxToWorld(poly: Vec[]): Vec[] {
    return poly.map(([px, py]) => [this.x + px * this.facing * this.rigScale, this.y + py * this.rigScale]);
  }

  /** Hurtbox as a scene-space rectangle. */
  hurtboxWorld(): Phaser.Geom.Rectangle {
    const hb = this.rig.hurtbox;
    const s = this.rigScale;
    const x = this.facing === 1 ? this.x + hb.x * s : this.x - (hb.x + hb.w) * s;
    return new Phaser.Geom.Rectangle(x, this.y + hb.y * s, hb.w * s, hb.h * s);
  }
}
