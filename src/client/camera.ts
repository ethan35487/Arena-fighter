// Per-player match camera (every client runs its own; Ethan approved the five rules on 8 Dec):
// 1. Weighted framing: you are always in shot. When everyone fits at a readable zoom, everyone is framed; when
//    they don't, you, your focus target and fighters near you count fully and far stragglers count less.
// 2. Zoom limits in SCREEN pixels: a fighter is never drawn shorter than MIN_FIGHTER_PX (parry tells stay readable)
//    nor taller than MAX_FIGHTER_PX (nearby threats stay in frame). The stage's minZoom also caps how wide it goes.
// 3. Zoom eases over ~0.5 s with a deadband (small changes in spread don't pump it); the pan is faster.
// 4. Combo nudge: while you're trading with your focus target, it pushes in ~5% towards them, then relaxes.
// 5. Fighters outside the frame get an edge arrow in their trim (drawn by ArenaScene).
// The maths here is pure so it can be tested; ArenaScene feeds it the state and applies the result.
import type { Stage } from '../shared/stage';
import { VIEW_H, VIEW_W, PLAYER_H } from '../shared/stage';

export interface CamTarget {
  x: number;
  y: number;
  zoom: number;
}

export interface CamFighter {
  x: number;
  /** feet */
  y: number;
  me?: boolean;
  /** your combo-assist focus target */
  focus?: boolean;
}

/** Drawn height of a fighter at zoom 1 in world px (rig head to soles, a bit over the 70 px hurtbox). */
export const FIGHTER_WORLD_PX = 77;
export const MIN_FIGHTER_PX = 80;
export const MAX_FIGHTER_PX = 130;
/** Space kept around the framed fighters, in world px (more above for name tags and guard pips). */
export const PAD_X = 220;
export const PAD_TOP = 180;
export const PAD_BOTTOM = 170; // the HUD cards cover the bottom of the screen
/** Fighters this close to you (px) always count fully: they're the threats. */
export const NEAR = 450;
/** ...and from here on a straggler only pulls the frame STRAGGLER_PULL of the way towards itself. */
export const FAR = 1100;
export const STRAGGLER_PULL = 0.35;
/** The camera never looks further below the main deck than this, so the screen isn't wasted on the void. */
export const BELOW_DECK = 380;
/** A new zoom target is only taken once it differs from the held one by more than this fraction. */
export const ZOOM_DEADBAND = 0.05;
/** Combo nudge: extra zoom, and how far the centre leans towards your focus target (fraction of the gap). */
export const NUDGE_ZOOM = 1.05;
export const NUDGE_LEAN = 0.15;
/** Margin (world px) that keeps you inside the view when the crowd doesn't fit. */
const ME_MARGIN_X = 150;
const ME_MARGIN_Y = 130;

/** The world rectangle the camera may show: inside the blast zones, and not too far below the deck. */
export function camBounds(st: Stage) {
  const deck = st.platforms[0];
  return { l: st.blast.l, r: st.blast.r, t: st.blast.t, b: Math.min(st.blast.b, deck.y + deck.h + BELOW_DECK) };
}

/**
 * Zoom limits for this screen. screenScale = CSS px per world px at zoom 1 (canvas display width / 1600).
 * The readability floor wins over the stage's widest view: on a small laptop screen the big stage won't fit
 * whole, and far fighters get arrows instead of shrinking below MIN_FIGHTER_PX.
 */
export function zoomLimits(st: Stage, screenScale: number) {
  const px = FIGHTER_WORLD_PX * Math.max(0.1, screenScale);
  const min = Math.max(st.camera.minZoom, MIN_FIGHTER_PX / px);
  const max = Math.max(min, Math.min(st.camera.maxZoom, MAX_FIGHTER_PX / px));
  return { min, max };
}

/** How much a fighter pulls the frame: 1 for you, your focus and anyone near you, fading to STRAGGLER_PULL. */
export function framingWeight(f: CamFighter, me: CamFighter | undefined) {
  if (!me || f.me || f.focus) return 1;
  const d = Math.hypot(f.x - me.x, f.y - me.y);
  if (d <= NEAR) return 1;
  const t = Math.min(1, (d - NEAR) / (FAR - NEAR));
  return 1 - t * (1 - STRAGGLER_PULL);
}

/** Where the camera wants to be this frame (before deadband and easing). `nudge` = you're mid-exchange. */
export function cameraTarget(fighters: CamFighter[], st: Stage, screenScale = 1, nudge = false): CamTarget {
  const lim = zoomLimits(st, screenScale);
  const deck = st.platforms[0];
  // nobody alive (everyone respawning): look at the stage
  const pts = fighters.length ? fighters : [{ x: st.centerX, y: deck.y }];
  const me = fighters.find((f) => f.me);
  // Everyone fits at a readable zoom: frame them all. Otherwise stay at the widest readable zoom and centre on
  // a frame where stragglers count less: it grows from you towards each fighter by that fighter's weight.
  const all = frame(pts, pts[0], () => 1);
  let box = all;
  let zoom = fitZoom(all);
  if (zoom < lim.min) {
    box = frame(pts, me ?? pts[0], (f) => framingWeight(f, me));
    zoom = lim.min;
  }
  zoom = Math.min(lim.max, zoom);
  let cx = (box.x1 + box.x2) / 2;
  let cy = (box.y1 + box.y2) / 2;
  const focus = fighters.find((f) => f.focus);
  if (nudge && me && focus) {
    zoom = Math.min(lim.max, zoom * NUDGE_ZOOM);
    const mid = { x: (me.x + focus.x) / 2, y: (me.y + focus.y) / 2 - PLAYER_H / 2 };
    cx += (mid.x - cx) * NUDGE_LEAN;
    cy += (mid.y - cy) * NUDGE_LEAN;
  }
  return clampToStage(keepInShot({ x: cx, y: cy, zoom }, me), st);
}

interface Box { x1: number; x2: number; y1: number; y2: number }

/** Padded box around the fighters, each pulled towards the anchor by (1 - weight). */
function frame(pts: CamFighter[], anchor: CamFighter, weight: (f: CamFighter) => number): Box {
  let x1 = anchor.x, x2 = anchor.x, y1 = anchor.y - PLAYER_H, y2 = anchor.y;
  for (const f of pts) {
    const w = weight(f);
    const fx = anchor.x + (f.x - anchor.x) * w;
    const fy = anchor.y + (f.y - anchor.y) * w;
    x1 = Math.min(x1, fx); x2 = Math.max(x2, fx);
    y1 = Math.min(y1, fy - PLAYER_H); y2 = Math.max(y2, fy);
  }
  return { x1: x1 - PAD_X, x2: x2 + PAD_X, y1: y1 - PAD_TOP, y2: y2 + PAD_BOTTOM };
}

function fitZoom(b: Box) {
  return Math.min(VIEW_W / (b.x2 - b.x1), VIEW_H / (b.y2 - b.y1));
}

/** Slide the view only as far as keeps you inside it (when the crowd is wider than the view). */
export function keepInShot(c: CamTarget, me: CamFighter | undefined): CamTarget {
  if (!me) return c;
  const w = VIEW_W / c.zoom;
  const h = VIEW_H / c.zoom;
  const myY = me.y - PLAYER_H / 2;
  return {
    zoom: c.zoom,
    x: clamp(c.x, me.x - w / 2 + ME_MARGIN_X, me.x + w / 2 - ME_MARGIN_X),
    y: clamp(c.y, myY - h / 2 + ME_MARGIN_Y, myY + h / 2 - ME_MARGIN_Y),
  };
}

/** Keep the view inside camBounds (centred on them if the view is the bigger one). */
export function clampToStage(c: CamTarget, st: Stage): CamTarget {
  const b = camBounds(st);
  const w = VIEW_W / c.zoom;
  const h = VIEW_H / c.zoom;
  return {
    zoom: c.zoom,
    x: b.r - b.l <= w ? (b.l + b.r) / 2 : clamp(c.x, b.l + w / 2, b.r - w / 2),
    y: b.b - b.t <= h ? (b.t + b.b) / 2 : clamp(c.y, b.t + h / 2, b.b - h / 2),
  };
}

/** Time constants (s). Pan settles in ~0.25 s; zoom in ~0.5 s (out a little quicker so nobody flies off unseen). */
const TAU_POS = 0.08;
const TAU_ZOOM_IN = 0.17;
const TAU_ZOOM_OUT = 0.13;

/** Smoothing with a zoom deadband. One per client: it's your camera. */
export class CameraRig {
  cur: CamTarget | null = null;
  private heldZoom = 1;

  /** Jump straight to the target (new match / new stage). */
  reset() {
    this.cur = null;
  }

  /** `me` is re-checked against the eased zoom, so you stay in shot even mid-zoom. */
  update(target: CamTarget, dt: number, st: Stage, me?: CamFighter): CamTarget {
    if (!this.cur) {
      this.heldZoom = target.zoom;
      return (this.cur = { ...target });
    }
    // deadband: keep the held zoom until the wanted one has really moved (in or out)
    if (Math.abs(Math.log(target.zoom / this.heldZoom)) > Math.log(1 + ZOOM_DEADBAND)) this.heldZoom = target.zoom;
    const c = this.cur;
    const kp = 1 - Math.exp(-dt / TAU_POS);
    const kz = 1 - Math.exp(-dt / (this.heldZoom < c.zoom ? TAU_ZOOM_OUT : TAU_ZOOM_IN));
    const zoom = Math.exp(Math.log(c.zoom) + (Math.log(this.heldZoom) - Math.log(c.zoom)) * kz);
    const next = { x: c.x + (target.x - c.x) * kp, y: c.y + (target.y - c.y) * kp, zoom };
    return (this.cur = clampToStage(keepInShot(next, me), st));
  }
}

function clamp(v: number, lo: number, hi: number) {
  return lo > hi ? (lo + hi) / 2 : Math.max(lo, Math.min(hi, v));
}
