// Combat sound engine: every sound is synthesised live with WebAudio (no files, no downloads).
// Each cue layers a low body, a noise transient and a tonal "hard-light" ring so hits read as
// energy blades, not beeps. Owns volume/mute (saved in localStorage); what plays is decided in audioMix.ts.
import { Cue, CueId, VoiceLimiter } from './audioMix';

const VOLUME_KEY = 'af.volume';
const MUTE_KEY = 'af.muted';
const DEFAULT_VOLUME = 0.6;
/** Master level at slider 1.0; the compressor catches pile-ups. */
const MASTER_PEAK = 0.8;
/** Random pitch spread per play (± fraction) so repeated hits don't sound identical. */
const PITCH_SPREAD = 0.04;
const NOISE_SECONDS = 1;

type Osc = OscillatorType;

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let noiseBuf: AudioBuffer | null = null;
const limiter = new VoiceLimiter();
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
  f.frequency.setValueAtTime(f0, t);
  f.frequency.exponentialRampToValueAtTime(f1, t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  s.connect(f).connect(g).connect(v.out);
  s.start(t, Math.random() * (NOISE_SECONDS - dur - 0.05));
  s.stop(t + dur + 0.02);
}

const RECIPES: Record<CueId, (v: Voice) => void> = {
  // Light hit: bright snap over a short thump.
  lightHit: (v) => {
    noise(v, 'highpass', 4000, 2500, 0.05, 0.5);
    tone(v, 'sine', 220, 70, 0.09, 0.7);
    tone(v, 'sawtooth', 1400, 600, 0.04, 0.18);
  },
  // Heavy hit: deep body, crack and a falling blade tone.
  heavyHit: (v) => {
    tone(v, 'sine', 130, 38, 0.25, 0.95);
    noise(v, 'lowpass', 2200, 300, 0.16, 0.7);
    noise(v, 'highpass', 3000, 1800, 0.05, 0.4);
    tone(v, 'sawtooth', 520, 90, 0.12, 0.3);
  },
  // Block: dull metallic clank, short so it reads as "absorbed".
  block: (v) => {
    tone(v, 'square', 740, 700, 0.07, 0.16);
    tone(v, 'square', 1110, 1050, 0.06, 0.1);
    noise(v, 'bandpass', 1800, 900, 0.08, 0.35, 0, 2);
    tone(v, 'sine', 150, 80, 0.08, 0.5);
  },
  // Parry: clean ring of two inharmonic partials, the "ting" of blades meeting.
  parry: (v) => {
    tone(v, 'sine', 1760, 1740, 0.28, 0.4);
    tone(v, 'sine', 2637, 2600, 0.2, 0.25);
    noise(v, 'highpass', 5000, 4000, 0.04, 0.4);
    tone(v, 'sine', 200, 90, 0.07, 0.4);
  },
  // Perfect parry: the ring plus a rising hard-light sweep, shimmer tail and a sub hit.
  perfectParry: (v) => {
    tone(v, 'sine', 1760, 1740, 0.45, 0.45);
    tone(v, 'sine', 2637, 2600, 0.4, 0.3);
    tone(v, 'sine', 3520, 3500, 0.5, 0.2, 0.02);
    tone(v, 'triangle', 700, 3600, 0.12, 0.3);
    noise(v, 'highpass', 6000, 5000, 0.06, 0.45);
    tone(v, 'sine', 110, 45, 0.2, 0.8);
  },
  // Guard break: glass-like shards over a falling saw, the shield failing.
  guardBreak: (v) => {
    noise(v, 'highpass', 7000, 3000, 0.08, 0.5);
    noise(v, 'highpass', 6000, 2500, 0.08, 0.4, 0.07);
    noise(v, 'highpass', 5000, 2000, 0.1, 0.35, 0.15);
    tone(v, 'sawtooth', 900, 70, 0.4, 0.4);
    tone(v, 'sine', 120, 35, 0.45, 0.85);
  },
  // Burst-out: sub boom with a noise shockwave sweeping outward.
  burst: (v) => {
    tone(v, 'sine', 95, 28, 0.5, 1);
    noise(v, 'bandpass', 250, 3200, 0.4, 0.6, 0, 1.2);
    tone(v, 'triangle', 300, 1200, 0.25, 0.2);
  },
  // KO: heavy boom, falling saw and a gated glitch stutter.
  ko: (v) => {
    tone(v, 'sine', 140, 30, 0.6, 1);
    tone(v, 'sawtooth', 600, 60, 0.5, 0.35);
    noise(v, 'lowpass', 3000, 200, 0.5, 0.6);
    for (let i = 0; i < 3; i++) tone(v, 'square', 1600 - i * 250, 1500 - i * 250, 0.05, 0.14, 0.1 + i * 0.09);
  },
};

/** Plays a cue if audio is unlocked, unmuted and the voice budget allows it. */
export function playCue(cue: Cue) {
  if (!ctx || !master || muted || volume <= 0 || ctx.state !== 'running') return;
  if (!limiter.admit(cue, ctx.currentTime)) return;
  const out = ctx.createGain();
  out.gain.value = cue.gain;
  out.connect(master);
  const pitch = 1 + (Math.random() * 2 - 1) * PITCH_SPREAD;
  RECIPES[cue.id]({ out, pitch });
  setTimeout(() => out.disconnect(), 1500);
}
