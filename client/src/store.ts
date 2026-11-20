// Small persistent state kept on the device. Storage can be missing or full, so every
// access is guarded and the app works without it.

import type { Session } from './api/jellyfin'
import type { TrackPrefs } from './player/tracks'

/** Every key this app stores starts with this. */
const PREFIX = 'terminal.'
/** The prefix from when the app was called Reel; migrateLegacyKeys moves those keys over. */
const LEGACY_PREFIX = 'reel.'

/** The parts of Storage the migration uses, so tests can pass a stub. */
export interface StorageLike {
  readonly length: number
  key(index: number): string | null
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

/**
 * One-time move of the keys saved under the app's old name: every `reel.*` key is copied to
 * `terminal.*` (unless that key already exists) and then removed. Returns how many old keys
 * were found. Safe to run on every start; without old keys it does nothing.
 */
export function migrateLegacyKeys(storage?: StorageLike): number {
  try {
    const s = storage || localStorage
    const old: string[] = []
    for (let i = 0; i < s.length; i++) {
      const k = s.key(i)
      if (k && k.indexOf(LEGACY_PREFIX) === 0) old.push(k)
    }
    for (const k of old) {
      const target = PREFIX + k.slice(LEGACY_PREFIX.length)
      const v = s.getItem(k)
      if (v !== null && s.getItem(target) === null) s.setItem(target, v)
      s.removeItem(k)
    }
    return old.length
  } catch (e) {
    return 0 // no storage, or it is full: the app works without it
  }
}

function read<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : null
  } catch (e) {
    return null
  }
}

function write(key: string, value: unknown): void {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify(value))
  } catch (e) {
    // ignore
  }
}

export interface Connection {
  session: Session
  /** Base URL of the Terminal companion server, or '' when talking to Jellyfin alone. */
  companionUrl: string
}

export function loadConnection(): Connection | null {
  return read<Connection>(PREFIX + 'connection')
}

export function saveConnection(c: Connection | null): void {
  write(PREFIX + 'connection', c)
}

/** The address typed last time, offered again after signing out. */
export function loadLastAddress(): string {
  return read<string>(PREFIX + 'address') || ''
}

export function saveLastAddress(a: string): void {
  write(PREFIX + 'address', a)
}

export function deviceId(): string {
  let id = read<string>(PREFIX + 'deviceId')
  if (!id) {
    // Ids made before the rename start with "reel-"; they are kept as they are.
    id = 'terminal-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10)
    write(PREFIX + 'deviceId', id)
  }
  return id
}

/** Track choices made by hand, remembered per series (or per movie). */
export function loadTrackChoice(key: string): Partial<TrackPrefs> | null {
  return read<Partial<TrackPrefs>>(PREFIX + 'tracks.' + key)
}

export function saveTrackChoice(key: string, choice: Partial<TrackPrefs>): void {
  write(PREFIX + 'tracks.' + key, choice)
}

export function loadJson<T>(key: string): T | null {
  return read<T>(PREFIX + key)
}

export function saveJson(key: string, value: unknown): void {
  write(PREFIX + key, value)
}
