// The player's fighter on the main menu and in the room lobby: the front-facing rig of their
// selected fighter, in their own cosmetics, holding a guard. Only the Duelist has a rig so far;
// other fighters show a trim-coloured hologram of the same frame until theirs is built.
// The idle plays even under prefers-reduced-motion: it is a slow, low-amplitude weight shift
// with no flashes or parallax, and many managed (school) PCs force that setting on, which used
// to freeze the fighter. Only the rebuild glitch is dropped for reduced motion (style.css).
import { SvgRig } from '../rig/svgRenderer';
import type { RigDef } from '../rig/core';
import { DUELIST_FRONT_RIG, menuFrame } from '../fighters/duelistFront';
import { applyCosmetics, Cosmetic, CosmeticSlot, RigLike, TRIMS, trimLo } from '../shared/cosmetics';
import type { Arch } from '../shared/sim';

/** Where the rig's root sits in the 480 × 520 viewBox, and its scale. */
const ORIGIN_X = 240; // px
const ORIGIN_Y = 500; // px
const SCALE = 2.4;

/** The rig for this arch and loadout. */
function heroRig(arch: Arch, cosmetics: Partial<Record<CosmeticSlot, string>>, allowed: (c: Cosmetic) => boolean): RigDef {
  if (arch === 'duelist') {
    // Palette slots (trim, chassis) and seam width apply. Visor and seam art are drawn side-on, so they wait for front versions.
    return applyCosmetics(DUELIST_FRONT_RIG as unknown as RigLike, cosmetics, allowed).rig as unknown as RigDef;
  }
  const trim = (TRIMS.find((t) => t.id === cosmetics.trim) ?? TRIMS[0]).trim;
  return { ...DUELIST_FRONT_RIG, palette: { chassis: '#0b0f17', chassisHi: '#111723', chassisLo: trim, trim, trimLo: trimLo(trim), core: '#ffffff' } };
}

/** One fighter view bound to an <svg> (viewBox 0 0 480 520) inside a .hero-frame. */
export class HeroView {
  private view: SvgRig | null = null;
  private rig: RigDef = DUELIST_FRONT_RIG;
  private sig = '';
  private t0 = performance.now();
  private raf = 0;

  constructor(private readonly svg: SVGSVGElement, private readonly wrap: HTMLElement) {}

  /** Rebuild the fighter for this arch and loadout. A change plays the hard-light rebuild effect. */
  set(arch: Arch, cosmetics: Partial<Record<CosmeticSlot, string>>, allowed: (c: Cosmetic) => boolean) {
    const next = JSON.stringify([arch, cosmetics]);
    if (next === this.sig) return;
    const first = this.sig === '';
    this.sig = next;
    this.rig = heroRig(arch, cosmetics, allowed);
    this.wrap.classList.toggle('hologram', arch !== 'duelist');
    this.svg.replaceChildren();
    this.view = new SvgRig(this.svg, this.rig);
    this.draw(performance.now());
    if (!first) {
      this.wrap.classList.remove('remat');
      void this.wrap.offsetWidth; // restart the CSS animation
      this.wrap.classList.add('remat');
    }
  }

  /** Animate while the view is on screen; stop when it isn't. */
  run(visible: boolean) {
    cancelAnimationFrame(this.raf);
    if (!visible) return;
    const tick = (now: number) => {
      this.draw(now);
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  private draw(now: number) {
    this.view?.render(menuFrame((now - this.t0) / 1000, this.rig), ORIGIN_X, ORIGIN_Y, 1, SCALE);
  }
}
