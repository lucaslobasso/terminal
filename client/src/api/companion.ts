// Things the media backend has no place for: skip marks and per-library track preferences.
// With a Terminal companion server they are shared by every device; without one they stay on
// this device.

import type { HiddenEntry, SegmentKind } from './types'
import {
  entryFromWire, settingsFromWire, statusFromWire, syncResultFromWire,
  type LetterboxdEntry, type LetterboxdSettings, type LetterboxdStatus, type SyncResult, type WatchlistSort,
} from './letterboxd'
import { parseTrailerQuality, ytStreamUrl, type TrailerQuality } from './youtube'
import type { ItemMarks, Range, SeasonTemplate, SkipData } from '../player/skip'
import type { TrackPrefs } from '../player/tracks'
import { loadJson, saveJson } from '../store'
import { companionAuthHeaders, companionCredentials, companionMediaUrl, notifyUnauthorized, transitDeviceKey } from '../auth'
import { rlog } from '../ui/transit/src/shell/remote-log'

declare const __TIZEN__: boolean

export interface Capabilities {
  /** Radarr or Sonarr is configured, so items can be deleted. */
  delete: boolean
  /** Trailers (YouTube) can be played. */
  trailers: boolean
  /** Recaps (YouTube) can be played. */
  recaps: boolean
  autoRemove: boolean
  /** Radarr or Sonarr can take requests ("Add to library" in Search). */
  request: boolean
  /** Trending rows can be shown (TMDB). */
  trending: boolean
  /** The signed-in user administers the media server. */
  isAdmin: boolean
  /** Unmanic is configured, so the transcode state of items can be shown. */
  transcode: boolean
  /** The server has the Letterboxd sync (watchlist page, your log on movie pages). */
  letterboxd: boolean
}

export type TranscodeStatus = 'done' | 'transcoding' | 'queued' | 'failed' | 'pending'

export interface TranscodeEpisode {
  id: string
  status: TranscodeStatus
  /** 0-100 while transcoding, else null. */
  progress: number | null
}

/** done / total count episodes with a file (1 for a movie or episode, whose `episodes` is empty). */
export interface TranscodeInfo {
  status: TranscodeStatus
  progress: number | null
  done: number
  total: number
  episodes: TranscodeEpisode[]
}

export interface ExtrasSettings {
  autoRemoveEnabled: boolean
  autoRemoveDays: number
  ownerUserId: string | null
  trailerQuality: TrailerQuality
  /** Defaults for one-press adds; null lets the server pick. */
  movieProfileId: number | null
  movieRootFolder: string | null
  seriesProfileId: number | null
  seriesRootFolder: string | null
  /** Seasons a one-press series add monitors. */
  seriesMonitor: SeriesMonitor
  /** TMDB provider ids of the user's streaming services (Argentina). Titles on them are flagged. */
  streamingServices: number[]
}

export type SeriesMonitor = 'all' | 'first' | 'latest'

/** Which seasons a series add monitors. Specials (season 0) never are. */
export type SeasonChoice = { monitor: SeriesMonitor } | { monitor: 'pick'; seasons: number[] }

export type DismissReason = 'watched' | 'not_interested'

/** A title the user took out of the trending rows. */
export interface DismissedEntry {
  kind: 'movie' | 'series'
  tmdbId: number
  reason: DismissReason
  title: string
  year: number | null
  posterUrl: string | null
  anime: boolean
  /** ISO UTC. */
  at: string
}

export interface SeasonInfo {
  number: number
  episodes: number | null
  name: string | null
}

/** A streaming service a title is on in Argentina (TMDB / JustWatch). stream = subscription. */
export interface WatchProvider {
  /** TMDB provider id; 0 from an older server. */
  id: number
  name: string
  logoUrl: string | null
  kind: 'stream' | 'free' | 'ads'
}

export type DiscoverState = 'available' | 'downloading' | 'none'

/** A movie or show from TMDB/TVDB that may or may not be in the library yet. */
export interface DiscoverItem {
  kind: 'movie' | 'series'
  title: string
  year: number | null
  overview: string | null
  /** Absolute https URL, or a data: URI in mock mode. */
  posterUrl: string | null
  tmdbId: number | null
  tvdbId: number | null
  state: DiscoverState
  /** Japanese animation (the server tells from the metadata). */
  anime: boolean
  /** What the download is doing; null unless state is 'downloading'. */
  progress: Progress | null
  /** Where it streams in Argentina; absent when unknown (never guessed). */
  providers?: WatchProvider[]
  /** Names of the user's streaming services that carry it; empty when none (or unknown). */
  streamingOn: string[]
  /** Letterboxd's average rating, 0-5; null when unknown. */
  letterboxdRating: number | null
  /** TMDB's vote average, 0-10; null when unknown. */
  tmdbRating: number | null
}

/** A streaming service the admin can pick in Settings. */
export interface StreamingService {
  id: number
  name: string
  logoUrl: string | null
}

/** What POST /api/titles/lookup knows about one library title. */
export interface TitleLookup {
  kind: 'movie' | 'series'
  tmdbId: number
  letterboxdRating: number | null
  tmdbRating: number | null
  streamingOn: string[]
}

/** GET /api/titles/{kind}/{tmdbId}: the library detail page's extras. */
export interface TitleInfo {
  providers: WatchProvider[]
  tmdbRating: number | null
  letterboxdRating: number | null
  letterboxdUri: string | null
  streamingOn: string[]
  /** TMDB original_language (ISO 639-1, e.g. "ja"); the audio the player starts with. */
  originalLanguage: string | null
}

export type ProgressStatus = 'searching' | 'waiting' | 'queued' | 'downloading' | 'importing' | 'stalled' | 'failed'

export interface Progress {
  status: ProgressStatus
  /** 0..100, null when unknown. */
  percent: number | null
  etaSeconds: number | null
  sizeBytes: number | null
  leftBytes: number | null
  message: string | null
  /** Series: episodes being downloaded. */
  episodes: number | null
}

/** A film on your Letterboxd watchlist: a discover card plus what Letterboxd adds. */
export interface WatchlistItem extends DiscoverItem {
  /** 1 = added most recently. */
  addedRank: number
  /** It is on the auto-download list too. */
  onList: boolean
  letterboxdUri: string
  /** Set when the film is in the library. */
  jellyfinId: string | null
}

export interface CastMember {
  name: string
  character: string | null
  photoUrl: string | null
}

export interface TrailerRef {
  name: string
  youtubeId: string
}

/** A DiscoverItem with what the detail page shows. */
export interface DiscoverDetail extends DiscoverItem {
  backdropUrl: string | null
  genres: string[]
  runtimeMinutes: number | null
  rating: number | null
  /** TMDB's vote average, 0-10; null when unknown. */
  tmdbRating: number | null
  certification: string | null
  network: string | null
  studio: string | null
  seasonCount: number | null
  status: string | null
  releaseDate: string | null
  cast: CastMember[]
  trailers: TrailerRef[]
  /** Series: regular seasons (no specials), ascending. Empty for movies or when unknown. */
  seasons: SeasonInfo[]
}

export interface CancelResult {
  title: string
  message: string
}

export interface RequestResult {
  title: string
  state: DiscoverState
  message: string
}

export interface ArrOptionSet {
  profiles: { id: number; name: string }[]
  roots: { path: string }[]
}

export interface RequestOptions {
  movie: ArrOptionSet | null
  series: ArrOptionSet | null
  defaults: {
    movieProfileId: number | null
    movieRootFolder: string | null
    seriesProfileId: number | null
    seriesRootFolder: string | null
  }
}

export type DeleteScope = 'item' | 'season' | 'series' | 'watched'

export interface DeleteResult {
  deleted: number
  message: string
}

/** State of a Jellyfin library scan; `progress` is 0-100, or null when Jellyfin does not say. */
export interface LibraryScan {
  running: boolean
  progress: number | null
}

export interface PendingRemoval {
  itemId: string
  title: string
  kind: 'movie' | 'episode'
  watchedAt: string
  removeAt: string
  kept: boolean
}

export interface RemovalLogEntry {
  itemId: string
  title: string
  kind: 'movie' | 'episode'
  removedAt: string
  reason: 'auto' | 'manual'
  by: string
}

export interface TrailerInfo {
  /** Trailers stored with the media (MediaApi.localTrailers). */
  local: number
  remote: TrailerRef[]
}

export interface Recap {
  youtubeId: string
  title: string
  channel: string
  durationSec: number
}

/** Thrown by features that need a companion server when there is none. */
export class UnsupportedError extends Error {
  constructor(what: string) {
    super(what + ' needs the Terminal server')
  }
}

export const NO_CAPABILITIES: Capabilities = { delete: false, trailers: false, recaps: false, autoRemove: false, request: false, trending: false, isAdmin: false, transcode: false, letterboxd: false }

export const DEFAULT_SETTINGS: ExtrasSettings = {
  autoRemoveEnabled: false, autoRemoveDays: 7, ownerUserId: null, trailerQuality: '1080',
  movieProfileId: null, movieRootFolder: null, seriesProfileId: null, seriesRootFolder: null, seriesMonitor: 'all',
  streamingServices: [],
}

export interface Extras {
  /** True when backed by a companion server (shared between devices). */
  readonly shared: boolean
  skip(seasonId: string | undefined, itemId: string): Promise<SkipData>
  /** For intro: start/end from the episode start. For credits: start/end measured from the end. */
  saveSeasonMark(seasonId: string, kind: SegmentKind, a: number, b: number): Promise<void>
  saveItemMark(itemId: string, kind: SegmentKind, range: Range): Promise<void>
  libraryPrefs(): Promise<{ [libraryId: string]: TrackPrefs }>
  saveLibraryPrefs(libraryId: string, prefs: TrackPrefs): Promise<void>

  /** What the server behind this can do. Everything false without a companion. */
  capabilities(): Promise<Capabilities>
  settings(): Promise<ExtrasSettings>
  /** Admin only. Partial updates are fine. Unsupported without a companion. */
  saveSettings(partial: Partial<ExtrasSettings>): Promise<void>
  /** Continue Watching entries this user hid; pass to MediaApi.home(). */
  hidden(): Promise<HiddenEntry[]>
  hide(itemId: string): Promise<void>
  unhide(itemId: string): Promise<void>
  /** Ids exempt from auto-remove. Empty without a companion. */
  keep(): Promise<string[]>
  setKeep(itemId: string, on: boolean): Promise<void>
  /** Admin only; needs capabilities().delete. Unsupported without a companion. */
  deleteItem(itemId: string, scope: DeleteScope): Promise<DeleteResult>
  /** Admin only. Starts a Jellyfin library scan. Unsupported without a companion. */
  refreshLibrary(): Promise<LibraryScan>
  /** Admin only. The scan in progress, if any. Unsupported without a companion. */
  libraryScan(): Promise<LibraryScan>
  /** Needs capabilities().transcode. Whether a movie, show, season or episode has been re-encoded. */
  transcodeStatus(itemId: string): Promise<TranscodeInfo>
  pendingRemovals(): Promise<PendingRemoval[]>
  removalLog(): Promise<RemovalLogEntry[]>
  trailers(itemId: string): Promise<TrailerInfo>
  recaps(seriesId: string, season?: number): Promise<Recap[]>
  /** URL of the proxied YouTube video, usable as a <video> src (the token rides in the query). */
  ytStreamUrl(youtubeId: string, quality: TrailerQuality): string
  /** Admin only; needs capabilities().request. Movies and shows to add, matching a text. */
  discoverSearch(q: string): Promise<DiscoverItem[]>
  /** Admin only; needs capabilities().trending. `anime` is popular anime (shows, anime: true). */
  trending(kind: 'movie' | 'series' | 'anime'): Promise<DiscoverItem[]>
  /** Admin only. Adds the item to Radarr/Sonarr with the saved defaults, in one step. `choice` (series only)
   *  picks the seasons; without it the saved seriesMonitor applies. */
  request(item: DiscoverItem, choice?: SeasonChoice): Promise<RequestResult>
  /** Titles this user marked Watched / Not interested, newest first. */
  dismissed(): Promise<DismissedEntry[]>
  /** Takes the title out of the trending rows for this user. Needs a tmdbId. */
  dismiss(item: DiscoverItem, reason: DismissReason): Promise<void>
  restore(kind: 'movie' | 'series', tmdbId: number): Promise<void>
  /** Admin only. Quality profiles and root folders to choose the defaults from. */
  requestOptions(): Promise<RequestOptions>
  /** Admin only. Everything being downloaded for requests, newest first. */
  downloads(): Promise<DiscoverItem[]>
  /** Admin only. Synopsis, cast and trailers for a title that may not be in the library. */
  discoverDetail(item: DiscoverItem): Promise<DiscoverDetail>
  /** Admin only; needs capabilities().recaps. Recap videos for a show that may not be in the library. */
  discoverRecaps(item: DiscoverItem, season?: number): Promise<Recap[]>
  /** Admin only. Stops a download that has no files yet; rejects (409) when it already has files. */
  cancelRequest(item: DiscoverItem): Promise<CancelResult>
  /** Admin only. The Argentina flatrate/free services to pick from in Settings. */
  streamingServices(): Promise<StreamingService[]>
  /** Letterboxd rating and streaming flag for library titles (cache-first; misses fill in on a later call). */
  titleLookup(items: { kind: 'movie' | 'series'; tmdbId: number }[]): Promise<TitleLookup[]>
  /** Providers, TMDB + Letterboxd rating of one library title. */
  titleInfo(kind: 'movie' | 'series', tmdbId: number): Promise<TitleInfo>

  /** Admin only. Sync state, counts, unmatched films and the Radarr feed path. */
  letterboxdStatus(): Promise<LetterboxdStatus>
  /** Admin only. Partial update; resolves to the saved values. Rejects with the server's text on a bad value. */
  letterboxdSettings(partial: Partial<LetterboxdSettings>): Promise<LetterboxdSettings>
  /** Admin only. Reads your RSS and starts the watchlist scrape in the background (poll letterboxdStatus). */
  letterboxdSync(): Promise<SyncResult>
  /** Admin only. Imports a Letterboxd export zip (can take minutes). */
  letterboxdImport(file: File): Promise<SyncResult>
  letterboxdClearUnmatched(): Promise<void>
  /** What you logged for a film, null when it is not logged. Any signed-in user. */
  letterboxdEntry(tmdbId: number): Promise<LetterboxdEntry | null>
  /** Your watchlist, newest added first or by Letterboxd rating. Any signed-in user. */
  letterboxdWatchlist(sort: WatchlistSort): Promise<WatchlistItem[]>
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

/** Asks a server whether it is a Terminal companion. Resolves to the Jellyfin URL it fronts. */
export async function probeCompanion(base: string): Promise<string | null> {
  try {
    // A fetch to an address nobody answers on can hang for a long time on a TV.
    const res = await new Promise<Response>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('timeout')), 5000)
      fetch(base + '/api/config', { headers: companionAuthHeaders(), credentials: companionCredentials() }).then((r) => { clearTimeout(t); resolve(r) }, (e) => { clearTimeout(t); reject(e) })
    })
    if (!res.ok) return null
    const cfg = await res.json()
    // `reel` is what servers from before the rename (when the app was called Reel) send.
    return cfg && (cfg.terminal || cfg.reel) && typeof cfg.jellyfinUrl === 'string' ? resolveJellyfinUrl(base, cfg.jellyfinUrl) : null
  } catch (e) {
    return null
  }
}

/** `kind=movie&tmdbId=1&tvdbId=2`, leaving out missing ids. */
export function idQuery(item: { kind: string; tmdbId: number | null; tvdbId: number | null }): string {
  let q = 'kind=' + item.kind
  if (item.tmdbId != null) q += '&tmdbId=' + item.tmdbId
  if (item.tvdbId != null) q += '&tvdbId=' + item.tvdbId
  return q
}

function numOrNull(v: any): number | null {
  return typeof v === 'number' && isFinite(v) ? v : null
}

function strOrNull(v: any): string | null {
  return typeof v === 'string' && v ? v : null
}

function progressFromWire(p: any): Progress | null {
  if (!p || typeof p !== 'object') return null
  return {
    status: p.status || 'queued',
    percent: numOrNull(p.percent), etaSeconds: numOrNull(p.etaSeconds), sizeBytes: numOrNull(p.sizeBytes),
    leftBytes: numOrNull(p.leftBytes), message: strOrNull(p.message), episodes: numOrNull(p.episodes),
  }
}

export function providersFromWire(list: any): WatchProvider[] {
  if (!Array.isArray(list)) return []
  const out: WatchProvider[] = []
  for (const p of list) {
    if (!p || typeof p.name !== 'string' || !p.name) continue
    const logo = typeof p.logoUrl === 'string' && p.logoUrl.indexOf('https://') === 0 ? p.logoUrl : null
    out.push({ id: typeof p.id === 'number' ? p.id : 0, name: p.name, logoUrl: logo, kind: p.kind === 'free' || p.kind === 'ads' ? p.kind : 'stream' })
  }
  return out
}

/** A Letterboxd average: 0-5, null when absent or 0. */
export function ratingFromWire(v: any): number | null {
  const n = numOrNull(v)
  return n != null && n > 0 ? n : null
}

export function namesFromWire(v: any): string[] {
  return Array.isArray(v) ? v.filter((x: any) => typeof x === 'string' && x) : []
}

export function discoverFromWire(r: any): DiscoverItem {
  const item = Object.assign({}, r, {
    anime: !!(r && r.anime), progress: progressFromWire(r && r.progress),
    streamingOn: namesFromWire(r && r.streamingOn), letterboxdRating: ratingFromWire(r && r.letterboxdRating),
    tmdbRating: ratingFromWire(r && r.tmdbRating),
  }) as DiscoverItem
  const providers = providersFromWire(r && r.providers)
  if (providers.length) item.providers = providers
  else delete item.providers
  return item
}

export function watchlistFromWire(r: any): WatchlistItem[] {
  const list = r && Array.isArray(r.items) ? r.items : []
  return list.filter((x: any) => x && typeof x.title === 'string').map((x: any) => {
    const base = discoverFromWire(x)
    return Object.assign(base, {
      addedRank: numOrNull(x.addedRank) || 0,
      onList: !!x.onList,
      letterboxdUri: typeof x.letterboxdUri === 'string' ? x.letterboxdUri : '',
      jellyfinId: strOrNull(x.jellyfinId),
    }) as WatchlistItem
  })
}

function detailFromWire(r: any, fallback: DiscoverItem): DiscoverDetail {
  const base = discoverFromWire(Object.assign({}, fallback, r || {}))
  return Object.assign(base, {
    backdropUrl: strOrNull(r && r.backdropUrl),
    genres: (r && r.genres) || [],
    runtimeMinutes: numOrNull(r && r.runtimeMinutes),
    rating: numOrNull(r && r.rating),
    tmdbRating: ratingFromWire(r && r.tmdbRating),
    certification: strOrNull(r && r.certification),
    network: strOrNull(r && r.network),
    studio: strOrNull(r && r.studio),
    seasonCount: numOrNull(r && r.seasonCount),
    status: strOrNull(r && r.status),
    releaseDate: strOrNull(r && r.releaseDate),
    cast: (r && r.cast) || [],
    trailers: (r && r.trailers) || [],
    seasons: seasonsFromWire(r && r.seasons),
  })
}

export function servicesFromWire(v: any): StreamingService[] {
  if (!Array.isArray(v)) return []
  const out: StreamingService[] = []
  for (const s of v) {
    if (!s || typeof s.id !== 'number' || typeof s.name !== 'string' || !s.name) continue
    out.push({ id: s.id, name: s.name, logoUrl: typeof s.logoUrl === 'string' && s.logoUrl.indexOf('https://') === 0 ? s.logoUrl : null })
  }
  return out
}

export function lookupFromWire(v: any): TitleLookup[] {
  if (!Array.isArray(v)) return []
  const out: TitleLookup[] = []
  for (const x of v) {
    if (!x || typeof x.tmdbId !== 'number' || (x.kind !== 'movie' && x.kind !== 'series')) continue
    out.push({ kind: x.kind, tmdbId: x.tmdbId, letterboxdRating: ratingFromWire(x.letterboxdRating), tmdbRating: ratingFromWire(x.tmdbRating), streamingOn: namesFromWire(x.streamingOn) })
  }
  return out
}

export function titleInfoFromWire(r: any): TitleInfo {
  return {
    providers: providersFromWire(r && r.providers),
    tmdbRating: ratingFromWire(r && r.tmdbRating),
    letterboxdRating: ratingFromWire(r && r.letterboxdRating),
    letterboxdUri: strOrNull(r && r.letterboxdUri),
    streamingOn: namesFromWire(r && r.streamingOn),
    originalLanguage: strOrNull(r && r.originalLanguage),
  }
}

function seasonsFromWire(v: any): SeasonInfo[] {
  if (!Array.isArray(v)) return []
  return v.filter((x) => x && typeof x.number === 'number' && x.number > 0)
    .map((x) => ({ number: x.number, episodes: numOrNull(x.episodes), name: strOrNull(x.name) }))
}

/** The POST /api/request body. */
export function requestBody(item: DiscoverItem, choice?: SeasonChoice): { kind: string; tmdbId?: number; tvdbId?: number; monitor?: string; seasons?: number[] } {
  const body: { kind: string; tmdbId?: number; tvdbId?: number; monitor?: string; seasons?: number[] } = { kind: item.kind }
  if (item.tmdbId != null) body.tmdbId = item.tmdbId
  if (item.tvdbId != null) body.tvdbId = item.tvdbId
  if (choice && item.kind === 'series') {
    body.monitor = choice.monitor
    if (choice.monitor === 'pick') body.seasons = choice.seasons.slice()
  }
  return body
}

function dismissedFromWire(r: any): DismissedEntry[] {
  return (Array.isArray(r) ? r : []).filter((x: any) => x && typeof x.tmdbId === 'number').map((x: any) => ({
    kind: x.kind === 'movie' ? 'movie' : 'series',
    tmdbId: x.tmdbId,
    reason: x.reason === 'watched' ? 'watched' : 'not_interested',
    title: x.title || '',
    year: numOrNull(x.year),
    posterUrl: strOrNull(x.posterUrl),
    anime: !!x.anime,
    at: x.at || '',
  }) as DismissedEntry)
}

/**
 * The text shown for a failed companion request. `served` is the server's own message, used for a 409
 * and, with `serverText404`, a 404. A 401 on the TV without a device key means the installed app was
 * built before the PIN gate: every change (delete, keep, hide...) fails until it is reinstalled.
 */
function scanFromWire(r: any): LibraryScan {
  const p = r && typeof r.progress === 'number' ? Math.max(0, Math.min(100, r.progress)) : null
  return { running: !!(r && r.running), progress: p }
}

const TRANSCODE_STATUSES = ['done', 'transcoding', 'queued', 'failed', 'pending']

function transcodeStatusOf(v: any): TranscodeStatus {
  return TRANSCODE_STATUSES.indexOf(v) >= 0 ? v : 'pending'
}

function transcodeProgress(v: any): number | null {
  return typeof v === 'number' && isFinite(v) ? Math.max(0, Math.min(100, v)) : null
}

function count(v: any): number {
  return typeof v === 'number' && isFinite(v) && v > 0 ? Math.floor(v) : 0
}

export function transcodeFromWire(r: any): TranscodeInfo {
  const eps: TranscodeEpisode[] = []
  for (const e of (r && Array.isArray(r.episodes) ? r.episodes : [])) {
    if (e && typeof e.id === 'string') eps.push({ id: e.id, status: transcodeStatusOf(e.status), progress: transcodeProgress(e.progress) })
  }
  return {
    status: transcodeStatusOf(r && r.status), progress: transcodeProgress(r && r.progress),
    done: count(r && r.done), total: count(r && r.total), episodes: eps,
  }
}

export function failureText(status: number, served: string, onTvWithoutKey: boolean): string {
  if (served) return served
  if (status === 401) {
    return onTvWithoutKey
      ? 'The Terminal server refused this TV: this app has no device key, so reinstall the .wgt built with it'
      : 'The Terminal server refused the request: sign in again'
  }
  return status === 403 ? 'Only an administrator can do that'
    : status === 404 ? 'Not found on the Terminal server'
    : status === 501 ? 'Not set up on the Terminal server'
    : 'Terminal server error ' + status
}

export class CompanionError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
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

  /** `serverText404`: a 404 carries a message meant for the user too (the discover endpoints). */
  private async call(method: string, path: string, body?: unknown, serverText404: boolean | 'any' = false): Promise<any> {
    const headers: { [k: string]: string } = { ...companionAuthHeaders(), 'X-Terminal-Token': this.token }
    // A FormData body (the Letterboxd import) sets its own multipart Content-Type.
    const form = typeof FormData !== 'undefined' && body instanceof FormData
    if (body !== undefined && !form) headers['Content-Type'] = 'application/json'
    const res = await fetch(this.base + path, {
      method, headers, credentials: companionCredentials(),
      body: body === undefined ? undefined : form ? (body as FormData) : JSON.stringify(body),
    })
    // The PIN gate (or the Jellyfin token) said no: have the gate look again.
    if (res.status === 401) notifyUnauthorized()
    if (!res.ok) {
      // 409 (already added, no defaults yet) carries a message meant for the user.
      let served = ''
      if (res.status === 409 || serverText404 === 'any' || (serverText404 && (res.status === 404 || res.status === 502))) {
        try {
          const j = await res.json()
          if (j && typeof j.error === 'string') served = j.error
        } catch (e) { /* no body */ }
      }
      const msg = failureText(res.status, served, __TIZEN__ && !transitDeviceKey())
      // TV diagnostics (`docker logs terminal | grep tvlog`): every refused change, with its status.
      if (method !== 'GET') rlog('companion', method + ' ' + path.split('?')[0] + ' -> ' + res.status + ': ' + msg, 'warn')
      throw new CompanionError(res.status, msg)
    }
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

  async capabilities(): Promise<Capabilities> {
    try {
      const r = await this.call('GET', '/api/capabilities')
      return {
        delete: !!r.delete, trailers: !!r.trailers, recaps: !!r.recaps, autoRemove: !!r.autoRemove,
        request: !!r.request, trending: !!r.trending, isAdmin: !!r.isAdmin, transcode: !!r.transcode, letterboxd: !!r.letterboxd,
      }
    } catch (e) {
      // An older server without the endpoint simply has none of these. Logged, since on the TV a 401
      // here (no device key) silently hides Delete, Keep and the other admin actions.
      rlog('companion', 'capabilities failed: ' + (e && (e as Error).message ? (e as Error).message : String(e)), 'warn')
      return NO_CAPABILITIES
    }
  }

  async settings(): Promise<ExtrasSettings> {
    const r = await this.call('GET', '/api/settings')
    return {
      autoRemoveEnabled: !!r.autoRemoveEnabled,
      autoRemoveDays: r.autoRemoveDays || DEFAULT_SETTINGS.autoRemoveDays,
      ownerUserId: r.ownerUserId || null,
      trailerQuality: parseTrailerQuality(r.trailerQuality),
      movieProfileId: typeof r.movieProfileId === 'number' ? r.movieProfileId : null,
      movieRootFolder: r.movieRootFolder || null,
      seriesProfileId: typeof r.seriesProfileId === 'number' ? r.seriesProfileId : null,
      seriesRootFolder: r.seriesRootFolder || null,
      seriesMonitor: r.seriesMonitor === 'first' || r.seriesMonitor === 'latest' ? r.seriesMonitor : 'all',
      streamingServices: Array.isArray(r.streamingServices) ? r.streamingServices.filter((x: any) => typeof x === 'number') : [],
    }
  }

  async saveSettings(partial: Partial<ExtrasSettings>): Promise<void> {
    await this.call('PUT', '/api/settings', partial)
  }

  async hidden(): Promise<HiddenEntry[]> {
    return (await this.call('GET', '/api/hidden')) || []
  }

  async hide(itemId: string): Promise<void> {
    await this.call('PUT', '/api/hidden/' + encodeURIComponent(itemId))
  }

  async unhide(itemId: string): Promise<void> {
    await this.call('DELETE', '/api/hidden/' + encodeURIComponent(itemId))
  }

  async keep(): Promise<string[]> {
    return (await this.call('GET', '/api/keep')) || []
  }

  async setKeep(itemId: string, on: boolean): Promise<void> {
    await this.call(on ? 'PUT' : 'DELETE', '/api/keep/' + encodeURIComponent(itemId))
  }

  async deleteItem(itemId: string, scope: DeleteScope): Promise<DeleteResult> {
    // A 404 says why (not in Radarr/Sonarr, gone from Jellyfin): show the server's text.
    const r = await this.call('POST', '/api/delete/' + encodeURIComponent(itemId) + '?scope=' + scope, undefined, true)
    return { deleted: (r && r.deleted) || 0, message: (r && r.message) || '' }
  }

  async refreshLibrary(): Promise<LibraryScan> {
    return scanFromWire(await this.call('POST', '/api/library/refresh', undefined, true))
  }

  async libraryScan(): Promise<LibraryScan> {
    return scanFromWire(await this.call('GET', '/api/library/refresh', undefined, true))
  }

  async transcodeStatus(itemId: string): Promise<TranscodeInfo> {
    return transcodeFromWire(await this.call('GET', '/api/transcode/' + encodeURIComponent(itemId), undefined, true))
  }

  async pendingRemovals(): Promise<PendingRemoval[]> {
    return (await this.call('GET', '/api/removals/pending')) || []
  }

  async removalLog(): Promise<RemovalLogEntry[]> {
    return (await this.call('GET', '/api/removals/log')) || []
  }

  async trailers(itemId: string): Promise<TrailerInfo> {
    const r = await this.call('GET', '/api/trailers/' + encodeURIComponent(itemId))
    return { local: (r && r.local) || 0, remote: (r && r.remote) || [] }
  }

  async recaps(seriesId: string, season?: number): Promise<Recap[]> {
    return (await this.call('GET', '/api/recap/' + encodeURIComponent(seriesId)
      + (season != null ? '?season=' + season : ''))) || []
  }

  async discoverSearch(q: string): Promise<DiscoverItem[]> {
    const r = await this.call('GET', '/api/discover/search?q=' + encodeURIComponent(q))
    return ((r && r.items) || []).map(discoverFromWire)
  }

  async trending(kind: 'movie' | 'series' | 'anime'): Promise<DiscoverItem[]> {
    const r = await this.call('GET', '/api/discover/trending?kind=' + kind)
    return ((r && r.items) || []).map(discoverFromWire)
  }

  async request(item: DiscoverItem, choice?: SeasonChoice): Promise<RequestResult> {
    const r = await this.call('POST', '/api/request', requestBody(item, choice))
    return {
      title: (r && r.title) || item.title,
      state: r && (r.state === 'available' || r.state === 'none') ? r.state : 'downloading',
      message: (r && r.message) || '',
    }
  }

  async dismissed(): Promise<DismissedEntry[]> {
    return dismissedFromWire(await this.call('GET', '/api/discover/dismissed'))
  }

  async dismiss(item: DiscoverItem, reason: DismissReason): Promise<void> {
    if (item.tmdbId == null) throw new Error('This title has no TMDB id')
    await this.call('PUT', '/api/discover/dismissed', {
      kind: item.kind, tmdbId: item.tmdbId, reason, title: item.title, year: item.year, posterUrl: item.posterUrl, anime: item.anime,
    })
  }

  async restore(kind: 'movie' | 'series', tmdbId: number): Promise<void> {
    await this.call('DELETE', '/api/discover/dismissed/' + kind + '/' + tmdbId)
  }

  async downloads(): Promise<DiscoverItem[]> {
    const r = await this.call('GET', '/api/discover/downloads', undefined, true)
    return ((r && r.items) || []).map(discoverFromWire)
  }

  async discoverDetail(item: DiscoverItem): Promise<DiscoverDetail> {
    const r = await this.call('GET', '/api/discover/detail?' + idQuery(item), undefined, true)
    return detailFromWire(r, item)
  }

  async discoverRecaps(item: DiscoverItem, season?: number): Promise<Recap[]> {
    let q = idQuery(item).replace(/^kind=[a-z]+&?/, '')
    if (season != null) q += (q ? '&' : '') + 'season=' + season
    return (await this.call('GET', '/api/discover/recaps?' + q, undefined, true)) || []
  }

  async cancelRequest(item: DiscoverItem): Promise<CancelResult> {
    const body: { kind: string; tmdbId?: number; tvdbId?: number } = { kind: item.kind }
    if (item.tmdbId != null) body.tmdbId = item.tmdbId
    if (item.tvdbId != null) body.tvdbId = item.tvdbId
    const r = await this.call('POST', '/api/request/cancel', body, true)
    return { title: (r && r.title) || item.title, message: (r && r.message) || '' }
  }

  async streamingServices(): Promise<StreamingService[]> {
    return servicesFromWire(await this.call('GET', '/api/streaming/services', undefined, true))
  }

  async titleLookup(items: { kind: 'movie' | 'series'; tmdbId: number }[]): Promise<TitleLookup[]> {
    if (!items.length) return []
    return lookupFromWire(await this.call('POST', '/api/titles/lookup', { items: items.slice(0, 200) }))
  }

  async titleInfo(kind: 'movie' | 'series', tmdbId: number): Promise<TitleInfo> {
    return titleInfoFromWire(await this.call('GET', '/api/titles/' + kind + '/' + tmdbId))
  }

  async letterboxdStatus(): Promise<LetterboxdStatus> {
    return statusFromWire(await this.call('GET', '/api/letterboxd/status', undefined, 'any'))
  }

  async letterboxdSettings(partial: Partial<LetterboxdSettings>): Promise<LetterboxdSettings> {
    return settingsFromWire(await this.call('PUT', '/api/letterboxd/settings', partial, 'any'))
  }

  async letterboxdSync(): Promise<SyncResult> {
    return resultOrThrow(await this.call('POST', '/api/letterboxd/sync', undefined, 'any'))
  }

  async letterboxdImport(file: File): Promise<SyncResult> {
    const form = new FormData()
    form.append('file', file, file.name)
    return resultOrThrow(await this.call('POST', '/api/letterboxd/import', form, 'any'))
  }

  async letterboxdClearUnmatched(): Promise<void> {
    await this.call('DELETE', '/api/letterboxd/unmatched', undefined, 'any')
  }

  async letterboxdEntry(tmdbId: number): Promise<LetterboxdEntry | null> {
    try {
      return entryFromWire(await this.call('GET', '/api/letterboxd/entry/' + tmdbId))
    } catch (e) {
      if (e instanceof CompanionError && e.status === 404) return null
      throw e
    }
  }

  async letterboxdWatchlist(sort: WatchlistSort): Promise<WatchlistItem[]> {
    return watchlistFromWire(await this.call('GET', '/api/letterboxd/watchlist?sort=' + sort, undefined, 'any'))
  }

  async requestOptions(): Promise<RequestOptions> {
    const r = await this.call('GET', '/api/request/options')
    const d = (r && r.defaults) || {}
    return {
      movie: (r && r.movie) || null,
      series: (r && r.series) || null,
      defaults: {
        movieProfileId: typeof d.movieProfileId === 'number' ? d.movieProfileId : null,
        movieRootFolder: d.movieRootFolder || null,
        seriesProfileId: typeof d.seriesProfileId === 'number' ? d.seriesProfileId : null,
        seriesRootFolder: d.seriesRootFolder || null,
      },
    }
  }

  ytStreamUrl(youtubeId: string, quality: TrailerQuality): string {
    // A <video> sends no header: on the TV the media token (?tt=) passes the PIN gate.
    return companionMediaUrl(ytStreamUrl(this.base, youtubeId, quality, this.token))
  }
}

function resultOrThrow(r: any): SyncResult {
  const out = syncResultFromWire(r)
  if (!out) throw new CompanionError(502, 'The Terminal server sent no result')
  return out
}

const HIDDEN_KEY = 'hidden'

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

  async capabilities(): Promise<Capabilities> {
    return NO_CAPABILITIES
  }

  async settings(): Promise<ExtrasSettings> {
    return DEFAULT_SETTINGS
  }

  async saveSettings(): Promise<void> {
    throw new UnsupportedError('Settings')
  }

  async hidden(): Promise<HiddenEntry[]> {
    return loadJson<HiddenEntry[]>(HIDDEN_KEY) || []
  }

  async hide(itemId: string): Promise<void> {
    const list = (await this.hidden()).filter((h) => h.itemId !== itemId)
    list.push({ itemId, hiddenAt: new Date().toISOString() })
    saveJson(HIDDEN_KEY, list)
  }

  async unhide(itemId: string): Promise<void> {
    saveJson(HIDDEN_KEY, (await this.hidden()).filter((h) => h.itemId !== itemId))
  }

  async keep(): Promise<string[]> {
    return []
  }

  async setKeep(): Promise<void> {
    throw new UnsupportedError('Keeping')
  }

  async deleteItem(): Promise<DeleteResult> {
    throw new UnsupportedError('Deleting')
  }

  async refreshLibrary(): Promise<LibraryScan> {
    throw new UnsupportedError('Refreshing the library')
  }

  async libraryScan(): Promise<LibraryScan> {
    throw new UnsupportedError('Refreshing the library')
  }

  async transcodeStatus(): Promise<TranscodeInfo> {
    throw new UnsupportedError('Transcode status')
  }

  async pendingRemovals(): Promise<PendingRemoval[]> {
    return []
  }

  async removalLog(): Promise<RemovalLogEntry[]> {
    return []
  }

  async trailers(): Promise<TrailerInfo> {
    return { local: 0, remote: [] }
  }

  async recaps(): Promise<Recap[]> {
    return []
  }

  ytStreamUrl(): string {
    throw new UnsupportedError('Playing YouTube videos')
  }

  async discoverSearch(): Promise<DiscoverItem[]> {
    throw new UnsupportedError('Adding to the library')
  }

  async trending(): Promise<DiscoverItem[]> {
    throw new UnsupportedError('Trending')
  }

  async request(): Promise<RequestResult> {
    throw new UnsupportedError('Adding to the library')
  }

  async requestOptions(): Promise<RequestOptions> {
    throw new UnsupportedError('Adding to the library')
  }

  async dismissed(): Promise<DismissedEntry[]> {
    return []
  }

  async dismiss(): Promise<void> {
    throw new UnsupportedError('Hiding titles')
  }

  async restore(): Promise<void> {
    throw new UnsupportedError('Hiding titles')
  }

  async downloads(): Promise<DiscoverItem[]> {
    throw new UnsupportedError('Downloads')
  }

  async discoverDetail(): Promise<DiscoverDetail> {
    throw new UnsupportedError('Title details')
  }

  async discoverRecaps(): Promise<Recap[]> {
    throw new UnsupportedError('Recaps')
  }

  async cancelRequest(): Promise<CancelResult> {
    throw new UnsupportedError('Cancelling downloads')
  }

  async streamingServices(): Promise<StreamingService[]> {
    throw new UnsupportedError('Streaming services')
  }

  async titleLookup(): Promise<TitleLookup[]> {
    return []
  }

  async titleInfo(): Promise<TitleInfo> {
    throw new UnsupportedError('Title details')
  }

  async letterboxdStatus(): Promise<LetterboxdStatus> {
    throw new UnsupportedError('Letterboxd')
  }

  async letterboxdSettings(): Promise<LetterboxdSettings> {
    throw new UnsupportedError('Letterboxd')
  }

  async letterboxdSync(): Promise<SyncResult> {
    throw new UnsupportedError('Letterboxd')
  }

  async letterboxdImport(): Promise<SyncResult> {
    throw new UnsupportedError('Letterboxd')
  }

  async letterboxdClearUnmatched(): Promise<void> {
    throw new UnsupportedError('Letterboxd')
  }

  async letterboxdEntry(): Promise<LetterboxdEntry | null> {
    return null
  }

  async letterboxdWatchlist(): Promise<WatchlistItem[]> {
    throw new UnsupportedError('The Letterboxd watchlist')
  }
}
