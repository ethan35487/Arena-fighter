// Training screen: drill select, the coach HUD over the game canvas, and the 60 Hz local run.
// The drills themselves (goals, bots, demos) live in src/shared/training.ts; cleared drills and the
// completion reward are saved in the profile (src/shared/trainingReward.ts).

import type Phaser from 'phaser';
import type { Arch, GameEvent, GameState } from '../shared/sim';
import type { Profile } from '../shared/progression';
import { claimReward, clearedCount, markCleared, rewardClaimed, rewardNames, rewardOptions, trainingComplete, TRAINING_IDS } from '../shared/trainingReward';
import { PLAYER_H } from '../shared/stage';
import { PERFECT_PARRY } from '../shared/sim';
import { CORE_DRILLS, DRILLS, OPTIONAL_CHAPTERS, TrainingRun, GATES, LOW_PLATFORMS, ME } from '../shared/training';
import { playChime } from './audio';
import { TRIMS, TRIM_CSS } from './render';
import type { Keyboard } from './keys';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const pad = (n: number) => String(n).padStart(2, '0');
const esc = (t: string) => t.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const NAME_CSS: Record<string, string> = { Cyan: TRIM_CSS[1], Amber: TRIM_CSS[4] };
/** Key names inside a goal's brackets, like "(W, then J)", become keycaps. */
const KEY_RE = /\b(Shift|[WASDJKLI])\b/g;
/** Goal text tokens like {Cyan} become the bot's name in its trim colour; keys in brackets become keycaps. */
const rich = (t: string) => t
  .replace(/\(([^)]*)\)/g, (_, inner: string) => `<span class="keys">(${inner.replace(KEY_RE, '<kbd>$1</kbd>')})</span>`)
  .replace(/\{(\w+)\}/g, (_, n: string) => `<b style="color:${NAME_CSS[n] ?? '#fff'}">${n}</b>`);
/** Seconds without goal progress before the coach offers the demo (or repeats the hint). */
const NUDGE_S = 8;
type ToastKind = 'line' | 'big' | 'hint';
/** How long each kind of coach line stays up (s). */
const TOAST_S: Record<ToastKind, number> = { line: 2.4, big: 1.6, hint: 4.5 };
/** Coach blips: a step of a goal, a finished goal, a cleared drill (Hz). */
const CHIMES = { tick: [660], goal: [880, 1320], clear: [523, 784, 1047, 1568] };
const WHITE = 0xffffff;
const PINK = TRIMS[0];
/** Keycap label -> key codes that light it up. */
const CAPS: Record<string, string[]> = {
  A: ['KeyA', 'ArrowLeft'], D: ['KeyD', 'ArrowRight'], W: ['KeyW', 'ArrowUp', 'Space'], S: ['KeyS', 'ArrowDown'],
  Shift: ['ShiftLeft', 'ShiftRight', 'KeyO'], J: ['KeyJ'], K: ['KeyK'], L: ['KeyL'], I: ['KeyI'],
};

export interface TrainingDeps {
  keys: Keyboard;
  /** Show the game screen with the Phaser canvas running, and return the scene. */
  enterGame: () => { extraDraw: ((g: Phaser.GameObjects.Graphics, s: GameState) => void) | null; myId: number; playEvents(ev: GameEvent[], s: GameState): void };
  /** Back to the main menu. */
  exit: () => void;
  /** The saved profile (cleared drills and the reward live in it), the setter saves it, and the fighter picked. */
  profile: () => Profile;
  setProfile: (p: Profile) => void;
  arch: () => Arch;
}

export class Training {
  run: TrainingRun | null = null;
  active = false;
  private paused = true;
  private clearing = 0;
  private times: (number | undefined)[] = [];
  private toastT = 0;
  private toastMsg = '';
  private down = new Set<string>();
  private muted = false;
  /** The HUD is showing its stuck state (hint lit, Show me pulsing). */
  private stuck = false;
  private scene: ReturnType<TrainingDeps['enterGame']> | null = null;
  private pick: { look: string | null; ability: string | null } = { look: null, ability: null };

  constructor(private deps: TrainingDeps) {
    window.addEventListener('keydown', (e) => this.onKey(e));
    window.addEventListener('keyup', (e) => { this.down.delete(e.code); this.renderKeys(); });
    window.addEventListener('blur', () => { this.down.clear(); this.renderKeys(); });
    $('tr-start').addEventListener('click', () => this.start(0));
    $('tr-again').addEventListener('click', () => { this.times = []; this.start(0); });
    $('tr-pick').addEventListener('click', () => this.openMenu());
    $('tr-quit').addEventListener('click', () => this.close());
    $('tr-quit2').addEventListener('click', () => this.close());
    $('tr-showme').addEventListener('click', () => this.demo());
    $('tr-restart').addEventListener('click', () => this.restart());
    $('tr-skip').addEventListener('click', () => this.next());
    $('tr-drills').addEventListener('click', () => this.openMenu());
    $('tr-rw-back').addEventListener('click', () => this.openMenu());
    $('tr-rw-ok').addEventListener('click', () => this.claim());
  }

  get state(): GameState | null { return this.run?.state ?? null; }

  /** Open Training on its drill select. */
  open() {
    this.active = true;
    this.scene = this.deps.enterGame();
    this.scene.myId = ME;
    this.scene.extraDraw = (g, s) => this.draw(g, s);
    document.body.classList.add('training');
    this.deps.keys.enabled = true;
    if (!this.run) this.run = new TrainingRun(0, { tapJump: this.deps.keys.tapJump });
    this.openMenu();
  }

  close() {
    this.active = false;
    this.run = null;
    if (this.scene) this.scene.extraDraw = null;
    document.body.classList.remove('training');
    $('tr-menu').classList.add('hidden');
    $('tr-done').classList.add('hidden');
    $('tr-reward').classList.add('hidden');
    if (location.hash === '#training') history.replaceState(null, '', location.pathname + location.search);
    this.deps.exit();
    window.dispatchEvent(new CustomEvent('arena:training-closed'));
  }

  private openMenu() {
    this.paused = true;
    this.run?.stopDemo();
    $('tr-hud').classList.add('hidden');
    $('tr-done').classList.add('hidden');
    $('tr-reward').classList.add('hidden');
    $('tr-menu').classList.remove('hidden');
    const cleared = this.deps.profile().training?.cleared ?? [];
    const head = (i: number) => {
      const ch = DRILLS[i].chapter;
      return ch in OPTIONAL_CHAPTERS && DRILLS[i - 1]?.chapter !== ch ? `<li class="tr-sec"><b>${ch}</b> ${OPTIONAL_CHAPTERS[ch]}</li>` : '';
    };
    $('tr-list').innerHTML = DRILLS.map((d, i) => `${head(i)}<li><button data-drill="${i}"><span class="num">${pad(i + 1)}</span><span>${d.title}<small>${d.chapter}${cleared.includes(d.id) ? ' · cleared' : ''}</small></span></button></li>`).join('');
    this.renderRewardBoxes();
    $('tr-list').querySelectorAll<HTMLButtonElement>('[data-drill]').forEach((b) => b.addEventListener('click', () => this.start(+b.dataset.drill!)));
    $('tr-start').focus();
  }

  start(i: number) {
    this.run = new TrainingRun(i, { tapJump: this.deps.keys.tapJump });
    this.stuck = false;
    $('tr-hud').classList.remove('stuck');
    this.paused = false;
    this.clearing = 0;
    $('tr-menu').classList.add('hidden');
    $('tr-done').classList.add('hidden');
    $('tr-hud').classList.remove('hidden');
    (document.activeElement as HTMLElement | null)?.blur?.();
    this.renderGoals();
    this.renderProgress();
    this.flash('tr-title', `<span class="ch">${this.run.drill.chapter.toUpperCase()}</span><span class="tt">${this.run.drill.title}</span>`);
  }
  private restart() { if (this.run) this.start(this.run.index); }
  private next() {
    if (!this.run) return;
    const lastCore = this.run.index === CORE_DRILLS.length - 1;
    if (lastCore || this.run.index >= DRILLS.length - 1) this.finish();
    else this.start(this.run.index + 1);
  }
  private demo() {
    if (!this.run?.drill.demo || this.paused) return;
    this.run.startDemo();
    $('tr-demo').classList.add('on');
  }

  private finish() {
    this.paused = true;
    $('tr-hud').classList.add('hidden');
    const total = this.times.reduce<number>((a, b) => a + (b ?? 0), 0);
    $('tr-total').textContent = `${Math.floor(total / 60)}:${pad(Math.round(total % 60))}`;
    $('tr-times').innerHTML = DRILLS.map((d, i) => d.chapter in OPTIONAL_CHAPTERS && this.times[i] === undefined ? '' : `<li><span>${pad(i + 1)} ${d.title}</span><b>${this.times[i] !== undefined ? this.times[i]!.toFixed(1) + ' s' : 'skipped'}</b></li>`).join('');
    $('tr-done').classList.remove('hidden');
    this.renderRewardBoxes();
    $('tr-again').focus();
  }

  /** The reward line on the menu and done screens: progress, a Claim button, or what was picked. */
  private renderRewardBoxes() {
    const p = this.deps.profile();
    const n = clearedCount(p), total = TRAINING_IDS.length;
    const html = rewardClaimed(p)
      ? `<b>Reward claimed:</b> ${rewardNames(p).map(esc).join(' + ')}`
      : trainingComplete(p)
        ? `<b>Every drill cleared.</b> Pick one cosmetic and one perk or move.<br><button class="primary" data-claim>Pick your reward</button>`
        : `<b>Reward:</b> clear every drill (${n}/${total}) to pick one cosmetic and one perk or move.<div class="bar"><i style="width:${(100 * n) / total}%"></i></div>`;
    document.querySelectorAll<HTMLElement>('[data-reward]').forEach((el) => {
      el.innerHTML = html;
      el.querySelector('[data-claim]')?.addEventListener('click', () => this.openReward());
    });
  }

  private openReward() {
    const o = rewardOptions(this.deps.profile(), this.deps.arch());
    this.pick = { look: null, ability: null };
    const opt = (kind: 'look' | 'ability', u: { id: string; name: string; desc: string; level: number }) =>
      `<button role="radio" aria-checked="false" data-kind="${kind}" data-id="${esc(u.id)}">${esc(u.name)}<small>${esc(u.desc)} · normally Lv ${u.level}</small></button>`;
    $('tr-rw-looks').innerHTML = o.cosmetics.map((c) => opt('look', c)).join('') || '<p class="muted">You already own every cosmetic.</p>';
    $('tr-rw-abil').innerHTML = o.abilities.map((u) => opt('ability', u)).join('') || '<p class="muted">You already own every perk and move.</p>';
    if (!o.cosmetics.length) this.pick.look = '';
    if (!o.abilities.length) this.pick.ability = '';
    document.querySelectorAll<HTMLButtonElement>('#tr-reward [data-kind]').forEach((b) => b.addEventListener('click', () => {
      const kind = b.dataset.kind as 'look' | 'ability';
      this.pick[kind] = b.dataset.id!;
      b.parentElement!.querySelectorAll('button').forEach((x) => { x.classList.toggle('sel', x === b); x.setAttribute('aria-checked', String(x === b)); });
      this.updateClaim();
    }));
    this.updateClaim();
    $('tr-menu').classList.add('hidden');
    $('tr-done').classList.add('hidden');
    $('tr-reward').classList.remove('hidden');
  }

  private updateClaim() {
    $<HTMLButtonElement>('tr-rw-ok').disabled = this.pick.look === null || this.pick.ability === null || (!this.pick.look && !this.pick.ability);
  }

  private claim() {
    const next = claimReward(this.deps.profile(), this.deps.arch(), this.pick.look || null, this.pick.ability || null);
    if (!next) return;
    this.deps.setProfile(next);
    this.sfx('clear');
    this.openMenu();
  }

  private onKey(e: KeyboardEvent) {
    if (!this.active || e.repeat) return;
    if (e.target instanceof HTMLInputElement) return;
    this.down.add(e.code);
    this.renderKeys();
    if (e.code === 'Escape') {
      e.preventDefault();
      if (!$('tr-menu').classList.contains('hidden')) this.close();
      else this.openMenu();
      return;
    }
    if (this.paused) {
      if (e.code === 'Enter' && !$('tr-menu').classList.contains('hidden') && !(e.target instanceof HTMLButtonElement)) this.start(0);
      return;
    }
    if (this.deps.keys.isBound(e.code)) return; // game keys are never shortcuts (rebinding can claim any of these)
    if (e.code === 'KeyF') this.demo();
    if (e.code === 'KeyR') this.restart();
    if (e.code === 'KeyN') this.next();
    if (e.code === 'KeyM') { this.muted = !this.muted; this.toast(this.muted ? 'Sound off (M)' : 'Sound on'); }
  }

  /** One 60 Hz step, called from the game loop. */
  tick(mask: number, dt: number) {
    const run = this.run;
    if (!run || !this.active) return;
    if (this.clearing > 0) {
      this.clearing -= dt;
      if (this.clearing <= 0) this.next();
    }
    if (this.toastT > 0 && (this.toastT -= dt) <= 0) $('tr-toast').classList.remove('on');
    if (this.paused) return;
    const wasDemo = run.demoOn;
    const ev = run.tick(mask); // controls stay live through the CLEAR banner
    if (ev.length) this.scene?.playEvents(ev, run.state);
    if (wasDemo && !run.demoOn) $('tr-demo').classList.remove('on');
    for (const t of run.toasts) this.toast(rich(t.msg), t.big ? 'big' : 'line');
    const stuckNow = run.stuck && !this.stuck;
    if (stuckNow || run.idleFrames === 60 * NUDGE_S) this.nudge();
    if (run.stuck !== this.stuck) { this.stuck = run.stuck; $('tr-hud').classList.toggle('stuck', this.stuck); }
    if (run.justDone.length) {
      const fin = run.justDone.filter(Boolean);
      this.sfx(fin.length ? 'goal' : 'tick');
      this.renderGoals(fin[0]);
    }
    if (run.cleared && this.clearing <= 0) this.clear();
  }

  /** Missed a few times, or idle a while: say the drill's hint out loud and point at the demo. */
  private nudge() {
    const d = this.run!.drill;
    const tip = d.hint ? rich(d.hint) : '';
    if (d.demo) this.toast(`${tip ? `${tip} · ` : ''}Stuck? Press <kbd>F</kbd> to watch it once`, 'hint');
    else if (tip) this.toast(tip, 'hint');
  }

  private clear() {
    const run = this.run!;
    const secs = run.frames / 60;
    this.times[run.index] = secs;
    const before = this.deps.profile();
    const after = markCleared(before, run.drill.id);
    if (after !== before) this.deps.setProfile(after);
    const unlocked = !trainingComplete(before) && trainingComplete(after);
    this.clearing = 1.5;
    this.sfx('clear');
    const last = run.index === CORE_DRILLS.length - 1;
    this.flash('tr-banner', `<span class="big">${last ? 'TRAINING CLEAR' : 'CLEAR'}</span><span class="sub">${run.drill.title} · ${secs.toFixed(1)} s${unlocked ? ' · REWARD UNLOCKED' : ''}</span>`);
    this.renderProgress();
  }

  private flash(id: string, html: string) {
    const el = $(id);
    el.innerHTML = html;
    el.classList.remove('go');
    void el.offsetWidth;
    el.classList.add('go');
  }

  /** A coach line: 'line' (a miss or a note), 'big' (a moment: guard broken) or 'hint' (how to do it, stays longer). */
  private toast(html: string, kind: ToastKind = 'line') {
    if (html === this.toastMsg && this.toastT > 0) return;
    if (this.toastT > 1.4 && kind === 'line') return; // don't stomp a fresh line
    this.toastMsg = html;
    this.toastT = TOAST_S[kind];
    const el = $('tr-toast');
    el.innerHTML = html;
    el.classList.toggle('big', kind === 'big');
    el.classList.toggle('hint', kind === 'hint');
    el.classList.add('on');
  }

  private renderGoals(popId?: string) {
    const run = this.run!;
    const d = run.drill;
    $('tr-chapter').textContent = `${pad(run.index + 1)} / ${pad(DRILLS.length)} · ${d.chapter}`;
    $('tr-name').textContent = d.title;
    $('tr-why').textContent = d.why;
    const current = d.goals.find((g) => run.unlocked(g) && !run.done(g.id)); // the one to do next
    $('tr-goals').innerHTML = d.goals.map((g) => {
      const n = run.prog[g.id] ?? 0, need = run.need(g);
      const now = g === current;
      const cls = [n >= need ? 'ok' : '', run.unlocked(g) ? '' : 'lock', popId === g.id ? 'pop' : '', now ? 'now' : ''].join(' ');
      return `<li class="${cls}"><i></i><span>${rich(g.text)}</span>${need > 1 ? `<span class="n">${n}/${need}</span>` : ''}</li>`;
    }).join('');
    $('tr-keys').innerHTML = d.keys.map((k) => `<kbd data-k="${k}">${k}</kbd>`).join('');
    $('tr-hint').innerHTML = d.hint ? rich(d.hint) : '';
    $('tr-showme').classList.toggle('hidden', !d.demo);
    this.renderKeys();
  }
  private renderProgress() {
    const at = this.run?.index ?? -1;
    $('tr-prog').innerHTML = DRILLS.map((d, i) => `<i class="${this.times[i] !== undefined ? 'ok' : ''}${i === at ? ' cur' : ''}" title="${d.title}"></i>`).join('');
  }
  private renderKeys() {
    $('tr-keys').querySelectorAll<HTMLElement>('kbd').forEach((k) => k.classList.toggle('on', (CAPS[k.dataset.k!] ?? []).some((c) => this.down.has(c))));
  }

  /** World-space art: the first drill's gates and glowing platforms, and the parry drill's timing ring. */
  private draw(g: Phaser.GameObjects.Graphics, s: GameState) {
    const run = this.run;
    if (!run || this.paused) return;
    const t = s.frame / 60;
    if (run.drill.id === 'move') {
      const floor = 640;
      GATES.forEach((x, i) => {
        const hit = i === 0 ? run.flags.gateL : run.flags.gateR;
        const a = hit ? 0.3 : 0.6 + 0.25 * Math.sin(t * 5);
        const c = hit ? WHITE : PINK;
        g.fillStyle(c, a * 0.15).fillRect(x - 14, floor - 190, 28, 190);
        g.fillStyle(c, a).fillRect(x - 3, floor - 190, 6, 190);
        g.lineStyle(3, c, a).lineBetween(x - 18, floor - 196, x + 18, floor - 196);
      });
      if (!run.done('plat')) for (const p of LOW_PLATFORMS) g.fillStyle(PINK, 0.35 + 0.3 * Math.sin(t * 5)).fillRect(p.x1, p.y - 4, p.x2 - p.x1, 8);
    }
    if (run.drill.ring) {
      // training wheels: a ring closes on the attacker's swing and turns white when it's time to tap L
      for (const { p, left } of run.incoming()) {
        if (left > 26) continue;
        const now = left <= PERFECT_PARRY; // white exactly while a tap would land a perfect parry
        const x = p.x + p.facing * 30, y = p.y - PLAYER_H * 0.65;
        const trim = TRIMS[p.trim % TRIMS.length];
        g.lineStyle(now ? 5 : 3, now ? WHITE : trim, now ? 1 : 0.85).strokeCircle(x, y, 16 + left * 4);
        g.lineStyle(2, WHITE, 0.45).strokeCircle(x, y, 16);
      }
    }
  }

  private sfx(kind: keyof typeof CHIMES) {
    if (!this.muted) playChime(CHIMES[kind]);
  }
}
