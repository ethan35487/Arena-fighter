// Per-fighter kits: everything the sim does differently for one fighter, as data, looked up by archetype.
// The sim asks the kit ("does this fighter parry-cancel?", "what is this move's frame data?") instead of checking
// which fighter it is, so a new fighter is a new kit entry, not a hunt through sim.ts.
// Rules this file keeps:
// - Kits are constant data. State keeps only the archetype id, so it stays plain, cloneable and snapshot-safe.
// - Shared sim code: no client, server, Phaser or DOM imports.
// - A kit changes options and feel, never the parry rule: every attack in every kit stays parryable.

import type { Arch } from './sim';
import { DUELIST_TREE } from './duelistTree';
import type { TreeNode } from './duelistTree';
import { DUELIST_ENDERS } from './enders';
import type { EnderInfo } from './enders';

/** Heavy links that hold the target like a light link (so a heavy string can carry on). */
export interface HeavyLinks {
  /** Moves that hold the target. */
  moves: ReadonlySet<string>;
  /** They hold only below this damage (%), so a lone heavy at kill percent still launches... */
  maxDamage: number;
  /** ...except these, which hold at any damage when the foe is already in this attacker's hit-stun. */
  heldAtAnyDamage: ReadonlySet<string>;
}

export interface FighterKit {
  /** Parry window before perks, parry-chain stacks and the early-press grace, frames. */
  parryWindow: number;
  /** Air dashes per airtime (refilled on landing, respawn). */
  airDashes: number;
  /** Frames after a move's active window in which a hit can be cancelled into a higher tier, frames. */
  cancelWindow: number;
  /** Combo tree keyed by sim move name: frame data, routes, combo windows, string stun, hitboxes. None = shared moves. */
  tree?: Readonly<Record<string, TreeNode>>;
  /** Tree clips that are light swings: they move with you, cost the light block rate and can turn a link. */
  lightClips?: ReadonlySet<string>;
  /** String enders keyed by sim move name (enders.ts): their job applies when they land as a combo hit. */
  enders?: Readonly<Record<string, EnderInfo>>;
  /** Move a grounded neutral or side light always opens with (the start of the light strings). */
  lightOpener?: string;
  /** Lights already chained on hit before the next grounded light becomes the finisher slot. */
  finisherChain?: number;
  /** Moves that can't cancel on hit into another light (quick lights that would skip the string opener). */
  noLightCancel?: ReadonlySet<string>;
  /** On hit, a light or heavy can cancel into the same tier (not an air attack still in the air). */
  sameTierCancel: boolean;
  /** A blocked swing counts as connected for cancels. */
  cancelOnBlock: boolean;
  /** K during a ground dash becomes the dash attack (Run-up Uppercut, or the Ghost Step sidegrade). */
  dashAttacks: boolean;
  /** J or K during an air dash cuts it short into the air attack. */
  airDashCancel: boolean;
  /** Grounded swings keep momentum: lights move with you and steer, heavies carry a little and lunge at the strike. */
  attackMomentum: boolean;
  /** L during your own grounded attack (windup, or recovery from the cancel frame) turns it into a guard. */
  parryCancel: boolean;
  /** The Feint sidegrade works for this fighter (it still has to be equipped; feint.ts). */
  feint: boolean;
  /**
   * The air game of the overheads rules: air lights hit over a held guard and a whiff lands heavy (AIR_WHIFF_LAND),
   * air heavies are the Leaping slash (breaks a guard), and an air swing that touches down early finishes its
   * live frames on the floor.
   */
  airOverheads: boolean;
  /** Super armour on heavies: absorbs any hit up to this much damage, in place of the move's own armour and perks. */
  heavyArmor?: number;
  /** Grounded links that hold the target in reach instead of knocking it away (combo assist). */
  stickyLinks: ReadonlySet<string>;
  /** Heavy links that hold the target too. */
  heavyLinks?: HeavyLinks;
  /** Moves that launch a foe already in this attacker's hit-stun to their 0% height, whatever the damage. */
  fixedLaunchLinks?: ReadonlySet<string>;
}

// The light links (Duelist L1, L2, Pommel, dash light). The placeholder fighters share them, as they always have.
const LIGHT_LINKS: ReadonlySet<string> = new Set(['jab', 'sideLight', 'hl', 'ghostStep']);

/**
 * The Duelist's heavy links (Overhead chop H, Rising crescent H,H). The opener holds only below this damage (%);
 * H,H holds a grounded foe you already hold in hit-stun at any damage (it used to launch once the opener pushed
 * them past 80%, dropping H,H,x from ~67%). On a fresh foe (the opener whiffed) it still launches above the cutoff.
 */
export const HEAVY_LINK_MAX_DAMAGE = 80;

/** Shared moves, no strings, no fighter traits: what the placeholder archetypes build on. */
const BASE: FighterKit = {
  parryWindow: 11,
  airDashes: 1,
  cancelWindow: 6,
  sameTierCancel: false,
  cancelOnBlock: false,
  dashAttacks: false,
  airDashCancel: false,
  attackMomentum: false,
  parryCancel: false,
  feint: false,
  airOverheads: false,
  stickyLinks: LIGHT_LINKS,
};

const DUELIST: FighterKit = {
  ...BASE,
  parryWindow: 16, // matches the rig's parry (live f2 to f18, then the grace to f22)
  cancelWindow: 12,
  tree: DUELIST_TREE,
  lightClips: new Set(['l1', 'l2', 'l3', 'hl', 'lhl', 'hll', 'hhl']),
  enders: DUELIST_ENDERS,
  lightOpener: 'jab', // J always opens with L1; the rest of the string comes from the tree's routes
  finisherChain: 2,
  noLightCancel: new Set(['downLight', 'upLight']), // hit on f12: cancelling into J skipped the 14f opener (PR 39)
  sameTierCancel: true,
  cancelOnBlock: true,
  dashAttacks: true,
  airDashCancel: true,
  attackMomentum: true,
  parryCancel: true,
  feint: true,
  airOverheads: true,
  heavyLinks: { moves: new Set(['sideHeavy', 'hh']), maxDamage: HEAVY_LINK_MAX_DAMAGE, heldAtAnyDamage: new Set(['hh']) },
  // The Rising launcher (L,H) on a held foe: its knockback grew with damage, so from ~30% it threw them over L,H,x.
  // Up + K on a fresh foe (alone, or after a whiffed jab) still scales: a kill move.
  fixedLaunchLinks: new Set(['upHeavy']),
};

/** Every archetype's kit. Brawler, Skirmisher and Warden are placeholders until their fighters are built. */
export const KITS: Readonly<Record<Arch, FighterKit>> = {
  duelist: DUELIST,
  brawler: { ...BASE, heavyArmor: 8 },
  skirmisher: { ...BASE, airDashes: 2 },
  warden: { ...BASE, parryWindow: 19 },
};

export const kitOf = (p: { arch: Arch }): FighterKit => KITS[p.arch];

/** This fighter's combo-tree node for a move, if their kit has a tree and the move is in it. */
export const kitNode = (p: { arch: Arch }, move: string): TreeNode | undefined => KITS[p.arch].tree?.[move];

/** The string ender a move is for this fighter, if any. */
export const kitEnder = (p: { arch: Arch }, move: string): EnderInfo | undefined => KITS[p.arch].enders?.[move];

/** A light swing from this fighter's tree (one of its light clips). */
export function isKitLight(p: { arch: Arch }, move: string): boolean {
  const kit = KITS[p.arch];
  const n = kit.tree?.[move];
  return !!n && !!kit.lightClips?.has(n.clip);
}
