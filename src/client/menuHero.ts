// The main menu's fighter: the front-facing rig of the player's selected fighter, in their own
// cosmetics, holding a guard. Only the Duelist has a rig so far; other fighters show a
// trim-coloured hologram of the same frame until theirs is built.
import { SvgRig } from '../rig/svgRenderer';
import type { RigDef } from '../rig/core';
import { DUELIST_FRONT_RIG, menuFrame } from '../fighters/duelistFront';
import { applyCosmetics, Cosmetic, CosmeticSlot, RigLike, TRIMS, trimLo } from '../shared/cosmetics';
import type { Arch } from '../shared/sim';

let svg: SVGSVGElement | null = null;
let wrap: HTMLElement | null = null;
let view: SvgRig | null = null;
let rig: RigDef = DUELIST_FRONT_RIG;
let sig = '';
let t0 = 0;
let raf = 0;
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Bind to the menu's <svg>. Call once. */
export function mountHero(el: SVGSVGElement, frame: HTMLElement) {
  svg = el;
  wrap = frame;
  t0 = performance.now();
}

/** Rebuild the fighter for this arch and loadout. A change plays the hard-light rebuild effect. */
export function setHero(arch: Arch, cosmetics: Partial<Record<CosmeticSlot, string>>, allowed: (c: Cosmetic) => boolean) {
  if (!svg || !wrap) return;
  const next = JSON.stringify([arch, cosmetics]);
  if (next === sig) return;
  const first = sig === '';
  sig = next;
  if (arch === 'duelist') {
    // Palette slots (trim, chassis) and seam width apply. Visor and seam art are drawn side-on, so they wait for front versions.
    rig = applyCosmetics(DUELIST_FRONT_RIG as unknown as RigLike, cosmetics, allowed).rig as unknown as RigDef;
  } else {
    const trim = (TRIMS.find((t) => t.id === cosmetics.trim) ?? TRIMS[0]).trim;
    rig = { ...DUELIST_FRONT_RIG, palette: { chassis: '#0b0f17', chassisHi: '#111723', chassisLo: trim, trim, trimLo: trimLo(trim), core: '#ffffff' } };
  }
  wrap.classList.toggle('hologram', arch !== 'duelist');
  svg.replaceChildren();
  view = new SvgRig(svg, rig);
  draw(performance.now());
  if (!first) {
    wrap.classList.remove('remat');
    void wrap.offsetWidth; // restart the CSS animation
    wrap.classList.add('remat');
  }
}

function draw(now: number) {
  view?.render(menuFrame(still() ? 0 : (now - t0) / 1000, rig), 240, 500, 1, 2.4);
}

/** Animate while the menu is on screen; stop when it isn't. */
export function runHero(visible: boolean) {
  cancelAnimationFrame(raf);
  if (!visible || still()) return;
  const tick = (now: number) => {
    draw(now);
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
}
