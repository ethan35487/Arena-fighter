// Per-player match camera. Every client runs its own; it never touches sim state.
// Focus rules (Ethan, 8 Dec: "more focused on your character", but zoom must not pump in a scrum):
// 1. Your fighter is the anchor. The view leans part of the way towards the action (fighters inside THREAT_R and
//    your focus target), never so far that you leave the frame.
// 2. Zoom is ZOOM_STEPS fixed steps between the readability limits (fighters 120-170 screen px tall; a crowd of
//    CROWD_PLAYERS or more widens the floor a little). It steps out
//    only once the wider step has been needed for STEP_OUT_S, and in only after STEP_IN_S with slack, so fighters
//    swirling around you don't move it. It holds while you're in hit-stun. Each step glides on a damped ease.
// 3. Position follows through a deadzone (small sways and normal jumps don't move it), then eases. A hard clamp
//    keeps you inside the view during fast launches.
// 4. Camera kick is a directional spring impulse (CamKick), never random shake.
// 5. Fighters outside the view get an edge arrow in their trim (drawn by ArenaScene).
// With no fighter of your own (spectating, waiting to respawn) it frames everyone.
// Everything is dt-based and frame-rate independent (school laptops run at uneven FPS). The maths is pure so it
// can be tested; ArenaScene feeds it the state and applies the result.
import type { Stage } from '../shared/stage';
import { VIEW_H, VIEW_W, PLAYER_H } from '../shared/stage';

export interface CamTarget {
  x: number;
  y: number;
  zoom: number;
}

/** What the framing wants this frame: centre, and the zoom that would fit everything that should be framed. */
export interface CamWant {
  x: number;
  y: number;
  need: number;
}

export interface CamFighter {
  x: number;
  /** feet */
  y: number;
  me?: boolean;
  /** your combo-assist focus target */
  focus?: boolean;
  grounded?: boolean;
}

/** Drawn height of a fighter at zoom 1 in world px (rig head to soles, a bit over the 70 px hurtbox). */
export const FIGHTER_WORLD_PX = 77;
export const MIN_FIGHTER_PX = 120;
export const MAX_FIGHTER_PX = 170;
/** From this many players in the match the zoom floor drops to CROWD_FLOOR of MIN_FIGHTER_PX, so a scrum stays in
 *  view. Counts everyone not yet out (not who is alive this second), so the zoom doesn't pump as fighters die. */
export const CROWD_PLAYERS = 6;
export const CROWD_FLOOR = 0.85;
/** Space kept around the framed fighters, in world px (more above for name tags and guard pips). The view is
 *  tighter than it was, so these are smaller than when fighters were 80-130 px. */
export const PAD_X = 150;
export const PAD_TOP = 110;
export const PAD_BOTTOM = 110; // the HUD cards cover the bottom of the screen
/** Fighters this close to you (px) are threats: they are framed and the view leans towards them. */
export const THREAT_R = 450;
/** Your focus target is framed up to this far away (px). */
export const FOCUS_FRAME_R = 800;
/** How far the view leans from you towards the action's centre (fraction), and its cap (world px). */
export const LEAN = 0.5;
export const LEAN_MAX_X = 260;
export const LEAN_MAX_Y = 120;
/** With no threats, the view leans this fraction of the way towards the nearest fighter. */
export const ALONE_LEAN = 0.2;
/** The camera never looks further below the main deck than this, so the screen isn't wasted on the void. */
export const BELOW_DECK = 380;
/** Number of zoom steps from widest to closest. Alone you sit on the middle one. */
export const ZOOM_STEPS = 3;
/** Seconds a wider step must be needed before the zoom steps out, and a closer one before it steps in. */
export const STEP_OUT_S = 0.5;
export const STEP_IN_S = 1.0;
/** A closer step is only wanted once it fits with this much room to spare (fraction): stops edge flicker. */
export const STEP_IN_SLACK = 0.08;
/** Ease times (s) for the damped zoom glide and the pan. */
export const ZOOM_EASE_S = 0.22;
export const PAN_EASE_S = 0.12;
/** Vertical follow is slower, so a jump never snaps the view up and down. */
export const PAN_EASE_Y_S = 0.3;
/** Deadzone (world px): the camera only moves once its target leaves this box. Airborne is taller so jumps don't bob it. */
export const DEADZONE_X = 50;
export const DEADZONE_Y_GROUND = 40;
export const DEADZONE_Y_AIR = 150;
/** Margin (world px) that keeps you inside the view whatever the easing is doing. */
const ME_MARGIN_X = 110;
const ME_MARGIN_Y = 40; // a thin safe band: at the close steps the view is only ~400 world px tall, so a wide one would bob on every jump

/** The world rectangle the camera may show: inside the blast zones, and not too far below the deck. */
export function camBounds(st: Stage) {
  const deck = st.platforms[0];
  return { l: st.blast.l, r: st.blast.r, t: st.blast.t, b: Math.min(st.blast.b, deck.y + deck.h + BELOW_DECK) };
}

/**
 * Zoom limits for this screen. screenScale = CSS px per world px at zoom 1 (canvas display width / 1600).
 * The readability floor wins over the stage's widest view: on a small laptop screen the big stage won't fit
 * whole, and far fighters get arrows instead of shrinking below MIN_FIGHTER_PX (or the crowd floor).
 */
export function zoomLimits(st: Stage, screenScale: number, crowd = false) {
  const px = FIGHTER_WORLD_PX * Math.max(0.1, screenScale);
  const min = Math.max(st.camera.minZoom, (MIN_FIGHTER_PX * (crowd ? CROWD_FLOOR : 1)) / px);
  const max = Math.max(min, Math.min(st.camera.maxZoom, MAX_FIGHTER_PX / px));
  return { min, max };
}

/** The fixed zoom steps, widest first, evenly spaced in log zoom between the limits. */
export function zoomSteps(st: Stage, screenScale: number, crowd = false) {
  const { min, max } = zoomLimits(st, screenScale, crowd);
  return Array.from({ length: ZOOM_STEPS }, (_, i) => min * Math.pow(max / min, i / (ZOOM_STEPS - 1)));
}

/** Closest step that still fits `need` (the widest if none does). */
export function fitStep(steps: number[], need: number) {
  let i = 0;
  for (let k = 0; k < steps.length; k++) if (steps[k] <= need + 1e-9) i = k;
  return i;
}

/** Where your camera wants to look (before the zoom steps, deadzone and easing). */
export function cameraWant(fighters: CamFighter[], st: Stage, screenScale = 1, crowd = false): CamWant {
  const me = fighters.find((f) => f.me);
  if (!me) return frameAll(fighters, st);
  const myMid = me.y - PLAYER_H / 2;
  const framed = fighters.filter((f) => f.me || Math.hypot(f.x - me.x, f.y - me.y) <= (f.focus ? FOCUS_FRAME_R : THREAT_R));
  if (framed.length === 1) {
    const steps = zoomSteps(st, screenScale, crowd);
    const near = nearest(fighters, me);
    const lean = near ? clampAbs((near.x - me.x) * ALONE_LEAN, LEAN_MAX_X) : 0;
    return { x: me.x + lean, y: myMid, need: steps[Math.floor(steps.length / 2)] };
  }
  const b = box(framed);
  const x = me.x + clampAbs(((b.x1 + b.x2) / 2 - me.x) * LEAN, LEAN_MAX_X);
  const y = myMid + clampAbs(((b.y1 + b.y2) / 2 - myMid) * LEAN, LEAN_MAX_Y);
  const halfW = Math.max(x - b.x1, b.x2 - x) + PAD_X;
  const halfH = Math.max(y - b.y1 + PAD_TOP, b.y2 - y + PAD_BOTTOM);
  return { x, y, need: Math.min(VIEW_W / (2 * halfW), VIEW_H / (2 * halfH)) };
}

/** Spectating: frame everyone (or the stage if nobody is alive). */
function frameAll(fighters: CamFighter[], st: Stage): CamWant {
  const pts = fighters.length ? fighters : [{ x: st.centerX, y: st.platforms[0].y }];
  const b = box(pts);
  const w = b.x2 - b.x1 + 2 * PAD_X;
  const h = b.y2 - b.y1 + PAD_TOP + PAD_BOTTOM;
  return { x: (b.x1 + b.x2) / 2, y: (b.y1 - PAD_TOP + b.y2 + PAD_BOTTOM) / 2, need: Math.min(VIEW_W / w, VIEW_H / h) };
}

function box(pts: CamFighter[]) {
  return {
    x1: Math.min(...pts.map((f) => f.x)),
    x2: Math.max(...pts.map((f) => f.x)),
    y1: Math.min(...pts.map((f) => f.y - PLAYER_H)),
    y2: Math.max(...pts.map((f) => f.y)),
  };
}

function nearest(fighters: CamFighter[], me: CamFighter) {
  let best: CamFighter | null = null;
  for (const f of fighters) if (f !== me && (!best || Math.abs(f.x - me.x) < Math.abs(best.x - me.x))) best = f;
  return best;
}

/** Slide the view only as far as keeps you inside it. */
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

/**
 * Critically damped ease towards a target ("SmoothDamp", Game Programming Gems 4): frame-rate independent,
 * starts and stops without a velocity step, never overshoots. Returns [value, velocity].
 */
export function smoothDamp(cur: number, target: number, vel: number, time: number, dt: number): [number, number] {
  const omega = 2 / time;
  const x = omega * dt;
  const decay = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  const change = cur - target;
  const temp = (vel + omega * change) * dt;
  const out = target + (change + temp) * decay;
  if (target - cur > 0 === out > target) return [target, 0];
  return [out, (vel - omega * temp) * decay];
}

/** Zoom steps with dwell, deadzone follow and damped easing. One per client: it's your camera. */
export class CameraRig {
  cur: CamTarget | null = null;
  /** Index into zoomSteps (0 = widest). */
  step = 0;
  private pendingDir = 0;
  private pendingS = 0;
  private anchor = { x: 0, y: 0 };
  private vel = { x: 0, y: 0, z: 0 };

  /** Jump straight to the target (new match / new stage). */
  reset() {
    this.cur = null;
  }

  /** `hold` freezes the zoom step (you're in hit-stun). `crowd` widens the zoom floor (CROWD_PLAYERS or more in the match). `me` is re-checked against the eased view, so you stay in shot. */
  update(want: CamWant, dt: number, st: Stage, screenScale: number, me?: CamFighter, hold = false, crowd = false): CamTarget {
    const steps = zoomSteps(st, screenScale, crowd);
    if (!this.cur) {
      this.step = fitStep(steps, want.need);
      this.pendingDir = 0;
      this.anchor = { x: want.x, y: want.y };
      this.vel = { x: 0, y: 0, z: 0 };
      return (this.cur = clampToStage(keepInShot({ x: want.x, y: want.y, zoom: steps[this.step] }, me), st));
    }
    this.pickStep(steps, want.need, dt, hold);
    const dzY = me && !me.grounded ? DEADZONE_Y_AIR : DEADZONE_Y_GROUND;
    this.anchor.x = follow(this.anchor.x, want.x, DEADZONE_X);
    this.anchor.y = follow(this.anchor.y, want.y, dzY);
    const c = this.cur;
    const [x, vx] = smoothDamp(c.x, this.anchor.x, this.vel.x, PAN_EASE_S, dt);
    const [y, vy] = smoothDamp(c.y, this.anchor.y, this.vel.y, PAN_EASE_Y_S, dt);
    const [lz, vz] = smoothDamp(Math.log(c.zoom), Math.log(steps[this.step]), this.vel.z, ZOOM_EASE_S, dt);
    this.vel = { x: vx, y: vy, z: vz };
    return (this.cur = clampToStage(keepInShot({ x, y, zoom: Math.exp(lz) }, me), st));
  }

  /** Step out after STEP_OUT_S of needing a wider step; in after STEP_IN_S of a closer one fitting with slack. */
  private pickStep(steps: number[], need: number, dt: number, hold: boolean) {
    const out = fitStep(steps, need);
    const into = fitStep(steps, need / (1 + STEP_IN_SLACK));
    const want = out < this.step ? out : into > this.step ? into : this.step;
    const dir = Math.sign(want - this.step);
    if (hold || dir === 0) {
      this.pendingDir = 0;
      this.pendingS = 0;
      return;
    }
    if (dir !== this.pendingDir) {
      this.pendingDir = dir;
      this.pendingS = 0;
    }
    this.pendingS += dt;
    if (this.pendingS >= (dir < 0 ? STEP_OUT_S : STEP_IN_S)) {
      this.step = want;
      this.pendingDir = 0;
      this.pendingS = 0;
    }
  }
}

/** Kick spring rate (rad/s): the peak lands ~1/KICK_OMEGA s after the impulse and it settles within ~0.2 s. */
export const KICK_OMEGA = 28;
/** Largest kick offset (screen px). */
export const KICK_MAX_PX = 16;

/** Directional camera kick: an impulse along a direction that springs straight back (critically damped). Screen px. */
export class CamKick {
  x = 0;
  y = 0;
  private vx = 0;
  private vy = 0;

  /** Kick the view `px` screen px (at the peak) along (dx, dy). */
  hit(dx: number, dy: number, px: number) {
    const l = Math.hypot(dx, dy) || 1;
    const v = Math.min(px, KICK_MAX_PX) * KICK_OMEGA * Math.E;
    this.vx += (dx / l) * v;
    this.vy += (dy / l) * v;
    const sp = Math.hypot(this.vx, this.vy);
    const cap = KICK_MAX_PX * KICK_OMEGA * Math.E;
    if (sp > cap) {
      this.vx *= cap / sp;
      this.vy *= cap / sp;
    }
  }

  /** Advance by dt using the exact spring solution, so it looks the same at any frame rate. */
  update(dt: number) {
    const w = KICK_OMEGA;
    const e = Math.exp(-w * dt);
    const ax = this.vx + w * this.x;
    const ay = this.vy + w * this.y;
    this.x = (this.x + ax * dt) * e;
    this.y = (this.y + ay * dt) * e;
    this.vx = (this.vx - w * ax * dt) * e;
    this.vy = (this.vy - w * ay * dt) * e;
  }
}

/** Move `anchor` only as far as keeps `target` within `dz` of it. */
function follow(anchor: number, target: number, dz: number) {
  return target > anchor + dz ? target - dz : target < anchor - dz ? target + dz : anchor;
}

function clampAbs(v: number, m: number) {
  return Math.max(-m, Math.min(m, v));
}

function clamp(v: number, lo: number, hi: number) {
  return lo > hi ? (lo + hi) / 2 : Math.max(lo, Math.min(hi, v));
}
