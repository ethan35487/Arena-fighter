// Decides WHICH combat sounds play and how loud, with no WebAudio in it so tests can run it headless.
// Rule it keeps: in a crowd your own fights read loudest. Other players' hits are quiet and rate-limited.
import type { GameEvent } from '../shared/sim';

export type CueId = 'lightHit' | 'heavyHit' | 'block' | 'parry' | 'perfectParry' | 'guardBreak' | 'burst' | 'ko';

export interface Cue {
  id: CueId;
  /** 0..1 loudness before the master volume. */
  gain: number;
  /** True when the local player is one of the fighters involved. */
  own: boolean;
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

/** Seconds each cue's tail lasts, used to count how many are still sounding. */
export const CUE_LIFE: Record<CueId, number> = {
  lightHit: 0.12,
  heavyHit: 0.28,
  block: 0.15,
  parry: 0.3,
  perfectParry: 0.5,
  guardBreak: 0.6,
  burst: 0.55,
  ko: 0.7,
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
    case 'hit':
      return make(e.dmg >= HEAVY_DMG || e.riposte ? 'heavyHit' : 'lightHit', involved(e.a, e.v), 1);
    case 'block':
      return make('block', involved(e.a, e.v), 0.9);
    case 'parry':
      return make(e.perfect ? 'perfectParry' : 'parry', involved(e.a, e.v), 1);
    case 'clash':
      return make('parry', involved(e.a, e.v), 0.7);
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
