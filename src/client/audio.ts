// Combat sound engine. Blade clashes, heavy steel and swings are real CC0 recordings (public/sfx, credits in CREDITS.md),
// pitched per cue and layered with synthesised weight: a low thump and an inharmonic metal ring tail.
// Hits, footwork and the rest stay synthesised, and every sampled cue falls back to synthesis until its files load.
// Hard-light flavour is a faint top layer at most.
// Owns volume/mute (saved in localStorage); what plays is decided in audioMix.ts.
import { ComboPitch, Cue, CueId, VoiceLimiter } from './audioMix';

const VOLUME_KEY = 'af.volume';
const MUTE_KEY = 'af.muted';
const DEFAULT_VOLUME = 0.6;
/** Master level at slider 1.0; the compressor catches pile-ups. */
const MASTER_PEAK = 0.8;
/** Random pitch spread per play (± fraction) so repeated hits don't sound identical. */
const PITCH_SPREAD = 0.06;
/** Random loudness spread per play (fraction below full) so repeats don't sound robotic. */
const GAIN_SPREAD = 0.15;
const NOISE_SECONDS = 1;
/** Loudness of the heavy clash set relative to the light one: the recordings are quieter, so they get a boost. */
const HEAVY_BOOST = 1.5;
/** Recorded clips live in public/sfx as <name>1.ogg .. <name><count>.ogg. */
const SAMPLE_SETS: Record<string, number> = { clash: 10, swing: 10, heavy: 8 };
const SAMPLE_BASE = '/sfx/';

type Osc = OscillatorType;

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let noiseBuf: AudioBuffer | null = null;
const samples = new Map<string, AudioBuffer[]>();
const limiter = new VoiceLimiter();
const combos = new ComboPitch();
let volume = readVolume();
let muted = readMuted();

function readVolume(): number {
  try {
    const v = parseFloat(localStorage.getItem(VOLUME_KEY) ?? '');
    return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : DEFAULT_VOLUME;
  } catch {
    return DEFAULT_VOLUME;
  }
}
function readMuted(): boolean {
  try {
    return localStorage.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
}

export function getVolume(): number {
  return volume;
}
export function isMuted(): boolean {
  return muted;
}
export function setVolume(v: number) {
  volume = Math.min(1, Math.max(0, v));
  try {
    localStorage.setItem(VOLUME_KEY, String(volume));
  } catch {
    /* storage blocked: the setting just won't persist */
  }
  applyMaster();
}
export function setMuted(m: boolean) {
  muted = m;
  try {
    localStorage.setItem(MUTE_KEY, m ? '1' : '0');
  } catch {
    /* storage blocked */
  }
  applyMaster();
}
function applyMaster() {
  if (master) master.gain.value = muted ? 0 : volume * volume * MASTER_PEAK; // squared: slider feels even
}

/** Browsers only allow audio after a user gesture, so build the graph on the first key or click. */
export function unlockAudio() {
  if (ctx) {
    if (ctx.state === 'suspended') void ctx.resume();
    return;
  }
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return;
  ctx = new Ctor();
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -14;
  comp.ratio.value = 6;
  master = ctx.createGain();
  master.connect(comp).connect(ctx.destination);
  applyMaster();
  noiseBuf = ctx.createBuffer(1, ctx.sampleRate * NOISE_SECONDS, ctx.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  void loadSamples(ctx);
}

/** Fetches and decodes every clip; a clip that fails just leaves that cue on its synthesised version. */
async function loadSamples(c: AudioContext) {
  for (const [name, count] of Object.entries(SAMPLE_SETS)) {
    const bufs: AudioBuffer[] = [];
    for (let i = 1; i <= count; i++) {
      try {
        const res = await fetch(`${SAMPLE_BASE}${name}${i}.ogg`);
        bufs.push(await c.decodeAudioData(await res.arrayBuffer()));
      } catch {
        /* missing or undecodable clip: skipped */
      }
    }
    if (bufs.length) samples.set(name, bufs);
  }
}

interface Voice {
  out: GainNode;
  pitch: number;
}

/** Oscillator with a pitch glide f0 -> f1 and an exponential decay; delay is seconds after the cue start. */
function tone(v: Voice, type: Osc, f0: number, f1: number, dur: number, gain: number, delay = 0) {
  if (!ctx) return;
  const t = ctx.currentTime + delay;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f0 * v.pitch, t);
  o.frequency.exponentialRampToValueAtTime(Math.max(20, f1 * v.pitch), t + dur);
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(v.out);
  o.start(t);
  o.stop(t + dur + 0.02);
}

/** Filtered noise burst with a filter sweep f0 -> f1. */
function noise(v: Voice, type: BiquadFilterType, f0: number, f1: number, dur: number, gain: number, delay = 0, q = 0.8) {
  if (!ctx || !noiseBuf) return;
  const t = ctx.currentTime + delay;
  const s = ctx.createBufferSource();
  s.buffer = noiseBuf;
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.Q.value = q;
  f.frequency.setValueAtTime(f0 * v.pitch, t);
  f.frequency.exponentialRampToValueAtTime(f1 * v.pitch, t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  s.connect(f).connect(g).connect(v.out);
  s.start(t, Math.random() * (NOISE_SECONDS - dur - 0.05));
  s.stop(t + dur + 0.02);
}

/** Free-free steel bar partials: inharmonic ratios are what make a struck blade ring instead of beep. */
const BAR_RATIOS = [1, 2.756, 5.404, 8.933];
const BAR_GAINS = [1, 0.55, 0.3, 0.16];
/** Each higher partial dies faster, like real steel (the top fizzes out first). */
const BAR_DECAY_FALL = 0.55;
/** Slight detune of the twin fundamental, which makes the ring shimmer. */
const BAR_BEAT = 1.0035;

/** A struck steel blade: inharmonic partials with a long decay (seconds, of the fundamental). */
function ring(v: Voice, f: number, decay: number, gain: number, delay = 0) {
  BAR_RATIOS.forEach((r, i) => {
    const dur = decay / (1 + i * BAR_DECAY_FALL * 2);
    tone(v, 'sine', f * r, f * r, dur, gain * BAR_GAINS[i], delay);
    if (i === 0) tone(v, 'sine', f * r * BAR_BEAT, f * r * BAR_BEAT, dur * 0.8, gain * 0.5, delay);
  });
}

/** Air whoosh: band-passed noise that swells to a peak (seconds) and falls away, sweeping f0 -> f1. */
function whoosh(v: Voice, f0: number, f1: number, dur: number, gain: number, peak: number, q = 1.2, delay = 0) {
  if (!ctx || !noiseBuf) return;
  const t = ctx.currentTime + delay;
  const s = ctx.createBufferSource();
  s.buffer = noiseBuf;
  const f = ctx.createBiquadFilter();
  f.type = 'bandpass';
  f.Q.value = q;
  f.frequency.setValueAtTime(f0, t);
  f.frequency.exponentialRampToValueAtTime(f1, t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(gain, t + peak);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  s.connect(f).connect(g).connect(v.out);
  s.start(t, Math.random() * (NOISE_SECONDS - dur - 0.05));
  s.stop(t + dur + 0.02);
}

/** Plays a random recorded clip of a set at a pitch ratio, low-passed so lower rates lose their hiss. Returns false when none loaded. */
function sample(v: Voice, name: string, rate: number, gain: number, lowpass = 9000, delay = 0): boolean {
  const set = samples.get(name);
  if (!ctx || !set) return false;
  const t = ctx.currentTime + delay;
  const s = ctx.createBufferSource();
  s.buffer = set[Math.floor(Math.random() * set.length)];
  s.playbackRate.value = rate * v.pitch;
  const f = ctx.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.value = lowpass;
  const g = ctx.createGain();
  g.gain.value = gain;
  s.connect(f).connect(g).connect(v.out);
  s.start(t);
  return true;
}

/** Steel-on-steel contact: a recorded clash (heavy = the mace/sword set; rate < 1 = bigger blades), or the synthesised click and scrape. */
function steelStrike(v: Voice, gain: number, rate = 1, delay = 0, heavy = false) {
  if (heavy && sample(v, 'heavy', rate, 0.9 * gain * HEAVY_BOOST, 9000, delay)) return;
  if (sample(v, 'clash', rate, 0.9 * gain, 9000, delay)) return;
  noise(v, 'highpass', 5000, 4000, 0.012, 0.8 * gain);
  noise(v, 'bandpass', 2500, 7500, 0.07, 0.55 * gain, 0, 3);
  noise(v, 'bandpass', 4800, 3000, 0.05, 0.3 * gain, 0.01, 5);
  // Deflections are raw and gritty, not clean: a gated grind rides under the ring.
  for (let i = 0; i < 4; i++) noise(v, 'bandpass', 3200 + i * 500, 2400, 0.025, 0.22 * gain, 0.015 + i * 0.03, 2);
}

/** Blade through a body: a wet-sounding slice over a low thud. */
function cut(v: Voice, gain: number, thudHz: number, thudDur: number) {
  noise(v, 'highpass', 4500, 3500, 0.015, 0.4 * gain);
  noise(v, 'bandpass', 2200, 600, 0.08, 0.75 * gain, 0, 1);
  tone(v, 'sine', thudHz, thudHz * 0.4, thudDur, 0.8 * gain);
}

// Steel and flesh first; the hard-light flavour is only ever a faint, short sine on top.
const RECIPES: Record<CueId, (v: Voice) => void> = {
  lightHit: (v) => {
    cut(v, 1, 150, 0.09);
    tone(v, 'sine', 3300, 3300, 0.05, 0.03);
  },
  heavyHit: (v) => {
    cut(v, 1.2, 100, 0.24);
    noise(v, 'lowpass', 1800, 250, 0.2, 0.6);
    tone(v, 'sine', 2400, 2400, 0.08, 0.04);
  },
  // Riposte: a heavy cut with a steel ring on the end, the payoff of a perfect parry.
  riposteHit: (v) => {
    cut(v, 1.2, 100, 0.26);
    noise(v, 'lowpass', 1800, 250, 0.2, 0.6);
    steelStrike(v, 0.8, 0.9, 0, true);
    ring(v, 1500, 0.3, 0.2);
  },
  // Block: blade on a guard, damped, short so it reads as "absorbed".
  block: (v) => {
    steelStrike(v, 0.7, 0.85, 0, true);
    ring(v, 640, 0.14, 0.3);
    tone(v, 'sine', 140, 70, 0.09, 0.6);
  },
  // Clash: two blades meeting mid-swing, brighter and longer than a block.
  clash: (v) => {
    steelStrike(v, 1, 0.95, 0, true);
    ring(v, 1250, 0.5, 0.4);
    ring(v, 1810, 0.35, 0.18, 0.004);
    tone(v, 'sine', 160, 80, 0.07, 0.4);
  },
  // Parry: bright ring with a long decay, the "shing" of a deflection.
  parry: (v) => {
    steelStrike(v, 1, 1);
    ring(v, 1720, 0.75, 0.42);
    tone(v, 'sine', 180, 80, 0.06, 0.4);
  },
  // Perfect parry: the same steel, bigger and longer, with a faint hard-light shimmer above.
  perfectParry: (v) => {
    steelStrike(v, 1.1, 1, 0, true);
    steelStrike(v, 0.8, 0.72, 0.012, true);
    ring(v, 1720, 1.2, 0.5);
    ring(v, 2290, 0.9, 0.25, 0.006);
    tone(v, 'sine', 100, 45, 0.2, 0.8);
    tone(v, 'sine', 5200, 5200, 0.4, 0.04, 0.02);
  },
  // Guard break: a big clang, then the shield shattering.
  guardBreak: (v) => {
    steelStrike(v, 1.2, 0.8, 0, true);
    steelStrike(v, 0.8, 0.65, 0.015, true);
    ring(v, 880, 0.9, 0.5);
    ring(v, 1470, 0.6, 0.25, 0.01);
    for (let i = 0; i < 3; i++) noise(v, 'bandpass', 6500 - i * 800, 3500, 0.06, 0.3, 0.06 + i * 0.07, 4);
    tone(v, 'sine', 100, 35, 0.4, 0.85);
  },
  // Burst-out: sub boom with a noise shockwave sweeping outward.
  burst: (v) => {
    tone(v, 'sine', 95, 28, 0.5, 1);
    noise(v, 'bandpass', 250, 3200, 0.4, 0.6, 0, 1.2);
  },
  // KO: heavy cut, a deep boom and a low steel toll.
  ko: (v) => {
    cut(v, 1.3, 90, 0.4);
    steelStrike(v, 0.7, 0.7, 0, true);
    tone(v, 'sine', 130, 30, 0.6, 1);
    noise(v, 'lowpass', 2600, 200, 0.5, 0.55);
    ring(v, 480, 0.8, 0.28, 0.02);
  },
  // Swings: a whoosh that peaks as the hitbox opens. Heavier swings are lower, longer and slower to build.
  swing: (v) => {
    if (!sample(v, 'swing', 1.15, 0.8, 7000)) whoosh(v, 900, 3400, 0.13, 0.5, 0.05);
  },
  heavySwing: (v) => {
    if (!sample(v, 'swing', 0.8, 1, 5000)) whoosh(v, 350, 1900, 0.28, 0.75, 0.12);
    whoosh(v, 120, 500, 0.28, 0.35, 0.12, 0.8);
  },
  dash: (v) => {
    whoosh(v, 3200, 800, 0.17, 0.4, 0.03, 0.9);
    tone(v, 'sine', 120, 70, 0.06, 0.3);
  },
  jump: (v) => {
    tone(v, 'sine', 170, 250, 0.05, 0.3);
    whoosh(v, 500, 1200, 0.07, 0.25, 0.02);
  },
  landSoft: (v) => {
    tone(v, 'sine', 200, 110, 0.06, 0.4);
    noise(v, 'bandpass', 2400, 1200, 0.05, 0.3, 0, 2);
  },
  step: (v) => {
    tone(v, 'sine', 95, 60, 0.05, 0.35);
    noise(v, 'lowpass', 800, 250, 0.04, 0.25);
  },
  stepSoft: (v) => {
    tone(v, 'sine', 180, 120, 0.04, 0.2);
    noise(v, 'bandpass', 2600, 1500, 0.035, 0.22, 0, 2);
  },
  bodyFloor: (v) => {
    tone(v, 'sine', 80, 30, 0.3, 1);
    noise(v, 'lowpass', 1400, 200, 0.18, 0.7);
  },
  bodyWall: (v) => {
    tone(v, 'sine', 120, 50, 0.16, 0.8);
    noise(v, 'lowpass', 1800, 300, 0.1, 0.5);
  },
  // Blade dragging on the stage: a short rough scrape with a spark tick.
  scrape: (v) => {
    noise(v, 'bandpass', 3000, 6500, 0.1, 0.35, 0, 3);
    noise(v, 'highpass', 6500, 5000, 0.015, 0.3, 0.02);
  },
  doubleJump: (v) => whoosh(v, 1400, 3800, 0.11, 0.35, 0.03, 1.6),
  land: (v) => {
    tone(v, 'sine', 120, 60, 0.09, 0.55);
    noise(v, 'lowpass', 1000, 300, 0.07, 0.4);
  },
  // Combo enders: the heavy cut, then one accent that sounds like the job. Kept short so a chain stays readable.
  // Safe push: a clean steel ring, the "done, you're clear" ping.
  enderPush: (v) => {
    cut(v, 1.1, 120, 0.14);
    ring(v, 2350, 0.3, 0.22);
  },
  // Kill move: a deep boom under the cut and a low toll, a smaller cousin of the KO.
  enderKill: (v) => {
    cut(v, 1.3, 90, 0.3);
    tone(v, 'sine', 110, 40, 0.45, 0.9);
    ring(v, 520, 0.6, 0.24, 0.015);
  },
  // Launcher: a rising whoosh after the cut, the foe going up.
  enderLaunch: (v) => {
    cut(v, 1.1, 120, 0.14);
    whoosh(v, 400, 3600, 0.3, 0.45, 0.2, 1.4, 0.02);
  },
  // Floor splat: a falling whoosh into a floor-shaking thud.
  enderSplat: (v) => {
    cut(v, 1.2, 100, 0.2);
    whoosh(v, 2600, 300, 0.14, 0.4, 0.03, 1.2);
    tone(v, 'sine', 70, 28, 0.35, 1, 0.06);
  },
  // Guard crush: a heavy clang with a crack, the guard giving way.
  enderCrush: (v) => {
    steelStrike(v, 1.1, 0.75, 0, true);
    ring(v, 760, 0.4, 0.3);
    noise(v, 'bandpass', 5200, 2600, 0.07, 0.35, 0.03, 4);
    tone(v, 'sine', 120, 50, 0.18, 0.7);
  },
  // Side switch: a whoosh that passes over and drops in pitch, the foe flying past you.
  enderSwitch: (v) => {
    cut(v, 1.1, 120, 0.14);
    whoosh(v, 3200, 700, 0.26, 0.45, 0.12, 1.2, 0.02);
  },
  // Crowd clear: a wide noise shockwave sweeping out, like a small burst.
  enderCrowd: (v) => {
    cut(v, 1.1, 110, 0.16);
    noise(v, 'bandpass', 300, 2800, 0.3, 0.45, 0.02, 1.2);
  },
  // Feint: a short bright glint that is snatched away, the fake-out.
  feint: (v) => {
    ring(v, 2900, 0.22, 0.2);
    whoosh(v, 3600, 900, 0.1, 0.3, 0.02);
  },
};

/** Plays a cue if audio is unlocked, unmuted and the voice budget allows it. */
export function playCue(cue: Cue) {
  if (!ctx || !master || muted || volume <= 0 || ctx.state !== 'running') return;
  if (!limiter.admit(cue, ctx.currentTime)) return;
  const out = ctx.createGain();
  out.gain.value = cue.gain * (1 - Math.random() * GAIN_SPREAD);
  out.connect(master);
  const chain = cue.by !== undefined ? combos.hit(cue.by, ctx.currentTime) : 1;
  const pitch = chain * (1 + (Math.random() * 2 - 1) * PITCH_SPREAD);
  RECIPES[cue.id]({ out, pitch });
  setTimeout(() => out.disconnect(), 1500);
}
