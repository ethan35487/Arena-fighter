// One 16-bit mask per player per frame. This is all that crosses the network.
export const B = {
  LEFT: 1 << 0,
  RIGHT: 1 << 1,
  UP: 1 << 2,
  DOWN: 1 << 3,
  JUMP: 1 << 4,
  LIGHT: 1 << 5,
  HEAVY: 1 << 6,
  SPECIAL: 1 << 7,
  SHIELD: 1 << 8,
  DASH: 1 << 9,
  PICKUP: 1 << 10,
} as const;

export type Action = keyof typeof B;
export const ACTIONS = Object.keys(B) as Action[];
