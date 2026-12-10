// Lobby loadout picker: three slots, click one to see only the perks that fit it, plus
// ready-made presets. Self-contained so the lobby only has to give it a container, the
// fighter, what is unlocked, and a change callback.

import type { Arch } from '../shared/sim';
import { MAX_PERKS, PERKS, PERK_PRESETS, PerkDef, perkById, sanitizePerks } from '../shared/perks';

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
  dash: 'Dash', guard: 'Guard', weight: 'Weight', output: 'Output', target: 'Target', combo: 'Combo', heavy: 'Heavy',
};

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Short label for showing other players' builds in the lobby list. */
export function perkShortNames(ids: readonly string[]): string {
  return ids.map((id) => perkById(id)?.name).filter(Boolean).join(' · ');
}

export function renderPerkPicker(o: PerkPickerOpts) {
  /** Slot being edited; its candidate perks are shown below the slots. */
  let active: number | null = null;
  let perks = sanitizePerks(o.perks, o.arch).filter((id) => o.isUnlocked(perkById(id)!));

  const set = (next: string[]) => {
    perks = sanitizePerks(next, o.arch);
    o.onChange(perks);
    draw();
  };

  const putInSlot = (slot: number, id: string | null) => {
    const next = [...perks];
    if (id) next[slot] = id;
    else next.splice(slot, 1);
    active = null;
    set(next.filter(Boolean));
  };

  const card = (p: PerkDef, state: string, cls = '') =>
    `<button class="perk-card ${cls}" data-perk="${p.id}" ${cls.includes('locked') ? 'disabled' : ''}>
      <span class="perk-tag">${TAG_LABEL[p.tag]}</span><b>${esc(p.name)}</b>
      <small class="plus">+ ${esc(p.plus)}</small><small class="minus">− ${esc(p.minus)}</small>
      ${state ? `<small class="perk-state">${state}</small>` : ''}</button>`;

  function candidates(slot: number): string {
    const others = new Set(perks.filter((_, i) => i !== slot).map((id) => perkById(id)!.tag));
    const usable = PERKS.filter((p) => !p.excludes?.includes(o.arch) && !others.has(p.tag));
    const open = usable.filter((p) => o.isUnlocked(p)).map((p) => card(p, perks[slot] === p.id ? 'Equipped' : '', perks[slot] === p.id ? 'on' : '')).join('');
    const locked = usable.filter((p) => !o.isUnlocked(p)).sort((a, b) => a.level - b.level).map((p) => card(p, `Unlocks at account level ${p.level}`, 'locked')).join('');
    const clear = perks[slot] ? '<button class="link perk-clear">Empty this slot</button>' : '';
    return `<span class="perk-tag perk-pick">Slot ${slot + 1}: pick a perk (one per type)</span><div class="perk-grid">${open}${locked}</div>${clear}`;
  }

  function presets(): string {
    return `<div class="perk-presets"><span class="perk-tag">Quick builds</span>${PERK_PRESETS.map((pr, i) => {
      const ok = pr.perks.every((id) => o.isUnlocked(perkById(id)!));
      return `<button class="perk-preset" data-preset="${i}" ${ok ? '' : 'disabled'} title="${esc(pr.blurb)}"><b>${pr.name}</b><small>${ok ? esc(pr.blurb) : `Needs account level ${Math.max(...pr.perks.map((id) => perkById(id)!.level))}`}</small></button>`;
    }).join('')}</div>`;
  }

  function draw() {
    const slots = Array.from({ length: MAX_PERKS }, (_, i) => {
      const p = perks[i] ? perkById(perks[i]) : undefined;
      const on = active === i ? 'active' : '';
      const dis = o.editable ? '' : 'disabled';
      if (!p) return `<button class="perk-slot empty ${on}" data-slot="${i}" ${dis}><span class="perk-tag">Slot ${i + 1}</span><b>Empty</b><small>Click to choose</small></button>`;
      return `<button class="perk-slot ${on}" data-slot="${i}" ${dis}><span class="perk-tag">${TAG_LABEL[p.tag]}</span><b>${esc(p.name)}</b><small class="plus">+ ${esc(p.plus)}</small><small class="minus">− ${esc(p.minus)}</small></button>`;
    }).join('');

    o.el.innerHTML = `<div class="perk-slots">${slots}</div>${o.editable ? (active === null ? presets() : candidates(active)) : ''}`;
    o.el.querySelectorAll<HTMLButtonElement>('.perk-slot').forEach((b) => b.addEventListener('click', () => {
      const i = Number(b.dataset.slot);
      active = active === i ? null : i;
      draw();
    }));
    o.el.querySelectorAll<HTMLButtonElement>('.perk-card').forEach((b) => b.addEventListener('click', () => putInSlot(active!, b.dataset.perk!)));
    o.el.querySelector('.perk-clear')?.addEventListener('click', () => putInSlot(active!, null));
    o.el.querySelectorAll<HTMLButtonElement>('.perk-preset').forEach((b) => b.addEventListener('click', () => set([...PERK_PRESETS[Number(b.dataset.preset)].perks])));
  }

  draw();
  return { get perks() { return perks; } };
}
