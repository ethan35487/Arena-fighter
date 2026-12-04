// The player's mastery profile, kept in this browser's localStorage. There are no
// accounts: a profile belongs to one browser on one laptop. The save code lets a
// player carry it to another laptop or restore it after the browser is cleared.

import { emptyProfile, Profile, sanitizeProfile } from '../shared/progression';

const KEY = 'arena-fighter.profile';
const CODE_PREFIX = 'AF1.';

export function loadProfile(): Profile {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return sanitizeProfile(JSON.parse(raw));
  } catch {
    // storage blocked or corrupt: start fresh
  }
  return emptyProfile(localStorage.getItem('arena-fighter.name') ?? '');
}

export function saveProfile(p: Profile): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    // storage full or blocked (private window): progress lasts for this tab only
  }
}

/** A copyable text code holding the whole profile. */
export function exportCode(p: Profile): string {
  const json = JSON.stringify(p);
  return CODE_PREFIX + btoa(String.fromCharCode(...new TextEncoder().encode(json)));
}

/** Parses a save code; returns null if it isn't one. */
export function importCode(code: string): Profile | null {
  const c = code.trim();
  if (!c.startsWith(CODE_PREFIX)) return null;
  try {
    const bytes = Uint8Array.from(atob(c.slice(CODE_PREFIX.length)), (ch) => ch.charCodeAt(0));
    return sanitizeProfile(JSON.parse(new TextDecoder().decode(bytes)));
  } catch {
    return null;
  }
}
