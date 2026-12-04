// Lobby loadout picker: three slot cards and a perk grid. Self-contained so the lobby
// only has to give it a container, the fighter, what is unlocked, and a change callback.

import type { Arch } from '../shared/sim';
import { MAX_PERKS, PERKS, PerkDef, perkById, sanitizePerks } from '../shared/perks';

export interface PerkPickerOpts {
  el: HTMLElement;
  arch: Arch;
  perks: string[];
  isUnlocked: (p: PerkDef) => boolean;
  /** False while a match runs or when the host turned perks off. */
  editable: boolean;
  onChange: (perks: string[]) => void;
}

const TAG_LABEL: Record<PerkDef['tag'], string> = {
  dash: 'Dash', guard: 'Guard', weight: 'Weight', output: 'Output', target: 'Target', combo: 'Combo', weapon: 'Weapon', heavy: 'Heavy',
};
// Mirrored pairs sit next to each other in the grid.
const TAG_ORDER: PerkDef['tag'][] = ['dash', 'guard', 'weight', 'combo', 'heavy', 'weapon', 'target', 'output'];

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Short label for showing other players' builds in the lobby list. */
export function perkShortNames(ids: readonly string[]): string {
  return ids.map((id) => perkById(id)?.name).filter(Boolean).join(' · ');
}

export function renderPerkPicker(o: PerkPickerOpts) {
  let open = false;
  let perks = sanitizePerks(o.perks, o.arch).filter((id) => o.isUnlocked(perkById(id)!));

  const set = (next: string[]) => {
    perks = sanitizePerks(next, o.arch);
    o.onChange(perks);
    draw();
  };

  const toggle = (p: PerkDef) => {
    if (perks.includes(p.id)) return set(perks.filter((id) => id !== p.id));
    const sameTag = perks.findIndex((id) => perkById(id)!.tag === p.tag);
    if (sameTag >= 0) {
      const next = [...perks];
      next[sameTag] = p.id; // swap within the tag
      return set(next);
    }
    if (perks.length < MAX_PERKS) set([...perks, p.id]);
  };

  function draw() {
    const slots = Array.from({ length: MAX_PERKS }, (_, i) => {
      const p = perks[i] ? perkById(perks[i]) : undefined;
      if (!p) return `<button class="perk-slot empty" data-slot="${i}" ${o.editable ? '' : 'disabled'}><b>Empty</b><small>Pick a perk</small></button>`;
      return `<button class="perk-slot" data-slot="${i}" ${o.editable ? '' : 'disabled'}><span class="perk-tag">${TAG_LABEL[p.tag]}</span><b>${esc(p.name)}</b><small class="plus">+ ${esc(p.plus)}</small><small class="minus">− ${esc(p.minus)}</small></button>`;
    }).join('');

    const grid = !open ? '' : `<div class="perk-grid">${TAG_ORDER.flatMap((tag) => PERKS.filter((p) => p.tag === tag)).map((p) => {
      const excluded = p.excludes?.includes(o.arch);
      const locked = !o.isUnlocked(p);
      const on = perks.includes(p.id);
      const state = excluded ? 'Not for this fighter' : locked ? `Account level ${p.level}` : on ? 'Equipped' : '';
      const off = excluded || locked;
      return `<button class="perk-card ${on ? 'on' : ''} ${off ? 'locked' : ''}" data-perk="${p.id}" ${off ? 'disabled' : ''}>
        <span class="perk-tag">${TAG_LABEL[p.tag]}</span><b>${esc(p.name)}</b>
        <small class="plus">+ ${esc(p.plus)}</small><small class="minus">− ${esc(p.minus)}</small>
        ${state ? `<small class="perk-state">${state}</small>` : ''}</button>`;
    }).join('')}</div>`;

    o.el.innerHTML = `<div class="perk-slots">${slots}</div>${grid}${o.editable ? `<button class="link perk-toggle">${open ? 'Done' : 'Change perks'}</button>` : ''}`;
    o.el.querySelectorAll<HTMLButtonElement>('.perk-slot').forEach((b) => b.addEventListener('click', () => { open = true; draw(); }));
    o.el.querySelector('.perk-toggle')?.addEventListener('click', () => { open = !open; draw(); });
    o.el.querySelectorAll<HTMLButtonElement>('.perk-card').forEach((b) => b.addEventListener('click', () => toggle(perkById(b.dataset.perk!)!)));
  }

  draw();
  return { get perks() { return perks; } };
}
