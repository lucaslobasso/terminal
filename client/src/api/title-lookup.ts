// Letterboxd rating and streaming flag for library titles, fetched in batches. Cards ask for their
// title (`want`); asks within a short window go out as one POST /api/titles/lookup (at most 200).
// Answers stay in memory. The server fills ratings in the background, so a title without a rating
// is asked once more after RETRY_MS. Pure of the UI so it is unit-tested (title-lookup.test.ts).

import type { TitleLookup } from './companion'
import type { MediaItem } from './types'

export const DEBOUNCE_MS = 200
export const RETRY_MS = 20000
export const TTL_MS = 10 * 60 * 1000
export const MAX_BATCH = 200

export interface LookupEntry {
  rating: number | null
  tmdbRating: number | null
  streamingOn: string[]
  at: number
  /** Times it was asked (a rating-less answer is asked twice). */
  tries: number
}

export type LookupAsk = (items: { kind: 'movie' | 'series'; tmdbId: number }[]) => Promise<TitleLookup[]>

export function lookupKey(kind: string, tmdbId: number): string {
  return kind + ':' + tmdbId
}

/** The library item's TMDB reference, or null for anything that is not a movie or show with a TMDB id. */
export function tmdbRefOf(item: MediaItem): { kind: 'movie' | 'series'; tmdbId: number } | null {
  if (item.kind !== 'movie' && item.kind !== 'series') return null
  const raw = item.providerIds && item.providerIds.tmdb
  const id = raw ? parseInt(raw, 10) : NaN
  return isFinite(id) && id > 0 ? { kind: item.kind, tmdbId: id } : null
}

export class LookupStore {
  private entries: { [key: string]: LookupEntry } = {}
  private pending: { [key: string]: { kind: 'movie' | 'series'; tmdbId: number } } = {}
  private inflight: { [key: string]: boolean } = {}
  private timer: ReturnType<typeof setTimeout> | null = null
  private listeners: ((key: string) => void)[] = []
  private ask: LookupAsk | null = null

  constructor(private now: () => number = () => Date.now()) {}

  /** The function that reaches the server (the current Extras). */
  setAsk(ask: LookupAsk): void {
    this.ask = ask
  }

  get(kind: string, tmdbId: number): LookupEntry | undefined {
    return this.entries[lookupKey(kind, tmdbId)]
  }

  subscribe(fn: (key: string) => void): () => void {
    this.listeners.push(fn)
    return () => { this.listeners = this.listeners.filter((l) => l !== fn) }
  }

  /** Asks for a title unless it is known, pending or in flight. */
  want(kind: 'movie' | 'series', tmdbId: number): void {
    const key = lookupKey(kind, tmdbId)
    const e = this.entries[key]
    if (e && this.now() - e.at < TTL_MS) return
    if (this.pending[key] || this.inflight[key]) return
    this.pending[key] = { kind, tmdbId }
    this.schedule(DEBOUNCE_MS)
  }

  private schedule(ms: number): void {
    if (this.timer) return
    this.timer = setTimeout(() => { this.timer = null; this.flush() }, ms)
  }

  private flush(): void {
    const ask = this.ask
    const keys = Object.keys(this.pending)
    if (!ask || !keys.length) return
    const batch = keys.slice(0, MAX_BATCH)
    const items = batch.map((k) => this.pending[k])
    for (const k of batch) { delete this.pending[k]; this.inflight[k] = true }
    if (keys.length > batch.length) this.schedule(0)
    ask(items).then(
      (answers) => this.settle(batch, answers),
      // A failed ask (older server, offline) counts as an answer, so cards do not hammer it.
      () => this.settle(batch, []),
    )
  }

  private settle(batch: string[], answers: TitleLookup[]): void {
    const by: { [key: string]: TitleLookup } = {}
    for (const a of answers) by[lookupKey(a.kind, a.tmdbId)] = a
    const retry: { kind: 'movie' | 'series'; tmdbId: number }[] = []
    for (const key of batch) {
      delete this.inflight[key]
      const a = by[key]
      const tries = (this.entries[key] ? this.entries[key].tries : 0) + 1
      this.entries[key] = { rating: a ? a.letterboxdRating : null, tmdbRating: a ? a.tmdbRating : null, streamingOn: a ? a.streamingOn : [], at: this.now(), tries }
      if (tries === 1 && (!a || a.letterboxdRating == null)) {
        const i = key.indexOf(':')
        retry.push({ kind: key.slice(0, i) as 'movie' | 'series', tmdbId: parseInt(key.slice(i + 1), 10) })
      }
      for (const l of this.listeners.slice()) l(key)
    }
    if (retry.length) {
      setTimeout(() => {
        for (const r of retry) {
          const key = lookupKey(r.kind, r.tmdbId)
          if (!this.pending[key] && !this.inflight[key]) this.pending[key] = r
        }
        this.schedule(0)
      }, RETRY_MS)
    }
  }
}
