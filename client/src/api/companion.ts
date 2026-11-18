// Things the media backend has no place for: skip marks and per-library track preferences.
// With a Reel companion server they are shared by every device; without one they stay on
// this device.

import type { SegmentKind } from './types'
import type { ItemMarks, Range, SeasonTemplate, SkipData } from '../player/skip'
import type { TrackPrefs } from '../player/tracks'
import { loadJson, saveJson } from '../store'

export interface Extras {
  /** True when backed by a companion server (shared between devices). */
  readonly shared: boolean
  skip(seasonId: string | undefined, itemId: string): Promise<SkipData>
  /** For intro: start/end from the episode start. For credits: start/end measured from the end. */
  saveSeasonMark(seasonId: string, kind: SegmentKind, a: number, b: number): Promise<void>
  saveItemMark(itemId: string, kind: SegmentKind, range: Range): Promise<void>
  libraryPrefs(): Promise<{ [libraryId: string]: TrackPrefs }>
  saveLibraryPrefs(libraryId: string, prefs: TrackPrefs): Promise<void>
}

/* eslint-disable @typescript-eslint/no-explicit-any */
function seasonFromWire(s: any): SeasonTemplate {
  const out: SeasonTemplate = {}
  if (s && s.intro) out.intro = { startMs: s.intro.a, endMs: s.intro.b }
  if (s && s.credits) out.credits = { startFromEndMs: s.credits.a, endFromEndMs: s.credits.b }
  return out
}

function itemFromWire(s: any): ItemMarks {
  const out: ItemMarks = {}
  if (s && s.intro) out.intro = { startMs: s.intro.a, endMs: s.intro.b }
  if (s && s.credits) out.credits = { startMs: s.credits.a, endMs: s.credits.b }
  return out
}

/**
 * The companion may announce Jellyfin as just a port (":8096"), meaning "the host you reached me
 * on". That keeps working when the server's LAN address changes.
 */
export function resolveJellyfinUrl(companionBase: string, announced: string): string | null {
  const url = announced.trim().replace(/\/+$/, '')
  if (!/^:\d{1,5}$/.test(url)) return url || null
  const m = /^(https?:\/\/)(\[[^\]]+\]|[^\/:?#]+)/i.exec(companionBase)
  return m ? m[1] + m[2] + url : null
}

/** Asks a server whether it is a Reel companion. Resolves to the Jellyfin URL it fronts. */
export async function probeCompanion(base: string): Promise<string | null> {
  try {
    // A fetch to an address nobody answers on can hang for a long time on a TV.
    const res = await new Promise<Response>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('timeout')), 5000)
      fetch(base + '/api/config').then((r) => { clearTimeout(t); resolve(r) }, (e) => { clearTimeout(t); reject(e) })
    })
    if (!res.ok) return null
    const cfg = await res.json()
    return cfg && cfg.reel && typeof cfg.jellyfinUrl === 'string' ? resolveJellyfinUrl(base, cfg.jellyfinUrl) : null
  } catch (e) {
    return null
  }
}

export class CompanionExtras implements Extras {
  readonly shared = true
  private base: string
  private token: string

  constructor(base: string, token: string) {
    this.base = base
    this.token = token
  }

  private async call(method: string, path: string, body?: unknown): Promise<any> {
    const headers: { [k: string]: string } = { 'X-Reel-Token': this.token }
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    const res = await fetch(this.base + path, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined })
    if (!res.ok) throw new Error('Reel server error ' + res.status)
    return res.status === 204 ? null : res.json()
  }

  async skip(seasonId: string | undefined, itemId: string): Promise<SkipData> {
    const r = await this.call('GET', '/api/skip?itemId=' + encodeURIComponent(itemId)
      + (seasonId ? '&seasonId=' + encodeURIComponent(seasonId) : ''))
    return { season: seasonFromWire(r.season), item: itemFromWire(r.item) }
  }

  async saveSeasonMark(seasonId: string, kind: SegmentKind, a: number, b: number): Promise<void> {
    await this.call('PUT', '/api/skip/season/' + encodeURIComponent(seasonId) + '/' + kind, { a: Math.round(a), b: Math.round(b) })
  }

  async saveItemMark(itemId: string, kind: SegmentKind, range: Range): Promise<void> {
    await this.call('PUT', '/api/skip/item/' + encodeURIComponent(itemId) + '/' + kind,
      { a: Math.round(range.startMs), b: Math.round(range.endMs) })
  }

  async libraryPrefs(): Promise<{ [libraryId: string]: TrackPrefs }> {
    const r = await this.call('GET', '/api/prefs')
    return (r && r.libraries) || {}
  }

  async saveLibraryPrefs(libraryId: string, prefs: TrackPrefs): Promise<void> {
    await this.call('PUT', '/api/prefs/library/' + encodeURIComponent(libraryId), prefs)
  }
}

interface LocalData {
  seasons: { [id: string]: any }
  items: { [id: string]: any }
  libraries: { [id: string]: TrackPrefs }
}

/** Same behaviour, kept in this device's storage. */
export class LocalExtras implements Extras {
  readonly shared = false

  private load(): LocalData {
    return loadJson<LocalData>('extras') || { seasons: {}, items: {}, libraries: {} }
  }

  async skip(seasonId: string | undefined, itemId: string): Promise<SkipData> {
    const d = this.load()
    return { season: seasonFromWire(seasonId ? d.seasons[seasonId] : null), item: itemFromWire(d.items[itemId]) }
  }

  async saveSeasonMark(seasonId: string, kind: SegmentKind, a: number, b: number): Promise<void> {
    const d = this.load()
    const s = d.seasons[seasonId] || {}
    s[kind] = { a: Math.round(a), b: Math.round(b) }
    d.seasons[seasonId] = s
    saveJson('extras', d)
  }

  async saveItemMark(itemId: string, kind: SegmentKind, range: Range): Promise<void> {
    const d = this.load()
    const s = d.items[itemId] || {}
    s[kind] = { a: Math.round(range.startMs), b: Math.round(range.endMs) }
    d.items[itemId] = s
    saveJson('extras', d)
  }

  async libraryPrefs(): Promise<{ [libraryId: string]: TrackPrefs }> {
    return this.load().libraries
  }

  async saveLibraryPrefs(libraryId: string, prefs: TrackPrefs): Promise<void> {
    const d = this.load()
    d.libraries[libraryId] = prefs
    saveJson('extras', d)
  }
}
