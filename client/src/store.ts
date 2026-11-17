// Small persistent state kept on the device. Storage can be missing or full, so every
// access is guarded and the app works without it.

import type { Session } from './api/jellyfin'
import type { TrackPrefs } from './player/tracks'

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
  /** Base URL of the Reel companion server, or '' when talking to Jellyfin alone. */
  companionUrl: string
}

export function loadConnection(): Connection | null {
  return read<Connection>('reel.connection')
}

export function saveConnection(c: Connection | null): void {
  write('reel.connection', c)
}

/** The address typed last time, offered again after signing out. */
export function loadLastAddress(): string {
  return read<string>('reel.address') || ''
}

export function saveLastAddress(a: string): void {
  write('reel.address', a)
}

export function deviceId(): string {
  let id = read<string>('reel.deviceId')
  if (!id) {
    id = 'reel-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10)
    write('reel.deviceId', id)
  }
  return id
}

/** Track choices made by hand, remembered per series (or per movie). */
export function loadTrackChoice(key: string): Partial<TrackPrefs> | null {
  return read<Partial<TrackPrefs>>('reel.tracks.' + key)
}

export function saveTrackChoice(key: string, choice: Partial<TrackPrefs>): void {
  write('reel.tracks.' + key, choice)
}

export function loadJson<T>(key: string): T | null {
  return read<T>('reel.' + key)
}

export function saveJson(key: string, value: unknown): void {
  write('reel.' + key, value)
}
