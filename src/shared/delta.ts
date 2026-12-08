// Delta snapshots. The server used to send the whole match state 30 times a second to every player; now it sends
// only what changed since the last snapshot that player got, plus a full keyframe every KEYFRAME_EVERY snapshots
// (and whenever a player missed one), so any mistake heals itself within a second. Game rules are untouched.
//
// Patch format (plain JSON, works on any JSON value):
//   [v]           set to v
//   []            delete this key
//   {k: P, ...}   patch these keys of an object; on an array, keys are indexes and "~" is the new length
// Websockets are ordered and reliable (TCP), so diffing against the last sent snapshot is safe.

export type Patch = unknown[] | { [k: string]: Patch | number };

/** Send a full state every this many snapshots (30 a second -> once a second). */
export const KEYFRAME_EVERY = 30;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Patch that turns a into b, or undefined if they're equal. Both must be plain JSON (as JSON.parse gives). */
export function diff(a: unknown, b: unknown): Patch | undefined {
  if (a === b) return undefined;
  if (Array.isArray(a) && Array.isArray(b)) {
    const out: Record<string, Patch | number> = {};
    let any = false;
    if (a.length !== b.length) { out['~'] = b.length; any = true; }
    for (let i = 0; i < b.length; i++) {
      const d = i < a.length ? diff(a[i], b[i]) : [b[i]];
      if (d !== undefined) { out[i] = d; any = true; }
    }
    return any ? out : undefined;
  }
  if (isObj(a) && isObj(b)) {
    const out: Record<string, Patch> = {};
    let any = false;
    for (const k in b) {
      const d = k in a ? diff(a[k], b[k]) : [b[k]];
      if (d !== undefined) { out[k] = d; any = true; }
    }
    for (const k in a) if (!(k in b)) { out[k] = []; any = true; }
    return any ? out : undefined;
  }
  return [b];
}

/** Apply a patch. Mutates and returns the target where it can (objects and arrays), else returns the new value. */
export function applyPatch<T>(target: T, p: Patch): T {
  if (Array.isArray(p)) return p[0] as T;
  const t = target as unknown;
  if (Array.isArray(t)) {
    for (const k in p) {
      if (k === '~') continue;
      const i = +k;
      t[i] = applyPatch(t[i], p[k] as Patch);
    }
    if ('~' in p) t.length = p['~'] as number;
    return target;
  }
  if (isObj(t)) {
    for (const k in p) {
      const sub = p[k] as Patch;
      if (Array.isArray(sub) && sub.length === 0) delete t[k];
      else t[k] = applyPatch(t[k], sub);
    }
    return target;
  }
  throw new Error('delta: patch does not fit the state (missed keyframe?)');
}
