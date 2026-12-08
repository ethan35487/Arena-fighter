/** DOM/SVG renderer for a rig (used by the preview page and menus/character select). */
import { FrameState, RigDef, TRAIL_LIFE, glowFilter, partMarkup, paint } from './core';

const NS = 'http://www.w3.org/2000/svg';
let uid = 0;

export interface SvgRigOptions {
  showHitbox?: boolean;
  showBones?: boolean;
}

export class SvgRig {
  readonly g: SVGGElement;
  private parts: { id: string; z: number; el: SVGGElement; cold?: SVGGElement; hot?: SVGGElement }[] = [];
  private orderSig = '';
  private trail!: SVGGElement;
  private strips: SVGPathElement[] = [];
  private hit: SVGPolygonElement;
  private hurt: SVGRectElement;
  private bones: SVGGElement;
  readonly glowId: string;

  constructor(svg: SVGSVGElement, public rig: RigDef) {
    this.glowId = `neon${uid++}`;
    const defs = document.createElementNS(NS, 'defs');
    defs.innerHTML = glowFilter(this.glowId) +
      `<linearGradient id="${this.glowId}trail" x1="0" x2="1"><stop offset="0" stop-color="${rig.palette.core}" stop-opacity="0.95"/>` +
      `<stop offset="1" stop-color="${rig.palette.trim}" stop-opacity="0.1"/></linearGradient>`;
    svg.appendChild(defs);

    this.g = document.createElementNS(NS, 'g');
    svg.appendChild(this.g);
    this.hurt = document.createElementNS(NS, 'rect');
    this.hurt.setAttribute('fill', 'none');
    this.hurt.setAttribute('stroke', '#7fd1ff');
    this.hurt.setAttribute('stroke-dasharray', '4 3');
    this.hurt.setAttribute('opacity', '0.5');
    this.g.appendChild(this.hurt);

    const sorted = rig.bones.filter((b) => b.part).sort((a, b) => (a.z ?? 0) - (b.z ?? 0));
    for (const b of sorted) {
      const el = document.createElementNS(NS, 'g');
      el.setAttribute('id', `${rig.name}.${b.id}`);
      el.dataset.bone = b.id;
      const part = rig.parts[b.part!];
      if (part.hot) {
        const cold = document.createElementNS(NS, 'g');
        cold.innerHTML = partMarkup(rig, b, false, this.glowId);
        const hot = document.createElementNS(NS, 'g');
        hot.innerHTML = partMarkup(rig, b, true, this.glowId);
        hot.setAttribute('filter', `url(#${this.glowId})`);
        el.append(cold, hot);
        this.parts.push({ id: b.id, z: b.z ?? 0, el, cold, hot });
      } else {
        el.innerHTML = partMarkup(rig, b, false, this.glowId);
        this.parts.push({ id: b.id, z: b.z ?? 0, el });
      }
      this.g.appendChild(el);
      if (b.id === 'katana') {
        // smear ribbon sits just under the weapon
        this.trail = document.createElementNS(NS, 'g');
        this.trail.setAttribute('filter', `url(#${this.glowId})`);
        this.g.insertBefore(this.trail, el);
      }
    }
    if (!this.trail) {
      this.trail = document.createElementNS(NS, 'g');
      this.g.appendChild(this.trail);
    }
    this.hit = document.createElementNS(NS, 'polygon');
    this.hit.setAttribute('fill', paint('{core}', rig.palette));
    this.hit.setAttribute('fill-opacity', '0.35');
    this.hit.setAttribute('stroke', paint('{core}', rig.palette));
    this.hit.setAttribute('stroke-width', '1.5');
    this.g.appendChild(this.hit);
    this.bones = document.createElementNS(NS, 'g');
    this.g.appendChild(this.bones);
  }

  render(s: FrameState, x: number, y: number, facing: 1 | -1, scale = 1, opts: SvgRigOptions = {}) {
    this.g.setAttribute('transform', `translate(${x} ${y}) scale(${facing * scale} ${scale})`);
    // draw order can change per pose (sword arm passing behind the body)
    const zOf = (p: { id: string; z: number }) => s.z[p.id] ?? p.z;
    const sig = this.parts.map((p) => zOf(p)).join(',');
    if (sig !== this.orderSig) {
      this.orderSig = sig;
      const tb = this.rig.trail?.bone;
      const trailZ = Math.min(...this.parts.filter((p) => p.id === tb || p.id === 'katana').map(zOf)) - 0.5;
      const items: [number, Element][] = this.parts.map((p) => [zOf(p), p.el]);
      items.push([trailZ, this.trail]);
      items.sort((a, b) => a[0] - b[0]);
      for (const [, el] of items) this.g.insertBefore(el, this.hit);
    }
    for (const p of this.parts) {
      const w = s.world[p.id];
      const sx = w.sx ?? 1;
      p.el.setAttribute('transform', `translate(${w.x.toFixed(2)} ${w.y.toFixed(2)}) rotate(${(-w.rot).toFixed(2)})${sx !== 1 ? ` scale(${sx.toFixed(3)} 1)` : ''}`);
      if (p.hot && p.cold) {
        p.hot.style.display = s.hot ? '' : 'none';
        p.cold.style.display = s.hot ? 'none' : '';
      }
    }
    // smear: quad strip through recent blade samples, newest first
    // one quad per sample pair: white-hot at the blade, fading to trim as it ages
    const tr = s.trail;
    const n = Math.max(0, tr.length - 1);
    while (this.strips.length < n) {
      const p = document.createElementNS(NS, 'path');
      this.trail.appendChild(p);
      this.strips.push(p);
    }
    const core = this.rig.palette.core;
    const trim = this.rig.palette.trim;
    this.strips.forEach((p, i) => {
      if (i >= n) { p.style.display = 'none'; return; }
      const a = tr[i];
      const b = tr[i + 1];
      const life = 1 - Math.min(1, b.age / TRAIL_LIFE);
      const f = (q: number[]) => `${q[0].toFixed(1)},${q[1].toFixed(1)}`;
      p.setAttribute('d', `M${f(a.tip)}L${f(b.tip)}L${f(b.base)}L${f(a.base)}Z`);
      p.setAttribute('fill', life > 0.6 ? core : trim);
      p.setAttribute('fill-opacity', (0.85 * life * life).toFixed(3));
      p.style.display = '';
    });

    if (opts.showHitbox && s.hitbox) {
      this.hit.setAttribute('points', s.hitbox.map((p) => p.join(',')).join(' '));
      this.hit.style.display = '';
    } else this.hit.style.display = 'none';

    const hb = this.rig.hurtbox;
    this.hurt.style.display = opts.showHitbox ? '' : 'none';
    this.hurt.setAttribute('x', String(hb.x));
    this.hurt.setAttribute('y', String(hb.y));
    this.hurt.setAttribute('width', String(hb.w));
    this.hurt.setAttribute('height', String(hb.h));

    if (opts.showBones) {
      let html = '';
      for (const b of this.rig.bones) {
        const w = s.world[b.id];
        if (b.parent) {
          const p = s.world[b.parent];
          html += `<line x1="${p.x}" y1="${p.y}" x2="${w.x}" y2="${w.y}" stroke="#9fe8ff" stroke-width="1" opacity=".8"/>`;
        }
        html += `<circle cx="${w.x}" cy="${w.y}" r="2.2" fill="#9fe8ff"/>`;
      }
      this.bones.innerHTML = html;
      this.bones.style.display = '';
    } else this.bones.style.display = 'none';
  }
}
