// Edge arrows for fighters outside your view, each with that fighter's damage % beside it (visibility pass, 10 Dec).
// Visual only. Sizes are in screen px (css), so they stay readable at any zoom and on any laptop; `k` is the
// world-px-per-css-px factor the arena scene works out (uiScale / canvas scale / camera zoom).
import Phaser from 'phaser';
import type { Player } from '../shared/sim';
import { PLAYER_H } from '../shared/stage';

/** Arrow length and half-width (css px at 100% interface size). */
const ARROW_LEN = 30;
const ARROW_HALF_W = 14;
/** How far the arrow's base sits in from the view edge (css px): room for the tip plus a hairline of margin. */
const EDGE_MARGIN = 38;
/** Gap between the arrow base and its % label (css px). */
const LABEL_GAP = 6;
/** Past this distance (world px) beyond the edge an arrow is at its faintest and smallest. */
const ARROW_FADE_PX = 900;
const ARROW_FAR_ALPHA = 0.55;
const ARROW_FAR_SCALE = 0.8;
/** The top-left corner holds the help hint and menu button: arrows keep below this (css px) when this near the left edge. */
const CORNER_W = 70;
const CORNER_H = 96;
const LABEL_FONT_PX = 20;
/** Space an arrow with its label takes (css px), for keeping arrows apart: side edges are wide and short, top/bottom tall and narrow. */
const SIDE_BOX_W = 112;
const SIDE_BOX_H = 36;
const TOP_BOX_W = 64;
const TOP_BOX_H = 74;
const SLIDE_TRIES = 8;

export interface ArrowFrame {
  /** The view the arrows live in, already shrunk by the HUD (world px). */
  view: Phaser.Geom.Rectangle;
  /** world px per css px */
  k: number;
}

export class OffscreenArrows {
  private labels = new Map<number, Phaser.GameObjects.Text>();
  private used = new Set<number>();
  /** Boxes (world px) taken by this frame's arrows and labels, so two arrows never sit on each other. */
  private taken: Phaser.Geom.Rectangle[] = [];

  constructor(private scene: Phaser.Scene) {}

  /** Call once per frame before the first draw. */
  begin() {
    this.used.clear();
    this.taken.length = 0;
  }

  /** Draw p's arrow (and % label) if they're outside `outer`, the real view. `f.view` is where the arrow may sit.
   *  Returns whether an arrow was drawn. */
  draw(g: Phaser.GameObjects.Graphics, p: Player, trim: number, outer: Phaser.Geom.Rectangle, f: ArrowFrame): boolean {
    const cy = p.y - PLAYER_H / 2;
    if (p.x >= outer.x && p.x <= outer.right && cy >= outer.y && cy <= outer.bottom) return false;
    const { view, k } = f;
    const m = EDGE_MARGIN * k;
    let ax = Math.max(view.x + m, Math.min(view.right - m, p.x));
    let ay = Math.max(view.y + m, Math.min(view.bottom - m, cy));
    if (ax - view.x < CORNER_W * k + m && ay - view.y < CORNER_H * k) ay = view.y + CORNER_H * k;
    ({ x: ax, y: ay } = this.clear(ax, ay, view, k));
    const ang = Math.atan2(cy - ay, p.x - ax);
    // just off-screen reads strongest (they're about to matter); far away fades and shrinks a little
    const near = 1 - Math.min(1, Math.hypot(p.x - ax, cy - ay) / ARROW_FADE_PX);
    const sz = (ARROW_FAR_SCALE + (1 - ARROW_FAR_SCALE) * near) * k;
    const alpha = ARROW_FAR_ALPHA + (1 - ARROW_FAR_ALPHA) * near;
    const c = Math.cos(ang) * sz;
    const s = Math.sin(ang) * sz;
    const tip = { x: ax + c * ARROW_LEN, y: ay + s * ARROW_LEN };
    const pts = [tip, { x: ax - s * ARROW_HALF_W, y: ay + c * ARROW_HALF_W }, { x: ax + s * ARROW_HALF_W, y: ay - c * ARROW_HALF_W }];
    g.fillStyle(trim, alpha).fillPoints(pts, true);
    this.label(p, ax, ay, Math.cos(ang), Math.sin(ang), alpha, f);
    return true;
  }

  /** Slide an arrow along the edge it sits on until it clears the arrows already placed this frame. */
  private clear(x: number, y: number, view: Phaser.Geom.Rectangle, k: number) {
    const m = EDGE_MARGIN * k;
    const sideEdge = x <= view.x + m + 1e-6 || x >= view.right - m - 1e-6; // on the left or right edge: slide up and down
    const w = (sideEdge ? SIDE_BOX_W : TOP_BOX_W) * k;
    const h = (sideEdge ? SIDE_BOX_H : TOP_BOX_H) * k;
    const inside = sideEdge ? (x > view.centerX ? -1 : 1) : 0; // label side: towards the view centre
    const box = (bx: number, by: number) => new Phaser.Geom.Rectangle(bx - (inside < 0 ? w : 0), by - h / 2, w, h);
    let at = { x, y };
    for (let i = 0; i < SLIDE_TRIES; i++) {
      const r = sideEdge ? box(at.x, at.y) : new Phaser.Geom.Rectangle(at.x - w / 2, y > view.centerY ? at.y - h : at.y, w, h);
      if (!this.taken.some((t) => Phaser.Geom.Rectangle.Overlaps(t, r))) {
        this.taken.push(r);
        return at;
      }
      const step = (i % 2 === 0 ? 1 : -1) * (Math.floor(i / 2) + 1);
      at = sideEdge
        ? { x, y: Math.max(view.y + m, Math.min(view.bottom - m, y + step * (h + 2 * k))) }
        : { x: Math.max(view.x + m, Math.min(view.right - m, x + step * (w + 2 * k))), y };
    }
    return { x, y };
  }

  /** The % sits just behind the arrow's base (towards the view's inside), clear of the arrow by its own half-size. */
  private label(p: Player, ax: number, ay: number, ux: number, uy: number, alpha: number, f: ArrowFrame) {
    let t = this.labels.get(p.id);
    if (!t) {
      t = this.scene.add.text(0, 0, '', { fontFamily: 'Rajdhani, system-ui, sans-serif', fontSize: `${LABEL_FONT_PX}px`, color: '#ffffff', fontStyle: '700' });
      t.setOrigin(0.5).setStroke('#05060a', 5).setDepth(21);
      this.labels.set(p.id, t);
    }
    this.used.add(p.id);
    t.setText(`${Math.floor(p.damage)}%`).setScale(f.k).setAlpha(alpha).setVisible(true);
    const hw = (t.width / 2) * f.k;
    const hh = (t.height / 2) * f.k;
    const d = LABEL_GAP * f.k + Math.abs(ux) * hw + Math.abs(uy) * hh;
    t.setPosition(ax - ux * d, ay - uy * d);
  }

  /** Call after the last draw of the frame: hides labels of fighters that have no arrow now. */
  end() {
    for (const [id, t] of this.labels) {
      if (!this.used.has(id)) t.setVisible(false);
    }
  }
}
