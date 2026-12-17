// Duelist string enders (Ethan approved 10 Dec): the third hit of each 3-hit J/K string has its own job, so the
// strings aren't eight versions of "push them away". Two enders set up a follow-up (a new chain): the Launcher
// (J,K,J) pops the foe up for a jump + J, and the Floor splat (J,K,K) slams them into the floor so they bounce up
// into a fresh J or K string. The stage has no walls, so the floor plays the wall's part.
//
// Rules this file keeps:
// - An ender's effect applies only when it lands as a combo hit (the foe is already in this attacker's hit-stun). A
//   lone down+K and every other use of these moves keep their normal knockback.
// - One follow-up per combo: a follow-up ender gives the foe a fresh hit-stun budget (the 1.5 s cap in burst.ts
//   starts over) but also ENDER_LOCK frames in which no ender sets up another one. Any other ender only keeps the
//   cap from bursting its own launch mid-flight. Both only for the attacker who owns the whole stun run: in a scrum,
//   a second attacker's ender can't stretch the cap (enderStunRun). So the longest combo is a string,
//   a follow-up ender, and one more string, whose ender just knocks them away. In an 8-player scrum that is ~2.5 s.
// - Every ender is safe on hit (ENDER_SAFE_PLUS); on block they keep the block edge (blockEdge.ts).
// - Frame data is untouched (the rig clips and parry tells stay as they are); enders change knockback and stun only.
// - The confirm freeze (ENDER_FREEZE) stops both fighters for the same frames, so it never changes who acts first,
//   and for the attacker who owns the stun run it doesn't count towards the cap. It only plays when the ender's job
//   really happened.
// Shared sim code: deterministic, plain data only.
import { STUN_CAP } from './burst';
import type { Player } from './sim';

/** What a string's ender is for. */
export type EnderKind = 'space' | 'kill' | 'launcher' | 'splat' | 'guardCrush' | 'switch' | 'crowd';

export interface EnderInfo {
  kind: EnderKind;
  /** The string's inputs, J = light, K = heavy. */
  keys: string;
  /** The ender's name, as the combo guide shows it. */
  name: string;
  /** One plain line on what it's for. */
  use: string;
}

/** Keyed by the ender's sim move name. The LLL ender is the finisher slot (any of its mastery variants). */
export const DUELIST_ENDERS: Record<string, EnderInfo> = {
  finisher: { kind: 'space', keys: 'J J J', name: 'Stepping thrust', use: 'Safe push: knocks them back and you recover first.' },
  downHeavy: { kind: 'kill', keys: 'J J K', name: 'Wheel cleave', use: 'Kill move: a long flat launch, best near the edge.' },
  lhl: { kind: 'launcher', keys: 'J K J', name: 'Sky-piercer', use: 'Launcher: pops them up, then jump + J to keep going.' },
  lhh: { kind: 'splat', keys: 'J K K', name: 'Meteor wheel', use: 'Floor splat: slams them down, they bounce up into a new string.' },
  hll: { kind: 'guardCrush', keys: 'K J J', name: 'Iron ram', use: 'Guard crush: if they block it, it fills a whole guard pip.' },
  hlh: { kind: 'switch', keys: 'K J K', name: 'Passing moon-cut', use: 'Side switch: throws them behind you, away from the crowd or off your edge.' },
  hhl: { kind: 'crowd', keys: 'K K J', name: 'Turning cut', use: 'Crowd clear: hits both sides and pushes everyone off you.' },
  hhh: { kind: 'kill', keys: 'K K K', name: 'Rending leap', use: 'Kill move: the biggest launch, slow and unsafe if it misses.' },
};
DUELIST_ENDERS.finisherRise = DUELIST_ENDERS.finisher;
DUELIST_ENDERS.finisherRecoil = DUELIST_ENDERS.finisher;

/** Every ender leaves the attacker at least this many frames ahead on hit (the foe's hit-stun is stretched to fit). */
export const ENDER_SAFE_PLUS = 2;

/**
 * Confirm freeze: extra hit-stop frames on top of the hit's own when an ender's job lands, for the attacker and the
 * foe alike (the "it worked" beat, like a kill-hit freeze). Bigger jobs hold a little longer; the safe push is a blink.
 */
export const ENDER_FREEZE: Record<EnderKind, number> = { space: 2, guardCrush: 3, switch: 3, crowd: 3, launcher: 4, splat: 5, kill: 6 };

/** Frames after a follow-up ender in which the same foe can't be set up by another one. */
export const ENDER_LOCK = 180;

// Launcher (Sky-piercer): a fixed pop, whatever their damage, high and long enough for a jump + Air slash.
/** px/frame up at launch (peaks ~LAUNCH_VY^2 / 1.8 px above the floor under hit-stun gravity). */
export const LAUNCH_VY = 15;
/** px/frame away from the attacker at launch: drifts them to where a straight jump meets them. */
export const LAUNCH_VX = 1;
/** Hit-stun frames: the whole flight, so the Air slash lands on a foe who can't act yet. */
export const LAUNCH_STUN = 52;

// Floor splat (Meteor wheel): slams them into the floor; they bounce up a little, still in hit-stun.
/** px/frame up off the bounce (a low ~25 px hop). */
export const SPLAT_BOUNCE_VY = 7;
/** px/frame down when the splat catches them in the air: fast enough that the floor bounces them (sim.ts land(),
 *  over 12 px/frame), and that bounce (x0.45) is about SPLAT_BOUNCE_VY. */
export const SPLAT_SLAM_VY = 16;
/** px/frame toward the attacker's front, so they stay in reach. */
export const SPLAT_VX = 0.5;
/** Hit-stun frames: long enough for a fresh J or K string opener from the attacker's recovery. */
export const SPLAT_STUN = 50;

/** Guard crush (Iron ram): a block of it fills this many extra guard pips (a full one). */
export const GUARD_CRUSH_PIPS = 1;

// Side switch (Passing moon-cut): sends them behind the attacker on a low arc.
/** Launch angle, degrees from the attacker's facing (180 = straight back). */
export const SWITCH_ANGLE = 150;

/** The ender info for a Duelist move, if it's a string ender. */
export const duelistEnder = (move: string): EnderInfo | undefined => DUELIST_ENDERS[move];

/**
 * The foe's hit-stun run (burst.ts) after an ender lands, given the frames it now keeps them stunned (hit-stop
 * included). A follow-up ender's window doesn't count towards the cap, so the new chain gets the full 1.5 s from its
 * first hit; any other ender keeps the cap from bursting its own launch mid-flight (K,K,K runs past the cap). Only
 * for the attacker who owns the whole run: a second attacker's ender in a scrum leaves the run as it is.
 */
export function enderStunRun(p: Player, by: number, followUp: boolean, frames: number) {
  if (p.runBy !== by) return;
  if (followUp) {
    p.stunRun = -frames;
    p.stunFree = 0;
  } else p.stunRun = Math.min(p.stunRun, STUN_CAP - 1 - frames);
}
