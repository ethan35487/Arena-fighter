// Decides WHICH combat sounds play and how loud, with no WebAudio in it so tests can run it headless.
// Rule it keeps: in a crowd your own fights read loudest. Other players' hits are quiet and rate-limited.
import type { GameEvent } from '../shared/sim';
import type { EnderKind } from '../shared/enders';

export type CueId =
  | 'lightHit' | 'heavyHit' | 'riposteHit' | 'block' | 'clash' | 'parry' | 'perfectParry' | 'guardBreak' | 'burst' | 'ko'
  | 'swing' | 'heavySwing' | 'dash' | 'jump' | 'doubleJump' | 'land' | 'landSoft' | 'step' | 'stepSoft'
  | 'bodyFloor' | 'bodyWall' | 'scrape' | 'feint'
  | 'enderPush' | 'enderKill' | 'enderLaunch' | 'enderSplat' | 'enderCrush' | 'enderSwitch' | 'enderCrowd';

/** A landed combo ender plays its own hit sound (the cut plus an accent for its job) instead of the plain one. */
export const ENDER_CUE: Record<EnderKind, CueId> = {
  space: 'enderPush', kill: 'enderKill', launcher: 'enderLaunch', splat: 'enderSplat', guardCrush: 'enderCrush', switch: 'enderSwitch', crowd: 'enderCrowd',
};

export interface Cue {
  id: CueId;
  /** 0..1 loudness before the master volume. */
  gain: number;
  /** True when the local player is one of the fighters involved. */
  own: boolean;
  /** Hits: the attacker, so a chain of hits can rise in pitch (see ComboPitch). */
  by?: number;
}

/** A hit at or above this damage is a heavy (ground lights top out at 6, heavies start at 9). */
export const HEAVY_DMG = 8;
/** Loudness of sounds from fights you are not in. */
export const OTHERS_GAIN = 0.3;
/** Spectators and training dummies have no "own" fighter, so they hear everything at this level. */
export const SPECTATOR_GAIN = 0.7;
/** A KO is news for everyone, so it stays audible when it isn't yours. */
export const KO_OTHERS_GAIN = 0.5;
/** Most sounds alive at once, and the share of that budget other players' sounds may use. */
export const MAX_VOICES = 8;
export const MAX_OTHER_VOICES = 3;
/** Same quiet sound twice inside this many seconds is dropped (a 3-way scrum would otherwise machine-gun). */
export const OTHER_REPEAT_GAP = 0.06;

/** Loudness of footwork (jump, dash, land) and swings you are not part of: movement from other fighters is dropped, swings stay faint. */
export const OTHERS_SWING_GAIN = 0.18;

/** Seconds each cue's tail lasts, used to count how many are still sounding. */
export const CUE_LIFE: Record<CueId, number> = {
  lightHit: 0.12,
  heavyHit: 0.28,
  riposteHit: 0.35,
  block: 0.15,
  clash: 0.5,
  swing: 0.15,
  heavySwing: 0.28,
  dash: 0.18,
  jump: 0.08,
  doubleJump: 0.14,
  land: 0.1,
  landSoft: 0.1,
  step: 0.06,
  stepSoft: 0.06,
  bodyFloor: 0.3,
  bodyWall: 0.2,
  scrape: 0.12,
  feint: 0.18,
  parry: 0.3,
  perfectParry: 0.5,
  guardBreak: 0.6,
  burst: 0.55,
  ko: 0.7,
  enderPush: 0.3,
  enderKill: 0.6,
  enderLaunch: 0.4,
  enderSplat: 0.45,
  enderCrush: 0.45,
  enderSwitch: 0.4,
  enderCrowd: 0.45,
};

/** Maps one sim event to a cue, or null when it has no sound. myId < 0 means spectator. */
export function cueFor(e: GameEvent, myId: number): Cue | null {
  const involved = (...ids: number[]) => ids.includes(myId);
  const make = (id: CueId, own: boolean, ownGain: number, otherGain = OTHERS_GAIN): Cue => ({
    id,
    own,
    gain: own ? ownGain : myId < 0 ? SPECTATOR_GAIN * ownGain : otherGain,
  });
  switch (e.k) {
    case 'hit': {
      const id: CueId = e.ender ? ENDER_CUE[e.ender] : e.riposte ? 'riposteHit' : e.dmg >= HEAVY_DMG ? 'heavyHit' : 'lightHit';
      return { ...make(id, involved(e.a, e.v), 1), by: e.a };
    }
    case 'block':
      return make(e.crush ? 'enderCrush' : 'block', involved(e.a, e.v), 0.9);
    case 'parry':
      return make(e.perfect ? 'perfectParry' : 'parry', involved(e.a, e.v), 1);
    case 'clash':
      return make('clash', involved(e.a, e.v), 0.85);
    case 'act': {
      const own = involved(e.id);
      if (e.act === 'swing' || e.act === 'heavySwing') return make(e.act, own, 0.8, OTHERS_SWING_GAIN);
      if (!own && myId >= 0) return null; // footwork of others would drown the fight you are in
      const quiet = e.act === 'step' ? 0.3 : e.act === 'land' ? 0.5 : 0.6;
      const id: CueId = e.soft && (e.act === 'land' || e.act === 'step') ? (e.act === 'land' ? 'landSoft' : 'stepSoft') : e.act;
      return make(id, own, e.act === 'bodyFloor' || e.act === 'bodyWall' ? 0.9 : quiet);
    }
    case 'guardbreak':
      return make('guardBreak', involved(e.a, e.v), 1);
    case 'burst':
      return make('burst', involved(e.v), 1);
    case 'kill':
      return make('ko', involved(e.killer, e.victim), 1, KO_OTHERS_GAIN);
    case 'selfdestruct':
      return make('ko', involved(e.victim), 1, KO_OTHERS_GAIN);
    default:
      return null;
  }
}

/** Voice budget: your own sounds always get through (up to MAX_VOICES), other players' share a small pool. */
export class VoiceLimiter {
  private voices: { end: number; own: boolean }[] = [];
  private lastAt = new Map<CueId, number>();

  /** now is in seconds. Returns true if the cue should play (and counts it as a voice). */
  admit(cue: Cue, now: number): boolean {
    this.voices = this.voices.filter((v) => v.end > now);
    if (!cue.own) {
      const others = this.voices.filter((v) => !v.own).length;
      const last = this.lastAt.get(cue.id);
      if (others >= MAX_OTHER_VOICES || this.voices.length >= MAX_VOICES) return false;
      if (last !== undefined && now - last < OTHER_REPEAT_GAP) return false;
    } else if (this.voices.length >= MAX_VOICES) {
      const quiet = this.voices.findIndex((v) => !v.own);
      if (quiet < 0) return false;
      this.voices.splice(quiet, 1); // your own hit pushes out a bystander's sound
    }
    this.voices.push({ end: now + CUE_LIFE[cue.id], own: cue.own });
    this.lastAt.set(cue.id, now);
    return true;
  }
}

/** The blade dragging on the floor: only the fighter's own scrape (or a spectator's) is heard, never a crowd of them. */
export function scrapeCue(owner: number, myId: number): Cue | null {
  if (owner !== myId && myId >= 0) return null;
  return { id: 'scrape', gain: owner === myId ? 0.7 : SPECTATOR_GAIN * 0.7, own: owner === myId };
}

/** Semitones a combo hit rises per hit already landed, and the cap (a chain can't climb out of the mix). */
export const COMBO_SEMITONES = 0.8;
export const COMBO_MAX_HITS = 6;
/** Seconds without a hit by the same attacker before their chain resets. */
export const COMBO_GAP = 0.9;

/** Counts consecutive hits per attacker so a combo sounds like it is building. now is in seconds. */
export class ComboPitch {
  private last = new Map<number, { n: number; at: number }>();

  /** Pitch multiplier for this hit (1 for the first hit of a chain). */
  hit(by: number, now: number): number {
    const prev = this.last.get(by);
    const n = prev && now - prev.at <= COMBO_GAP ? Math.min(COMBO_MAX_HITS, prev.n + 1) : 0;
    this.last.set(by, { n, at: now });
    return 2 ** ((n * COMBO_SEMITONES) / 12);
  }
}
