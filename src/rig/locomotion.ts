/**
 * Locomotion state: turns raw body physics into a small set of smoothed, purposeful animation
 * parameters (speed, stride phase, lean, skid, turn, air, landing, flip...). One continuous
 * procedural clip reads these, so movement never crossfades between separate loops and never
 * snaps. Framework-free and fighter-agnostic: any fighter's movement poses can read it.
 *
 * Rules (Ethan): no jiggle, no purposeless wobble. Every channel is a critically damped
 * follower (settles without bouncing) or an explicit eased timer. Animation never gates input:
 * the game moves the body, this only reacts.
 *
 * Usage (per fighter, every tick, after physics):
 *   loco.update({ vx, vy, grounded, facing, inputDir, dt, scale });
 *   rig.tick(dt, { vx: vx * facing, vy, loco: loco.state });
 * Call loco.airJump() on a double jump and loco.squat = true during jump-squat frames.
 */

export interface LocoTuning {
  /** Ground run speed, px/s at scale 1 (the body's real top speed). */
  runSpeed: number;
  /** Half-stride amplitude in rig units at a crawl and at full run. */
  stride: [number, number];
  /** Fraction of a stride cycle each foot is planted, at a crawl and at full run (lower = more flight). */
  stance: [number, number];
  /** Jump take-off speed, px/s, used to normalise vy for the air poses. */
  jumpV: number;
}

export interface LocoInput {
  /** Body velocity, px/s, screen space (+x right, +y down). */
  vx: number;
  vy: number;
  grounded: boolean;
  facing: 1 | -1;
  /** Held horizontal input in screen space, -1..1. */
  inputDir: number;
  dt: number;
  /** Render scale of the rig (px per rig unit); keeps feet locked to the floor. */
  scale: number;
  /** True while fast-falling. */
  fastFall?: boolean;
}

export interface LocoState {
  grounded: boolean;
  /** Smoothed forward speed / runSpeed, signed relative to facing (negative = sliding backwards). */
  move: number;
  /** |move|, clamped 0..1.6 (dash exits run above 1). */
  speed: number;
  /** Stride phase 0..1, advanced by distance travelled so planted feet don't skate. */
  phase: number;
  /** Current half-stride amplitude and stance fraction (rig units / cycle fraction). */
  stride: number;
  stance: number;
  /** Smoothed forward acceleration, -1..1 (run-start lean). */
  accel: number;
  /** Stop skid: moving forward fast with no forward input, 0..1. */
  brake: number;
  /** Pivot skid: turned around while still sliding the old way, 0..1. */
  pivot: number;
  /** Turn-around progress after a facing flip, 1 at the flip, eases to 0. */
  turn: number;
  /** 0 grounded .. 1 airborne (smoothed). */
  air: number;
  /** Vertical speed, px/s (raw). */
  vy: number;
  /** vy normalised by jumpV, +1 rising at take-off speed, -1 falling as fast. */
  rise: number;
  /** Take-off push, 1 on leaving the ground, eases to 0 over ~0.16 s. */
  takeoff: number;
  /** Landing absorb, rises from 0 to a peak (scaled by impact) then settles. */
  land: number;
  /** Jump-squat crouch, 0..1. */
  squat: number;
  /** Double-jump somersault progress 0..1 (0 = none). */
  flip: number;
  /** Air drift relative to facing, -1..1 (smoothed). */
  drift: number;
  /** Fast-fall dive, 0..1. */
  fastFall: number;
  /** Sword carry: 0 = blade in guard, 1 = carried back for the run. Slower than speed so the blade never whips. */
  carry: number;
}

/** Exact critically damped step: follows `target`, never oscillates, stable at any dt. */
export function follow(s: { x: number; v: number }, target: number, w: number, dt: number) {
  const y = s.x - target;
  const j = (s.v + w * y) * dt;
  const e = Math.exp(-w * dt);
  s.x = target + (y + j) * e;
  s.v = (s.v - w * j) * e;
}

const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
const lerp = (a: number, b: number, u: number) => a + (b - a) * u;

export const TURN_TIME = 0.13;
export const FLIP_TIME = 0.34;
export const TAKEOFF_TIME = 0.16;

export class Locomotion {
  state: LocoState;
  /** Set true by the game during jump-squat frames. */
  squat = false;
  private ch = {
    move: { x: 0, v: 0 },
    accel: { x: 0, v: 0 },
    brake: { x: 0, v: 0 },
    pivot: { x: 0, v: 0 },
    air: { x: 0, v: 0 },
    land: { x: 0, v: 0 },
    squat: { x: 0, v: 0 },
    drift: { x: 0, v: 0 },
    fast: { x: 0, v: 0 },
    carry: { x: 0, v: 0 },
  };
  private facing: 1 | -1 | 0 = 0;
  private wasGrounded = true;
  private lastVy = 0;
  private turnT = 1;
  private flipT = 1;
  private takeoffT = 1;
  private stillT = 0;
  private lastMove = 0;
  private rise = 0;

  constructor(public tune: LocoTuning) {
    this.state = {
      grounded: true, move: 0, speed: 0, phase: 0, stride: tune.stride[0], stance: tune.stance[0], accel: 0, brake: 0, pivot: 0,
      turn: 0, air: 0, vy: 0, rise: 0, takeoff: 0, land: 0, squat: 0, flip: 0, drift: 0, fastFall: 0, carry: 0,
    };
  }

  /** Start the double-jump somersault. */
  airJump() {
    this.flipT = 0;
    this.takeoffT = 0;
  }

  /** Snap to a state (respawn, teleport): no smoothing from the old one. */
  reset(facing: 1 | -1, grounded = true) {
    for (const c of Object.values(this.ch)) { c.x = 0; c.v = 0; }
    this.ch.air.x = grounded ? 0 : 1;
    this.facing = facing;
    this.turnT = this.flipT = this.takeoffT = 1;
    this.state.phase = 0;
  }

  update(i: LocoInput): LocoState {
    const st = this.state;
    const T = this.tune;
    const dt = Math.max(0, i.dt);
    const ch = this.ch;
    if (dt === 0) return st;

    // facing flip -> turn-around
    if (this.facing !== 0 && i.facing !== this.facing) this.turnT = 0;
    this.facing = i.facing;
    this.turnT = Math.min(1, this.turnT + dt / TURN_TIME);

    const vxRel = i.vx * i.facing;
    const moveT = clamp(vxRel / T.runSpeed, -1.6, 1.6);
    follow(ch.move, moveT, 26, dt);
    const move = ch.move.x;
    const speed = Math.min(1.6, Math.abs(move));

    // acceleration from the smoothed speed (not raw velocity, so hits/pushes don't spike it)
    const acc = (move - this.lastMove) / dt; // runSpeeds per second
    this.lastMove = move;
    const fwdIn = i.inputDir * i.facing;
    follow(ch.accel, i.grounded && fwdIn > 0 ? clamp(acc / 4, 0, 1) : 0, 16, dt);

    // skids: stop (no forward input, still fast) and pivot (turned, still sliding the old way)
    const brakeT = i.grounded && fwdIn <= 0 && vxRel > T.runSpeed * 0.35 ? clamp(vxRel / T.runSpeed, 0, 1) : 0;
    const pivotT = i.grounded && vxRel < -T.runSpeed * 0.15 ? clamp(-vxRel / T.runSpeed * 1.3, 0, 1) : 0;
    follow(ch.brake, brakeT, brakeT > ch.brake.x ? 30 : 16, dt);
    follow(ch.pivot, pivotT, pivotT > ch.pivot.x ? 34 : 18, dt);

    // air / take-off / landing
    if (this.wasGrounded && !i.grounded && i.vy < 0) this.takeoffT = 0;
    if (!this.wasGrounded && i.grounded) {
      const impact = clamp(this.lastVy / 1300, 0.25, 1);
      // impulse, not a jump-cut: the crouch builds over ~4 frames and settles in ~0.25 s
      ch.land.v = Math.max(ch.land.v, impact * 16 * Math.E);
      this.flipT = 1;
    }
    this.takeoffT = Math.min(1, this.takeoffT + dt / TAKEOFF_TIME);
    follow(ch.air, i.grounded ? 0 : 1, i.grounded ? 40 : 30, dt);
    follow(ch.land, 0, 16, dt);
    follow(ch.squat, this.squat ? 1 : 0, 45, dt);
    follow(ch.drift, i.grounded ? 0 : clamp(i.vx * i.facing / T.runSpeed, -1, 1), 12, dt);
    follow(ch.fast, !i.grounded && i.fastFall ? 1 : 0, 24, dt);
    if (!i.grounded) this.flipT = Math.min(1, this.flipT + dt / FLIP_TIME);
    // the air pose keeps its last vy while it fades out on landing (no snap to the apex pose)
    if (!i.grounded) this.rise = clamp(-i.vy / T.jumpV, -1.5, 1.2);
    // in the air a running jump keeps the blade carried back; a standing jump keeps it forward
    if (i.grounded) follow(ch.carry, speed > 0.3 ? 1 : 0, 13, dt);
    else follow(ch.carry, Math.abs(move) > 0.55 ? 1 : 0, 7, dt);

    // stride: phase advances with distance; reset to the guard-matching phase after standing still
    const u = clamp(speed, 0, 1);
    const A = lerp(T.stride[0], T.stride[1], u);
    const sf = lerp(T.stance[0], T.stance[1], u);
    // above top run speed (a dash exit, a knockback) the cadence holds at the top-speed run's and the
    // planted feet skid the extra distance, instead of the legs spinning up into a shuffle
    const vStep = Math.min(vxRel, T.runSpeed * 1.05);
    if (i.grounded && vStep > 0) st.phase = (st.phase + (vStep * dt / i.scale) * sf / (2 * A)) % 1;
    this.stillT = speed < 0.04 && i.grounded ? this.stillT + dt : 0;
    if (this.stillT > 0.15) st.phase = 0;

    this.wasGrounded = i.grounded;
    this.lastVy = i.vy;

    st.grounded = i.grounded;
    st.move = move;
    st.speed = speed;
    st.stride = A;
    st.stance = sf;
    st.accel = ch.accel.x;
    st.brake = clamp(ch.brake.x, 0, 1);
    st.pivot = clamp(ch.pivot.x, 0, 1);
    st.turn = 1 - smooth(this.turnT);
    st.air = clamp(ch.air.x, 0, 1);
    st.vy = i.vy;
    st.rise = this.rise;
    st.takeoff = 1 - smooth(this.takeoffT);
    st.land = clamp(ch.land.x, 0, 1.2);
    st.squat = clamp(ch.squat.x, 0, 1);
    st.flip = this.flipT < 1 ? this.flipT : 0;
    st.drift = ch.drift.x;
    st.fastFall = clamp(ch.fast.x, 0, 1);
    st.carry = clamp(ch.carry.x, 0, 1);
    return st;
  }
}

export function smooth(u: number) {
  const x = clamp(u, 0, 1);
  return x * x * (3 - 2 * x);
}

/** Stateless fallback when a caller passes only {vx, vy} (menus, old integrations). */
export function locoFromVelocity(vx: number, vy: number, tune: LocoTuning, t: number): LocoState {
  const speed = clamp(Math.abs(vx) / tune.runSpeed, 0, 1.6);
  const u = clamp(speed, 0, 1);
  const A = lerp(tune.stride[0], tune.stride[1], u);
  const sf = lerp(tune.stance[0], tune.stance[1], u);
  const grounded = vy === 0;
  return {
    grounded, move: Math.sign(vx) * speed, speed, phase: (t * Math.abs(vx) * sf / (2 * A)) % 1, stride: A, stance: sf,
    accel: 0, brake: 0, pivot: 0, turn: 0, air: grounded ? 0 : 1, vy, rise: clamp(-vy / tune.jumpV, -1.5, 1.2),
    takeoff: 0, land: 0, squat: 0, flip: 0, drift: 0, fastFall: 0, carry: grounded ? clamp(speed * 2, 0, 1) : 0,
  };
}

export interface StepGaitOptions {
  /** Longest half stride on top of an attack stance, rig units. */
  maxStride: number;
  /** Shortest planted share of a cycle; below it planted feet slide instead of the cadence rising. */
  minStance?: number;
  /** Foot lift at a light's top speed, rig units. */
  maxLift?: number;
  /** Legs to step: IK chain, foot bone, hip position relative to the pose root (rig units). Back leg is half a cycle behind. */
  legs: { ik: string; foot: string; hip: [number, number] }[];
  /** Hip-to-ankle reach the step may use (a little under the leg's full length, so the knee never locks). */
  reach: number;
}

/** The parts of a rig pose the step touches (structural, so this file stays framework-free). */
export interface StepPose {
  root?: { x?: number; y?: number };
  world?: Record<string, number>;
  ik?: Record<string, { x?: number; y?: number }>;
}

/**
 * Legs stepping under an attack swung on the move (lights keep part of the run speed), so the feet
 * don't skate. Fighter-agnostic: the attack clip poses the legs, this adds the stride on top.
 *
 * Cadence is the run's cadence at the same ground speed (from the same LocoTuning), never faster,
 * so a swing on the move steps at the rhythm the run had and never patters. The stride is the
 * run's stride capped at `maxStride` (attack stances are wider than a run), and the stance
 * fraction shrinks with it so planted feet still match the ground; past `minStance` the feet
 * slide the rest instead of the cadence rising. The phase is handed over from and back to the
 * Locomotion phase, so run -> swing -> run is one unbroken stride cycle.
 */
export class StepGait {
  /** Stride phase 0..1 for the front leg (back leg is +0.5); same convention as the run. */
  phase = 0;
  /** How much the stepping shows, 0..1 (critically damped, follows ground speed). */
  w = 0;
  /** Half stride (rig units), stance fraction and foot lift of the current step. */
  A = 0;
  stance = 0.5;
  lift = 0;
  private wc = { x: 0, v: 0 };
  private uc = { x: 0, v: 0 };
  private wasActive = false;

  constructor(public tune: LocoTuning, public opt: StepGaitOptions) {}

  /**
   * @param v ground speed along facing, px/s (negative = backing off)
   * @param active a stepping attack is playing on the ground
   * @param loco the fighter's Locomotion state: its phase is taken on entry and kept in step while active
   */
  update(v: number, dt: number, scale: number, active: boolean, loco?: LocoState) {
    if (dt <= 0) return this;
    const T = this.tune;
    const sp = Math.abs(v);
    const wT = active ? clamp((sp - 30) / 150, 0, 1) : 0;
    if (active && !this.wasActive && loco) {
      // swung out of a run: carry on the run's stride cycle at full weight, so the clip crossfade
      // goes straight from the running legs into the stepping ones (no stop-start in between)
      this.phase = loco.phase;
      if (loco.grounded && loco.speed > 0.2) { this.wc.x = Math.max(this.wc.x, wT); this.uc.x = Math.max(this.uc.x, clamp(sp / T.runSpeed, 0, 1)); }
    }
    this.wasActive = active;
    const uT = clamp(sp / T.runSpeed, 0, 1);
    follow(this.uc, active ? uT : 0, 18, dt);
    const u = clamp(this.uc.x, 0, 1);
    const Arun = lerp(T.stride[0], T.stride[1], u);
    const sfRun = lerp(T.stance[0], T.stance[1], u);
    this.A = Math.min(Arun, this.opt.maxStride);
    this.stance = clamp(sfRun * (this.A / Arun), this.opt.minStance ?? 0.28, 0.75);
    if (active) {
      // run cadence at this speed, in cycles per second; capped at the top-speed run's cadence
      const cad = (Math.min(sp, T.runSpeed) / scale) * sfRun / (2 * Arun);
      this.phase = (((this.phase + Math.sign(v) * cad * dt) % 1) + 1) % 1;
      if (loco) loco.phase = this.phase;
    }
    // fades in over ~5 frames from a run, and out as the swing slows or ends; no step below a drift
    follow(this.wc, wT, 22, dt);
    this.w = clamp(this.wc.x, 0, 1);
    this.lift = lerp(5, this.opt.maxLift ?? 14, u) * Math.min(1, this.A / 20);
    return this;
  }

  /** Stride offset for one foot at phase q: planted for `stance` of the cycle, then a smooth swing. */
  foot(q: number) {
    const A = this.A;
    const sf = this.stance;
    if (q < sf) return { x: A - 2 * A * (q / sf), y: 0, rot: 0 };
    const s = (q - sf) / (1 - sf);
    const e = s * s * (3 - 2 * s);
    return { x: -A + 2 * A * e, y: -this.lift * Math.sin(Math.PI * s), rot: -18 * Math.sin(Math.PI * s) };
  }

  /** The pose with the step added to each leg (feet only; the attack's body and blade are untouched). */
  apply<P extends StepPose>(pose: P): P {
    const w = this.w;
    if (w < 0.01) return pose;
    const ik = { ...pose.ik };
    const world = { ...pose.world };
    const rx = pose.root?.x ?? 0;
    const ry = pose.root?.y ?? 0;
    this.opt.legs.forEach((leg, i) => {
      const tg = ik[leg.ik];
      if (!tg || tg.x === undefined || tg.y === undefined) return;
      const f = this.foot((this.phase + i * 0.5) % 1);
      const y = tg.y + f.y * w;
      // keep the stepping foot inside the leg's reach: in a wide attack stance the step shortens there
      // rather than straightening the knee (exact for most of the room, then eases into the limit)
      const dy = y - (ry + leg.hip[1]);
      const R = Math.sqrt(Math.max(0, this.opt.reach * this.opt.reach - dy * dy));
      const hx = rx + leg.hip[0];
      const room = f.x >= 0 ? hx + R - tg.x : tg.x - (hx - R);
      const d = f.x * w;
      const x = tg.x + (room > 0.5 ? kneeLimit(d, room) : 0);
      ik[leg.ik] = { ...tg, x, y };
      if (world[leg.foot] !== undefined) world[leg.foot] = world[leg.foot] + f.rot * w;
    });
    return { ...pose, ik, world };
  }
}

/** Identity for |d| up to 60% of `room`, then eases (C1) towards `room` without reaching past it. */
function kneeLimit(d: number, room: number) {
  const a = Math.abs(d);
  const k = 0.6 * room;
  if (a <= k) return d;
  const r = room - k;
  return Math.sign(d) * (k + r * Math.tanh((a - k) / r));
}
