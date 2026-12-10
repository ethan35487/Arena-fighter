/**
 * COSMETICS: mastery unlocks that change the look, never the hitboxes or the numbers.
 * Pure data + helpers, no DOM. Shared by the sim (trim assignment), the server (loadout clamp)
 * and the client (locker, renderer). Seam/visor markup uses the Hard-Light rig's part tokens.
 *
 * Slots per fighter (Loadout.cosmetics): trim, chassis, visor, smear, seams, flare.
 *
 * Readability rules (enforced here, not just documented):
 *  1. White (`core`) is reserved for blades, hitboxes and projectiles. No cosmetic may paint `{core}`.
 *  2. Chassis stays dark: relative luminance <= 0.05, so any trim pops off it.
 *  3. Trim hues are NOT unlocks. All 8 are free, and the lobby hands out distinct ones (assignTrims).
 *  4. Smears keep the exact envelope of the real swing (same samples, same reach, same life).
 *  5. Above-head space, ground rings and pulsing glow are reserved for the leader mark.
 */
import type { Arch } from './sim';
import type { Unlock } from './progression';

/** The rig palette fields cosmetics touch (matches the Hard-Light rig's Palette). */
export interface Palette { chassis: string; chassisHi: string; chassisLo: string; trim: string; trimLo: string; core: string }
/** Minimal rig shape applyCosmetics needs (the Hard-Light RigDef satisfies it). */
export interface RigLike { palette: Palette; parts: Record<string, { seam?: string; hot?: { base: string; seam?: string } } & Record<string, unknown>> }

export function mix(a: string, b: string, u: number): string {
  const p = (h: string) => [0, 2, 4].map((i) => parseInt(h.slice(1 + i, 3 + i), 16));
  const A = p(a), B = p(b);
  return '#' + A.map((v, i) => Math.round(v + (B[i] - v) * u).toString(16).padStart(2, '0')).join('');
}

export type CosmeticSlot = 'trim' | 'chassis' | 'visor' | 'smear' | 'seams' | 'flare';
export const SLOTS: CosmeticSlot[] = ['trim', 'chassis', 'visor', 'smear', 'seams', 'flare'];

export type SmearStyle = 'arc' | 'shard' | 'ribbed' | 'afterimage' | 'glitch';
export type FlareStyle = 'burst' | 'shatter' | 'hexring' | 'glitchout';

export interface Cosmetic extends Unlock {
  slot: CosmeticSlot;
  /** Palette fields this item sets (chassis items only; trims come from TRIMS). */
  palette?: Partial<Pick<Palette, 'chassis' | 'chassisHi' | 'chassisLo'>>;
  /** Replace a part's seam markup. */
  seam?: Record<string, string>;
  /** Extra seam markup appended to a part. */
  seamAdd?: Record<string, string>;
  /** Front-view (menu rig) counterparts of seam and seamAdd, keyed by front part id. */
  seamFront?: Record<string, string>;
  seamAddFront?: Record<string, string>;
  /** Multiply every seam stroke width (Overcharged). */
  seamWidth?: number;
  smear?: SmearStyle;
  flare?: FlareStyle;
}

// ---------------------------------------------------------------- trims (free, lobby-assigned)
export interface Trim { id: string; name: string; trim: string }
/**
 * Picked for distance from each other (CIEDE2000, closest pair ~20) and from white (>= 26).
 * Listed in lobby fill order: a 4-player match only ever uses the 4 most distinct.
 * Violet and magenta are the closest pair, so they are handed out last.
 */
export const TRIMS: Trim[] = [
  { id: 'pink', name: 'Hot pink', trim: '#FF2E63' },
  { id: 'cyan', name: 'Cyan', trim: '#1DDCFF' },
  { id: 'yellow', name: 'Volt yellow', trim: '#FFF03D' },
  { id: 'green', name: 'Acid green', trim: '#2FFF76' },
  { id: 'orange', name: 'Ember', trim: '#FF8132' },
  { id: 'blue', name: 'Arc blue', trim: '#1F7BFF' },
  { id: 'magenta', name: 'Magenta', trim: '#FF1DF0' },
  { id: 'violet', name: 'Violet', trim: '#8A3DFF' },
];
export const trimLo = (hex: string) => mix(hex, '#000000', 0.58);

/**
 * Lobby: each player sends their trim preferences in order. Earlier joiners win ties.
 * Anyone whose picks are all taken gets the next free trim in TRIMS order.
 */
export function assignTrims(players: { id: string; prefs: string[] }[]): Record<string, string> {
  const taken = new Set<string>();
  const out: Record<string, string> = {};
  for (const p of players) {
    const pick = p.prefs.find((t) => !taken.has(t) && TRIMS.some((x) => x.id === t)) ?? TRIMS.find((x) => !taken.has(x.id))?.id;
    if (!pick) continue; // > 8 players: not allowed by the lobby
    taken.add(pick);
    out[p.id] = pick;
  }
  return out;
}

// ---------------------------------------------------------------- Duelist seam art (helmet local space)
const s = (d: string, w = 2) => `<path d="${d}" fill="none" stroke="{trim}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
const VISOR_NECK = s('M 10.5 -9.5 L 4 1', 1.6);
const dot = (x: number, y: number) => `<rect x="${x}" y="${y}" width="2.6" height="2.6" rx=".5" fill="{trim}"/>`;
// Front helmet: visor art replaces the whole helmet seam, so each variant keeps the neck line.
const FRONT_NECK = s('M 0 -9 L 0 1', 1.4);
const fdot = (x: number, y: number) => `<rect x="${x}" y="${y}" width="2.2" height="2.2" rx=".4" fill="{trim}"/>`;
const eyeMatrix = (x: number) => [-28, -24, -20].map((y) => fdot(x, y) + fdot(x + 4, y)).join('');

const C = (id: string, slot: CosmeticSlot, level: number, name: string, desc: string, extra: Partial<Cosmetic> = {}): Cosmetic =>
  ({ id: `cosmetic:duelist.${slot}.${id}` as const, fighter: 'duelist', slot, level, name, desc, ...extra });

/** The Duelist ladder. Move unlocks sit at Lv 3, 6, 10, 14, so cosmetics fill the levels between. */
export const DUELIST_COSMETICS: Cosmetic[] = [
  // Lv1 defaults
  C('slate', 'chassis', 1, 'Slate', 'Factory slate armour.', { palette: { chassis: '#2F3B4D', chassisHi: '#4A5970', chassisLo: '#19202B' } }),
  C('slit', 'visor', 1, 'Slit', 'One clean line of light along the visor edge.', { seam: { helmet: s('M 5 -30 Q 17 -31 18 -21 Q 17.5 -13 10.5 -9.5') + VISOR_NECK } }),
  C('arc', 'smear', 1, 'Arc', 'Solid hard-light ribbon.', { smear: 'arc' }),
  C('stock', 'seams', 1, 'Stock', 'Standard joint seams.'),
  C('burst', 'flare', 1, 'Burst', 'A plain ring of trim when you take a stock.', { flare: 'burst' }),
  // ladder
  C('twin', 'visor', 2, 'Twin', 'Two stacked eye bars.', { seam: { helmet: s('M 8 -25 L 17 -25.5', 2.2) + s('M 10 -18.5 L 16 -19', 2.2) + VISOR_NECK }, seamFront: { helmetF: s('M -11 -25.5 L 11 -25.5', 2.2) + s('M -8 -19.5 L 8 -19.5', 2.2) + FRONT_NECK } }),
  C('shard', 'smear', 4, 'Shard', 'Faceted, jagged inner edge. Same reach.', { smear: 'shard' }),
  C('graphite', 'chassis', 5, 'Graphite', 'Neutral black-grey. Makes any trim louder.', { palette: { chassis: '#2E3036', chassisHi: '#4A4D55', chassisLo: '#16171A' } }),
  C('shatter', 'flare', 7, 'Shatter', 'Your stock-take breaks into trim shards.', { flare: 'shatter' }),
  C('chevron', 'visor', 8, 'Chevron', 'A forward-pointing V.', { seam: { helmet: s('M 7 -28.5 L 16.5 -21.5 L 9.5 -13', 2.2) + VISOR_NECK }, seamFront: { helmetF: s('M -11 -27 L 0 -16.5 L 11 -27', 2.2) + FRONT_NECK } }),
  C('ribbed', 'smear', 9, 'Ribbed', 'Hard-light ribs instead of a fill.', { smear: 'ribbed' }),
  C('abyss', 'chassis', 11, 'Abyss', 'Deep navy, almost black.', { palette: { chassis: '#1C2340', chassisHi: '#2F3A63', chassisLo: '#0D1122' } }),
  C('circuit', 'seams', 12, 'Circuit', 'Extra circuit traces on chest and thighs.', {
    seamAdd: {
      torso: s('M -13 -42 L -8 -42 L -5 -38 L -5 -22', 1.4) + `<circle cx="-5" cy="-21" r="1.6" fill="{trim}"/>`,
      thigh: s('M -9 8 L -5 12 L -5 30', 1.4) + `<circle cx="-5" cy="31" r="1.5" fill="{trim}"/>`,
      upperArm: s('M -3 14 L -3 28', 1.3),
    },
    seamAddFront: {
      torsoF: s('M -12 -44 L -8 -44 L -6 -38 L -6 -24', 1.4) + `<circle cx="-6" cy="-22" r="1.6" fill="{trim}"/>`,
      thighF: s('M -8 6 L -5 10 L -5 30', 1.4) + `<circle cx="-5" cy="31" r="1.5" fill="{trim}"/>`,
      upperArmF: s('M -3 14 L -3 26', 1.3),
    },
  }),
  C('hexring', 'flare', 13, 'Hex ring', 'A hexagon of light snaps outward.', { flare: 'hexring' }),
  C('pixel', 'visor', 15, 'Pixel', 'A 2x3 dot-matrix eye.', { seam: { helmet: dot(9, -26) + dot(13, -26) + dot(9.5, -21.5) + dot(13.5, -21.5) + dot(10.5, -17) + dot(14, -17.5) + VISOR_NECK }, seamFront: { helmetF: eyeMatrix(-11) + eyeMatrix(5) + FRONT_NECK } }),
  C('afterimage', 'smear', 16, 'Afterimage', 'Ghost blades left along the arc.', { smear: 'afterimage' }),
  C('oxide', 'chassis', 17, 'Oxide', 'Burnt dark rust.', { palette: { chassis: '#3A2C2A', chassisHi: '#574340', chassisLo: '#1C1514' } }),
  C('glitchout', 'flare', 18, 'Glitch-out', 'The stock-take tears into scanline slices.', { flare: 'glitchout' }),
  C('glitch', 'smear', 19, 'Glitch', 'Time-skewed bands, like a dropped frame.', { smear: 'glitch' }),
  C('overcharged', 'seams', 20, 'Overcharged', 'Mastery 20. Every seam burns thicker. Shows "Mastered" on your nameplate.', { seamWidth: 1.45 }),
];

/** Account-wide (sum of fighter levels), so it needs more than one fighter. */
export const ACCOUNT_COSMETICS: Cosmetic[] = [
  { id: 'cosmetic:any.chassis.void', fighter: 'any', slot: 'chassis', level: 25, name: 'Void', desc: 'Violet-black. Account level 25.', palette: { chassis: '#22202E', chassisHi: '#3A3750', chassisLo: '#100F17' } },
];

export const COSMETICS: Cosmetic[] = [...DUELIST_COSMETICS, ...ACCOUNT_COSMETICS];
export const DEFAULT_LOADOUT: Record<CosmeticSlot, string> = {
  trim: 'pink',
  chassis: 'cosmetic:duelist.chassis.slate',
  visor: 'cosmetic:duelist.visor.slit',
  smear: 'cosmetic:duelist.smear.arc',
  seams: 'cosmetic:duelist.seams.stock',
  flare: 'cosmetic:duelist.flare.burst',
};
export const byId = (id: string) => COSMETICS.find((c) => c.id === id);
export const cosmeticsFor = (arch: Arch, slot: CosmeticSlot) =>
  COSMETICS.filter((c) => c.slot === slot && (c.fighter === arch || (c.fighter === 'any' && slot === 'chassis')));

// ---------------------------------------------------------------- guards
function lum(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  const l = (c: number) => ((c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * l((n >> 16) & 255) + 0.7152 * l((n >> 8) & 255) + 0.0722 * l(n & 255);
}
/** Throws if any cosmetic breaks a readability rule. Run in a unit test. */
export function validateCosmetics(list = COSMETICS) {
  for (const c of list) {
    const markup = Object.values({ ...c.seam, ...c.seamAdd, ...c.seamFront, ...c.seamAddFront }).join('');
    if (markup.includes('{core}') || /#fff(fff)?\b/i.test(markup)) throw new Error(`${c.id}: white is reserved for hitboxes`);
    if (c.palette?.chassis && lum(c.palette.chassis) > 0.05) throw new Error(`${c.id}: chassis too bright`);
  }
}

// ---------------------------------------------------------------- apply
export interface CosmeticLook<R extends RigLike = RigLike> { rig: R; smear: SmearStyle; flare: FlareStyle; mastered: boolean }

/**
 * Build the rig this player is drawn with. Unknown or locked ids fall back to defaults
 * (pass `allowed` from isUnlocked so a hand-edited profile can't wear what it hasn't earned).
 */
export function applyCosmetics<R extends RigLike>(base: R, loadout: Partial<Record<CosmeticSlot, string>>, allowed: (c: Cosmetic) => boolean = () => true, view: 'side' | 'front' = 'side'): CosmeticLook<R> {
  const pick = (slot: CosmeticSlot): Cosmetic | undefined => {
    const c = byId(loadout[slot] ?? '');
    return c && c.slot === slot && allowed(c) ? c : byId(DEFAULT_LOADOUT[slot]);
  };
  const trim = TRIMS.find((t) => t.id === loadout.trim) ?? TRIMS[0];
  const items = (['chassis', 'visor', 'smear', 'seams', 'flare'] as CosmeticSlot[]).map(pick).filter(Boolean) as Cosmetic[];
  const palette: Palette = { ...base.palette, trim: trim.trim, trimLo: trimLo(trim.trim) };
  const parts = { ...base.parts };
  let width = 1;
  for (const c of items) {
    Object.assign(palette, c.palette);
    const front = view === 'front';
    for (const [k, m] of Object.entries(front ? c.seamFront ?? {} : c.seam ?? {})) parts[k] = { ...parts[k], seam: m };
    for (const [k, m] of Object.entries(front ? c.seamAddFront ?? {} : c.seamAdd ?? {})) parts[k] = { ...parts[k], seam: (parts[k].seam ?? '') + m };
    if (c.seamWidth) width *= c.seamWidth;
  }
  if (width !== 1) {
    const thick = (m?: string) => m?.replace(/stroke-width="([\d.]+)"/g, (_, w) => `stroke-width="${(+w * width).toFixed(2)}"`);
    for (const k of Object.keys(parts)) {
      const hot = parts[k].hot;
      parts[k] = { ...parts[k], seam: thick(parts[k].seam), ...(hot ? { hot: { ...hot, seam: thick(hot.seam) } } : {}) };
    }
  }
  return {
    rig: { ...base, palette, parts },
    smear: items.find((c) => c.smear)?.smear ?? 'arc',
    flare: items.find((c) => c.flare)?.flare ?? 'burst',
    mastered: items.some((c) => c.seamWidth),
  };
}

// ---------------------------------------------------------------- trims in the sim and renderer

/** Trim colours as numbers, for Phaser. Index = Player.trim. */
export const TRIM_HEX: number[] = TRIMS.map((t) => parseInt(t.trim.slice(1), 16));
export const TRIM_CSS: string[] = TRIMS.map((t) => t.trim);
export const trimIndex = (id: string | undefined) => Math.max(0, TRIMS.findIndex((t) => t.id === id));

// ---------------------------------------------------------------- loadout clamps

/** Server-side: keep only known slots with ids that exist for this fighter. Levels are honour system. */
export function cleanCosmetics(arch: Arch, raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== 'object') return out;
  const r = raw as Record<string, unknown>;
  if (typeof r.trim === 'string' && TRIMS.some((t) => t.id === r.trim)) out.trim = r.trim;
  for (const slot of SLOTS) {
    if (slot === 'trim') continue;
    const v = r[slot];
    if (typeof v === 'string' && cosmeticsFor(arch, slot).some((c) => c.id === v)) out[slot] = v;
  }
  return out;
}

/** Client-side: drop anything this profile has not unlocked (pass isUnlocked bound to the profile). */
export function lockedCosmeticsRemoved(arch: Arch, cosmetics: Record<string, string>, unlocked: (u: Unlock) => boolean): Record<string, string> {
  const clean = cleanCosmetics(arch, cosmetics);
  for (const slot of SLOTS) {
    if (slot === 'trim' || !clean[slot]) continue;
    const c = byId(clean[slot]);
    if (!c || !unlocked(c)) delete clean[slot];
  }
  return clean;
}

/**
 * Trim index per player, in join order, from each player's preferred trim id.
 * The sim (createMatch) and the lobby both use this, so the lobby swatch is the match colour.
 */
export function trimSlots(prefs: (string | undefined)[]): number[] {
  const trims = assignTrims(prefs.map((t, i) => ({ id: String(i), prefs: t ? [t] : [] })));
  return prefs.map((_, i) => trimIndex(trims[String(i)]));
}
