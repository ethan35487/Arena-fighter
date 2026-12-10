// Interface size (100 / 125 / 150 %), saved in this browser. Scales the match HUD (CSS) and the name tags, stacks
// and off-screen arrows drawn in the arena (render.ts). It never touches the sim or fighter size.
const KEY = 'af.uiScale';
export const UI_SCALES = [1, 1.25, 1.5] as const;
export type UiScale = (typeof UI_SCALES)[number];

let scale: UiScale = read();

function read(): UiScale {
  try {
    const v = parseFloat(localStorage.getItem(KEY) ?? '');
    return UI_SCALES.find((s) => s === v) ?? 1;
  } catch {
    return 1;
  }
}

export function getUiScale(): UiScale {
  return scale;
}

/** Apply to the page: the HUD reads --ui-scale. Call once at start and after every change. */
export function applyUiScale() {
  document.documentElement.style.setProperty('--ui-scale', String(scale));
}

export function setUiScale(v: number) {
  scale = UI_SCALES.find((s) => s === v) ?? 1;
  try {
    localStorage.setItem(KEY, String(scale));
  } catch {
    // private mode: the choice just lasts this session
  }
  applyUiScale();
}
