// Keyboard input: rebindable, blocks page scrolling, releases everything on blur.
import { B, Action, ACTIONS } from '../shared/input';
import { FEATURES } from '../shared/config';

export type Bindings = Record<Action, string[]>;

export const DEFAULT_BINDINGS: Bindings = {
  LEFT: ['KeyA', 'ArrowLeft'],
  RIGHT: ['KeyD', 'ArrowRight'],
  UP: ['KeyW', 'ArrowUp'],
  DOWN: ['KeyS', 'ArrowDown'],
  JUMP: ['Space'],
  LIGHT: ['KeyJ'],
  HEAVY: ['KeyK'],
  SPECIAL: ['KeyI'],
  SHIELD: ['KeyL'],
  DASH: ['ShiftLeft', 'ShiftRight', 'KeyO'],
  PICKUP: ['KeyU'],
};

export const ACTION_LABELS: Record<Action, string> = {
  LEFT: 'Move left',
  RIGHT: 'Move right',
  UP: FEATURES.throwing ? 'Up / jump (aim up)' : 'Up / jump',
  DOWN: 'Down / fast-fall / drop',
  JUMP: 'Jump',
  LIGHT: 'Light attack',
  HEAVY: 'Heavy attack',
  SPECIAL: 'Special',
  SHIELD: 'Shield (hold) / parry (tap)',
  DASH: 'Dash / dodge',
  PICKUP: FEATURES.throwing ? 'Pick up / throw weapon' : 'Pick up weapon',
};

const STORAGE_KEY = 'arena-fighter.bindings.v2';
const TAPJUMP_KEY = 'arena-fighter.tapjump.v1';

function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? { ...fallback, ...JSON.parse(raw) } : fallback;
  } catch {
    return fallback;
  }
}

function save(key: string, v: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    /* private mode: settings just won't persist */
  }
}

export class Keyboard {
  bindings: Bindings = load(STORAGE_KEY, DEFAULT_BINDINGS);
  tapJump: boolean = load(TAPJUMP_KEY, { v: true }).v;
  private down = new Set<string>();
  /** When set, the next key press rebinds this action instead of playing. */
  rebinding: { action: Action; done: () => void } | null = null;
  enabled = false;
  onBlur: (() => void) | null = null;
  onKey: ((code: string) => void) | null = null;

  constructor() {
    window.addEventListener('keydown', (e) => {
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement;
      if (this.rebinding) {
        e.preventDefault();
        if (e.code !== 'Escape') this.bind(this.rebinding.action, e.code);
        const done = this.rebinding.done;
        this.rebinding = null;
        done();
        return;
      }
      if (typing) return;
      if (this.enabled && (this.isBound(e.code) || e.code.startsWith('Arrow') || e.code === 'Space')) e.preventDefault();
      this.down.add(e.code);
      this.onKey?.(e.code);
    });
    window.addEventListener('keyup', (e) => this.down.delete(e.code));
    // Release every key when the window loses focus so nothing sticks.
    const release = () => {
      this.down.clear();
      this.onBlur?.();
    };
    window.addEventListener('blur', release);
    document.addEventListener('visibilitychange', () => document.hidden && release());
  }

  isBound(code: string) {
    return ACTIONS.some((a) => this.bindings[a].includes(code));
  }

  mask(): number {
    if (!this.enabled) return 0;
    let m = 0;
    for (const a of ACTIONS) if (this.bindings[a].some((c) => this.down.has(c))) m |= B[a];
    return m;
  }

  bind(action: Action, code: string) {
    // A key can only do one thing: remove it from other actions first.
    for (const a of ACTIONS) this.bindings[a] = this.bindings[a].filter((c) => c !== code);
    this.bindings[action] = [code, ...this.bindings[action].filter((c) => c !== code)].slice(0, 3);
    save(STORAGE_KEY, this.bindings);
  }

  reset() {
    this.bindings = structuredClone(DEFAULT_BINDINGS);
    save(STORAGE_KEY, this.bindings);
  }

  setTapJump(v: boolean) {
    this.tapJump = v;
    save(TAPJUMP_KEY, { v });
  }
}

export function keyName(code: string): string {
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Arrow')) return { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓' }[code] ?? code;
  if (code === 'ShiftLeft' || code === 'ShiftRight') return 'Shift';
  return code;
}
