// Letterboxd (companion server): the sync settings and status, your logged entries and the
// watchlist. Wire mappers and the pure helpers the UI uses (stars, dates, progress text). The
// calls themselves are in companion.ts (Extras).

export interface LetterboxdSettings {
  letterboxdUser: string
  letterboxdEnabled: boolean
  /** Slug of the list whose films are downloaded automatically. */
  letterboxdList: string
}

export const DEFAULT_LIST = 'to-download'

export interface LetterboxdLastSync {
  /** ISO UTC. */
  at: string
  source: 'rss' | 'export'
  read: number
  added: number
  updated: number
  marked: number
  dismissed: number
  unmatched: number
  error: string | null
}

export interface LetterboxdUnmatched {
  name: string
  year: number | null
  letterboxdUri: string | null
  watchedDate: string | null
  rating: number | null
  reason: string
}

export interface ScrapeStatus {
  running: boolean
  phase: 'idle' | 'lists' | 'films'
  done: number
  total: number
  error: string | null
  finishedAt: string | null
}

export interface AutoRemoveItem {
  itemId: string
  title: string
  kind: 'movie' | 'episode'
  watchedAt: string
  removeAt: string
  kept: boolean
}

export interface AutoRemovePreview {
  enabled: boolean
  days: number
  count: number
  fromLetterboxd: number
  items: AutoRemoveItem[]
}

export interface SyncResult {
  source: 'rss' | 'export'
  read: number
  added: number
  updated: number
  matched: number
  unmatched: number
  marked: number
  alreadyPlayed: number
  notInLibrary: number
  skippedAddedLater: number
  dismissed: number
  errors: string[]
  autoRemoveWouldDelete: AutoRemovePreview | null
}

export interface LetterboxdStatus {
  available: boolean
  settings: LetterboxdSettings
  ownerUserId: string | null
  running: boolean
  lastSync: LetterboxdLastSync | null
  entries: number
  fromRss: number
  fromExport: number
  marked: number
  unmatched: LetterboxdUnmatched[]
  lastResult: SyncResult | null
  scrape: ScrapeStatus
  watchlist: number
  list: number
  /** Path with the token, e.g. /api/letterboxd/radarr-list?token=... ('' when unknown). */
  feedUrl: string
}

/** What you logged for a film. */
export interface LetterboxdEntry {
  tmdbId: number
  title: string
  year: number | null
  /** yyyy-MM-dd. */
  watchedDate: string | null
  /** 0.5 to 5 in half steps. */
  rating: number | null
  /** Plain text, lines split by \n. */
  review: string | null
  rewatch: boolean
  liked: boolean
  letterboxdUri: string | null
}

export type WatchlistSort = 'added' | 'name' | 'released' | 'rating'

/* eslint-disable @typescript-eslint/no-explicit-any */
function num(v: any, d = 0): number {
  return typeof v === 'number' && isFinite(v) ? v : d
}

function numOrNull(v: any): number | null {
  return typeof v === 'number' && isFinite(v) ? v : null
}

function strOrNull(v: any): string | null {
  return typeof v === 'string' && v ? v : null
}

export function settingsFromWire(r: any): LetterboxdSettings {
  return {
    letterboxdUser: (r && typeof r.letterboxdUser === 'string' ? r.letterboxdUser : '').trim(),
    letterboxdEnabled: !!(r && r.letterboxdEnabled),
    letterboxdList: r && typeof r.letterboxdList === 'string' && r.letterboxdList ? r.letterboxdList : DEFAULT_LIST,
  }
}

function lastSyncFromWire(r: any): LetterboxdLastSync | null {
  if (!r || typeof r !== 'object') return null
  return {
    at: typeof r.at === 'string' ? r.at : '',
    source: r.source === 'export' ? 'export' : 'rss',
    read: num(r.read), added: num(r.added), updated: num(r.updated), marked: num(r.marked),
    dismissed: num(r.dismissed), unmatched: num(r.unmatched), error: strOrNull(r.error),
  }
}

function unmatchedFromWire(v: any): LetterboxdUnmatched[] {
  if (!Array.isArray(v)) return []
  return v.filter((x) => x && typeof x.name === 'string').map((x) => ({
    name: x.name, year: numOrNull(x.year), letterboxdUri: strOrNull(x.letterboxdUri), watchedDate: strOrNull(x.watchedDate),
    rating: numOrNull(x.rating), reason: typeof x.reason === 'string' ? x.reason : '',
  }))
}

export function scrapeFromWire(r: any): ScrapeStatus {
  return {
    running: !!(r && r.running),
    phase: r && (r.phase === 'lists' || r.phase === 'films') ? r.phase : 'idle',
    done: num(r && r.done), total: num(r && r.total), error: strOrNull(r && r.error), finishedAt: strOrNull(r && r.finishedAt),
  }
}

export function syncResultFromWire(r: any): SyncResult | null {
  if (!r || typeof r !== 'object') return null
  const a = r.autoRemoveWouldDelete
  const items: AutoRemoveItem[] = []
  if (a && Array.isArray(a.items)) {
    for (const i of a.items) {
      if (i && typeof i.itemId === 'string') {
        items.push({
          itemId: i.itemId, title: typeof i.title === 'string' ? i.title : '', kind: i.kind === 'episode' ? 'episode' : 'movie',
          watchedAt: typeof i.watchedAt === 'string' ? i.watchedAt : '', removeAt: typeof i.removeAt === 'string' ? i.removeAt : '', kept: !!i.kept,
        })
      }
    }
  }
  return {
    source: r.source === 'export' ? 'export' : 'rss',
    read: num(r.read), added: num(r.added), updated: num(r.updated), matched: num(r.matched), unmatched: num(r.unmatched),
    marked: num(r.marked), alreadyPlayed: num(r.alreadyPlayed), notInLibrary: num(r.notInLibrary),
    skippedAddedLater: num(r.skippedAddedLater), dismissed: num(r.dismissed),
    errors: Array.isArray(r.errors) ? r.errors.filter((e: any) => typeof e === 'string') : [],
    autoRemoveWouldDelete: a && typeof a === 'object'
      ? { enabled: !!a.enabled, days: num(a.days), count: num(a.count), fromLetterboxd: num(a.fromLetterboxd), items }
      : null,
  }
}

export function statusFromWire(r: any): LetterboxdStatus {
  return {
    available: !!(r && r.available),
    settings: settingsFromWire(r && r.settings),
    ownerUserId: strOrNull(r && r.ownerUserId),
    running: !!(r && r.running),
    lastSync: lastSyncFromWire(r && r.lastSync),
    entries: num(r && r.entries), fromRss: num(r && r.fromRss), fromExport: num(r && r.fromExport), marked: num(r && r.marked),
    unmatched: unmatchedFromWire(r && r.unmatched),
    lastResult: syncResultFromWire(r && r.lastResult),
    scrape: scrapeFromWire(r && r.scrape),
    watchlist: num(r && r.watchlist), list: num(r && r.list),
    feedUrl: typeof (r && r.feedUrl) === 'string' ? r.feedUrl : '',
  }
}

export function entryFromWire(r: any): LetterboxdEntry | null {
  if (!r || typeof r.tmdbId !== 'number') return null
  const review = typeof r.review === 'string' ? r.review.replace(/\r\n?/g, '\n').trim() : ''
  return {
    tmdbId: r.tmdbId, title: typeof r.title === 'string' ? r.title : '', year: numOrNull(r.year),
    watchedDate: strOrNull(r.watchedDate), rating: normalizeRating(r.rating), review: review || null,
    rewatch: !!r.rewatch, liked: !!r.liked, letterboxdUri: strOrNull(r.letterboxdUri),
  }
}

// ---- pure helpers ----

/** A rating snapped to half steps within 0.5-5, or null (0, negatives and non-numbers are "no rating"). */
export function normalizeRating(v: unknown): number | null {
  if (typeof v !== 'number' || !isFinite(v) || v <= 0) return null
  return Math.min(5, Math.max(0.5, Math.round(v * 2) / 2))
}

/** "★★★½" for 3.5; '' without a rating. */
export function starString(rating: number | null): string {
  const r = normalizeRating(rating)
  if (r == null) return ''
  const full = Math.floor(r)
  let s = ''
  for (let i = 0; i < full; i++) s += '★'
  return r - full >= 0.5 ? s + '½' : s
}

/** Your rating as a number: "3.5", "4". */
export function ratingText(rating: number | null): string {
  const r = normalizeRating(rating)
  return r == null ? '' : String(r)
}

/** The Letterboxd average on a card: "★ 3.9" (one decimal); '' when unknown. */
export function averageText(avg: number | null): string {
  if (typeof avg !== 'number' || !isFinite(avg) || avg <= 0) return ''
  return '★ ' + avg.toFixed(1)
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "2026-01-05" -> "Jan 5, 2026"; the input back when it is not a date; '' when empty. */
export function dateText(ymd: string | null): string {
  if (!ymd) return ''
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(ymd)
  if (!m) return ymd
  const month = Number(m[2])
  if (month < 1 || month > 12) return ymd
  return MONTHS[month - 1] + ' ' + Number(m[3]) + ', ' + m[1]
}

/** "Jan 5, 14:30" (local time) for an ISO instant; '' when it is not a date. */
export function timeText(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (isNaN(d.getTime())) return ''
  const pad = (n: number) => (n < 10 ? '0' : '') + n
  return MONTHS[d.getMonth()] + ' ' + d.getDate() + ', ' + pad(d.getHours()) + ':' + pad(d.getMinutes())
}

/** Progress of the background scrape: "Reading lists", "Reading films 12 / 200"; '' when idle. */
export function scrapeText(s: ScrapeStatus): string {
  if (!s.running) return ''
  if (s.phase === 'lists') return 'Reading your lists…'
  if (s.phase === 'films') return s.total > 0 ? 'Reading films ' + s.done + ' / ' + s.total : 'Reading films…'
  return 'Starting…'
}

/** 0-100 for the scrape's progress bar, null when it has no total yet. */
export function scrapePercent(s: ScrapeStatus): number | null {
  if (!s.running || s.phase !== 'films' || s.total <= 0) return null
  return Math.max(0, Math.min(100, Math.round((s.done / s.total) * 100)))
}

/** One line for a sync result: "Read 120, 3 new, 2 updated, 5 marked played". */
export function resultSummary(r: SyncResult): string {
  const parts = ['Read ' + r.read, r.added + ' new', r.updated + ' updated', r.marked + ' marked played']
  if (r.dismissed) parts.push(r.dismissed + ' hidden from trending')
  if (r.unmatched) parts.push(r.unmatched + ' not matched')
  return parts.join(', ')
}

/** Where Radarr reads the list: the app's own address plus the feed path. */
export function feedDisplayUrl(feedUrl: string): string {
  return feedUrl ? 'http://terminal:7335' + feedUrl : ''
}

/** The sentence above the auto-remove list; '' when nothing would be deleted. */
export function autoRemoveWarning(a: AutoRemovePreview | null): string {
  if (!a || a.count <= 0) return ''
  const n = a.count + (a.count === 1 ? ' title' : ' titles')
  return 'Auto-remove would delete ' + n + ' on its next run (' + a.days + (a.days === 1 ? ' day' : ' days') + ' after watching)'
    + (a.fromLetterboxd ? ', ' + a.fromLetterboxd + ' of them because of this sync' : '') + '.'
}

/** The TMDB id of a library item from its provider ids, or null. */
export function tmdbIdOf(ids: Record<string, string> | undefined): number | null {
  const v = ids && ids.tmdb
  const n = v ? parseInt(v, 10) : NaN
  return isFinite(n) && n > 0 ? n : null
}

/** A review long enough to be clamped, so it gets the expand control. */
export function isLongReview(review: string | null): boolean {
  if (!review) return false
  return review.length > 220 || review.split('\n').length > 3
}

/** Only addresses that are plainly web pages may be opened from the app. */
export function safeLink(uri: string | null): string | null {
  return uri && /^https:\/\/[^\s]+$/i.test(uri) ? uri : null
}
