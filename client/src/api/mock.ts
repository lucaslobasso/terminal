// Development-only fake backend: `npm run dev`, then open the app with `?mock=1`. Every screen
// renders from made-up fixtures with generated artwork, so UI work needs no Jellyfin server.
// `&nocomp=1` drops the companion features (LocalExtras); `&video=<url>` gives playback a real
// file to load. app.tsx only reaches this file behind `import.meta.env.DEV`, so production
// builds tree-shake it away. Keep it free of top-level side effects for that reason.

import type {
  Chapter, HiddenEntry, VideoFile, HomeData, ImageRef, Library, MediaApi, MediaItem, Page, PlaybackPlan, Person,
  Segment, SortKey, SubtitleTrack, UserSummary,
} from './types'
import { filterHidden } from './hidden'
import { pickByIds } from './provider-match'
import {
  DEFAULT_SETTINGS, type Capabilities, type TranscodeEpisode, type TranscodeInfo, type TranscodeStatus, type DiscoverItem, type WatchProvider, type RequestOptions, type RequestResult, type DeleteResult, type DeleteScope, type Extras, type ExtrasSettings,
  CompanionError, type LibraryScan, type PendingRemoval, type Recap, type RemovalLogEntry, type TrailerInfo,
  type CancelResult, type DiscoverDetail, type Progress, type DismissedEntry, type SeasonChoice, type DismissReason, type WatchlistItem,
  type StreamingService, type TitleInfo, type TitleLookup,
} from './companion'
import type { LetterboxdEntry, LetterboxdSettings, LetterboxdStatus, SyncResult, WatchlistSort } from './letterboxd'
import type { TrailerQuality } from './youtube'
import type { ItemMarks, SkipData } from '../player/skip'
import type { TrackPrefs } from '../player/tracks'

// ---- artwork ---------------------------------------------------------------------------

function hash(s: string): number {
  let h = 0
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0
  return Math.abs(h)
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function svg(w: number, h: number, body: string): ImageRef {
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '">'
    + body + '</svg>')
}

function palette(seed: string): [string, string, string] {
  const h = hash(seed) % 360
  return ['hsl(' + h + ',45%,32%)', 'hsl(' + ((h + 40) % 360) + ',55%,14%)', 'hsl(' + ((h + 180) % 360) + ',70%,62%)']
}

function backdropArt(seed: string): ImageRef {
  const [a, b, c] = palette(seed)
  const x = 900 + (hash(seed + 'x') % 700)
  const y = 150 + (hash(seed + 'y') % 400)
  return svg(1600, 900,
    '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="' + a + '"/>'
    + '<stop offset="1" stop-color="' + b + '"/></linearGradient>'
    + '<radialGradient id="r"><stop offset="0" stop-color="' + c + '" stop-opacity="0.75"/>'
    + '<stop offset="1" stop-color="' + c + '" stop-opacity="0"/></radialGradient></defs>'
    + '<rect width="1600" height="900" fill="url(#g)"/>'
    + '<circle cx="' + x + '" cy="' + y + '" r="420" fill="url(#r)"/>'
    + '<path d="M0 720 L420 520 L760 690 L1120 480 L1600 640 L1600 900 L0 900 Z" fill="#000" fill-opacity="0.35"/>')
}

function posterArt(seed: string, title: string): ImageRef {
  const [a, b, c] = palette(seed)
  const words = title.split(' ')
  const lines: string[] = []
  let cur = ''
  for (const w of words) {
    if ((cur + ' ' + w).trim().length > 11 && cur) {
      lines.push(cur)
      cur = w
    } else cur = (cur + ' ' + w).trim()
  }
  if (cur) lines.push(cur)
  const text = lines.slice(0, 3).map((l, i) =>
    '<text x="30" y="' + (500 + i * 46) + '" font-family="Georgia,serif" font-size="42" font-weight="700" fill="#fff">'
    + esc(l) + '</text>').join('')
  return svg(400, 600,
    '<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="' + a + '"/>'
    + '<stop offset="1" stop-color="' + b + '"/></linearGradient></defs>'
    + '<rect width="400" height="600" fill="url(#g)"/>'
    + '<circle cx="' + (120 + (hash(seed) % 180)) + '" cy="200" r="110" fill="' + c + '" fill-opacity="0.55"/>' + text)
}

function thumbArt(seed: string, label: string): ImageRef {
  const [a, b, c] = palette(seed)
  return svg(640, 360,
    '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="' + a + '"/>'
    + '<stop offset="1" stop-color="' + b + '"/></linearGradient></defs>'
    + '<rect width="640" height="360" fill="url(#g)"/>'
    + '<circle cx="' + (200 + (hash(seed) % 300)) + '" cy="140" r="90" fill="' + c + '" fill-opacity="0.5"/>'
    + '<text x="24" y="44" font-family="Arial,sans-serif" font-size="26" fill="#fff" fill-opacity="0.8">' + esc(label) + '</text>')
}

function logoArt(title: string): ImageRef {
  const w = Math.max(400, title.length * 92)
  return svg(w, 160,
    '<text x="0" y="118" font-family="Georgia,serif" font-size="112" font-weight="700" fill="#fff" letter-spacing="2">'
    + esc(title.toUpperCase()) + '</text>')
}

function portraitArt(name: string): ImageRef {
  const [a, b] = palette(name)
  const initials = name.split(' ').map((p) => p.charAt(0)).join('').slice(0, 2)
  return svg(300, 450,
    '<rect width="300" height="450" fill="' + b + '"/><circle cx="150" cy="170" r="80" fill="' + a + '"/>'
    + '<rect x="50" y="270" width="200" height="200" rx="100" fill="' + a + '"/>'
    + '<text x="150" y="195" text-anchor="middle" font-family="Arial,sans-serif" font-size="64" fill="#fff">' + esc(initials) + '</text>')
}

// ---- fixtures --------------------------------------------------------------------------

const MOVIE_TITLES = [
  'The Long Night Train', 'Amber Coast', 'Paper Satellites', 'Hollow Pines', 'A Quiet Engine', 'The Glass Orchard',
  'Northbound', 'Saltwater Kings', 'Midnight Ledger', 'The Cartographer', 'Small Hours', 'Iron Lullaby',
  'Velvet Static', 'Second Sunrise', 'The Last Lighthouse', 'Copper Rain', 'Borrowed Time', 'Signal & Noise',
  'Winter Arcade', 'The Understudy', 'Low Tide', 'Electric Garden', 'Far From Kansas City, A Very Long Title Indeed',
  'Ghost Frequency', 'The Weight of Water', 'Dust Choir', 'Neon Parish', 'Seven Bridges', 'Kite Season', 'Red Meridian',
  'The Ninth Floor', 'Orbital', 'Harbor Lights', 'Field Notes', 'The Last Courier', 'Blue Hour', 'Static Bloom',
  'Thousand Doors', 'Afterglow', 'Lantern Road',
]
const SERIES_TITLES = [
  'Station Eleven Below', 'The Cold Archive', 'Moonlit Kitchen', 'Parallel Lines', 'Starfall Academy', 'Office of Lost Things',
  'Kaiju Weather', 'Tidewater', 'The Night Market', 'Spirit Courier',
]
const GENRES = ['Drama', 'Sci-Fi', 'Thriller', 'Comedy', 'Adventure', 'Mystery', 'Animation', 'Romance', 'Crime', 'Fantasy']
const NAMES = [
  'Ada Okafor', 'Bruno Salgado', 'Chiara Neri', 'Dmitri Volkov', 'Elena Park', 'Felix Moreau', 'Grace Lindqvist',
  'Hiro Tanaka', 'Isabel Cruz', 'Jonah Reyes', 'Kira Mendes', 'Liam Doyle', 'Maya Haddad', 'Noah Fischer',
]
const OVERVIEW = 'When a retired cartographer receives a map of a coastline that does not exist, she sets out with '
  + 'her estranged son to find it, chasing rumours through fog-bound harbour towns and the memories they both '
  + 'tried to leave behind. Along the way, old debts surface, a storm closes the only road home, and the line '
  + 'between the places we draw and the places we lose starts to blur.'

const DAY = 86400000

function iso(daysAgo: number): string {
  return new Date(Date.now() - daysAgo * DAY).toISOString()
}

interface Store {
  libraries: Library[]
  items: { [id: string]: MediaItem }
  byLibrary: { [libId: string]: string[] }
  seasons: { [seriesId: string]: string[] }
  episodes: { [seasonId: string]: string[] }
  added: { [id: string]: number }
}

function people(seed: string): Person[] {
  const out: Person[] = []
  const start = hash(seed) % NAMES.length
  for (let i = 0; i < 9; i++) {
    const name = NAMES[(start + i) % NAMES.length]
    const kind = i === 7 ? 'director' : i === 8 ? 'writer' : 'actor'
    out.push({
      id: 'p-' + hash(name), name, kind,
      role: kind === 'actor' ? 'Character ' + (i + 1) : kind === 'director' ? 'Director' : 'Writer',
      image: i === 5 ? undefined : portraitArt(name),
    })
  }
  return out
}

function build(): Store {
  const s: Store = {
    libraries: [
      { id: 'lib-movies', title: 'Movies', kind: 'movies' },
      { id: 'lib-shows', title: 'Shows', kind: 'series' },
    ],
    items: {}, byLibrary: { 'lib-movies': [], 'lib-shows': [] }, seasons: {}, episodes: {}, added: {},
  }
  MOVIE_TITLES.forEach((title, i) => {
    const id = 'm' + i
    const h = hash(title)
    const it: MediaItem = {
      id, kind: 'movie', title, year: 1978 + (h % 47), overview: i % 9 === 4 ? undefined : OVERVIEW,
      durationMs: (84 + (h % 70)) * 60000, rating: 5 + (h % 45) / 10, officialRating: ['PG', 'PG-13', 'R', 'TV-MA'][h % 4],
      genres: [GENRES[h % GENRES.length], GENRES[(h >> 3) % GENRES.length]].filter((g, k, a) => a.indexOf(g) === k),
      poster: i === 13 ? undefined : posterArt(title, title), backdrop: backdropArt(title), thumb: backdropArt(title + 't'),
      logo: i % 3 === 0 ? logoArt(title) : undefined,
      tagline: i % 2 === 0 ? 'Some maps lead home. This one leads further.' : undefined,
      studios: ['Northlight Pictures'], providerIds: { tmdb: String(5000 + i) },
    }
    if (i === 3) it.genres = ['Animation', 'Anime']
    if (i === 1 || i === 6) { it.positionMs = it.durationMs! * 0.42; it.progress = 0.42; it.lastPlayedAt = iso(1 + i) }
    if (i % 5 === 2) { it.played = true; it.lastPlayedAt = iso(10 + i) }
    s.items[id] = it
    s.byLibrary['lib-movies'].push(id)
    s.added[id] = i
  })
  SERIES_TITLES.forEach((title, i) => {
    const id = 's' + i
    const h = hash(title)
    const lib = 'lib-shows'
    const anime = i >= 6
    const series: MediaItem = {
      id, kind: 'series', title, year: 2005 + (h % 20), overview: OVERVIEW, rating: 6 + (h % 35) / 10,
      officialRating: 'TV-14', genres: anime ? ['Animation', 'Anime'] : [GENRES[h % GENRES.length], 'Drama'],
      poster: posterArt(title, title), backdrop: backdropArt(title), thumb: backdropArt(title + 't'),
      logo: i % 2 === 0 ? logoArt(title) : undefined, tagline: i === 0 ? 'The end was only the beginning.' : undefined,
      unplayedCount: 0, providerIds: { tmdb: String(6000 + i) },
    }
    s.items[id] = series
    s.byLibrary[lib].push(id)
    s.added[id] = 50 + i
    s.seasons[id] = []
    const seasonCount = 1 + (h % 4)
    let unplayed = 0
    for (let sn = 1; sn <= seasonCount; sn++) {
      const sid = id + '-s' + sn
      s.items[sid] = { id: sid, kind: 'season', title: 'Season ' + sn, seasonNumber: sn, seriesId: id, seriesTitle: title, poster: series.poster }
      s.seasons[id].push(sid)
      s.episodes[sid] = []
      const epCount = 6 + ((h >> sn) % 7)
      for (let en = 1; en <= epCount; en++) {
        const eid = sid + '-e' + en
        const ep: MediaItem = {
          id: eid, kind: 'episode', title: ['Pilot', 'The Arrival', 'Undertow', 'Glass Houses', 'Night Shift', 'Echoes', 'Lanterns',
            'Crossing', 'The Long Way Round', 'Fault Lines', 'Afterimage', 'Homecoming'][(en - 1) % 12],
          seriesId: id, seriesTitle: title, seasonId: sid, seasonNumber: sn, episodeNumber: en, overview: OVERVIEW.slice(0, 160),
          durationMs: (22 + (h % 3) * 20) * 60000, poster: series.poster, thumb: thumbArt(eid, 'S' + sn + ' E' + en),
          backdrop: series.backdrop, logo: series.logo,
        }
        // The first series is half-way through season 2; others vary.
        const watchedUpTo = i === 0 ? (sn === 1 ? 99 : sn === 2 ? 3 : 0) : i === 1 ? (sn === 1 ? 99 : 0) : i === 3 ? 2 : 0
        if (en <= watchedUpTo) { ep.played = true; ep.lastPlayedAt = iso(3 + sn) } else unplayed++
        if (i === 0 && sn === 2 && en === 4) { ep.positionMs = ep.durationMs! * 0.3; ep.progress = 0.3; ep.lastPlayedAt = iso(0.2) }
        s.items[eid] = ep
        s.episodes[sid].push(eid)
      }
    }
    series.unplayedCount = unplayed
  })
  return s
}

/** Chapters spread over the runtime, with stills (the last one has none, as on many files). */
/** A file's video stream: mostly 4K HEVC; some Dolby Vision-only or AV1 ("Encode unsupported"). */
function mockVideo(id: string): VideoFile {
  const h = hash(id)
  if (h % 5 === 0) return { container: 'mkv', codec: 'hevc', profile: 'Main 10', bitDepth: 10, width: 3840, rangeType: 'DOVI', bitrate: 26000000 }
  if (h % 11 === 0) return { container: 'mkv', codec: 'av1', profile: 'Main', bitDepth: 10, width: 3840, rangeType: 'HDR10', bitrate: 12000000 }
  return { container: 'mkv', codec: 'hevc', profile: 'Main 10', bitDepth: 10, width: 3840, rangeType: 'HDR10', bitrate: 18000000 }
}

function mockChapters(it: MediaItem): Chapter[] {
  const names = it.kind === 'episode'
    ? ['Cold open', 'Opening', 'Part A', 'Part B', 'Ending', 'Preview']
    : ['Prologue', 'The harbor', 'Signal', 'Night crossing', 'The archive', 'Lighthouse', 'Return', 'Credits']
  const weights = it.kind === 'episode' ? [0, 0.06, 0.1, 0.48, 0.92, 0.97] : [0, 0.08, 0.2, 0.36, 0.52, 0.7, 0.84, 0.95]
  return names.map((name, i) => {
    const c: Chapter = { startMs: Math.round(it.durationMs! * weights[i]), name }
    if (i < names.length - 1) c.image = thumbArt(it.id + '-ch' + i, name)
    return c
  })
}

function delay<T>(v: T, ms = 120): Promise<T> {
  return new Promise((resolve) => setTimeout(() => resolve(v), ms))
}

function copy(it: MediaItem): MediaItem {
  return Object.assign({}, it)
}

export class MockApi implements MediaApi {
  readonly userName = 'Mock Viewer'
  readonly userId = 'u-me'
  private s = build()
  private video: string

  constructor(video?: string) {
    this.video = video || ''
  }

  imageUrl(ref: ImageRef): string {
    return ref
  }

  private list(ids: string[]): MediaItem[] {
    return ids.map((id) => copy(this.s.items[id]))
  }

  private nextUpSync(seriesId: string): MediaItem | null {
    let started = false
    let candidate: MediaItem | null = null
    for (const sid of this.s.seasons[seriesId] || []) {
      for (const eid of this.s.episodes[sid]) {
        const ep = this.s.items[eid]
        if (ep.played || ep.positionMs) started = true
        if (!ep.played && !candidate) candidate = ep
      }
    }
    return started && candidate ? copy(candidate) : null
  }

  async libraries(): Promise<Library[]> {
    return delay(this.s.libraries.slice())
  }

  async home(hidden?: HiddenEntry[]): Promise<HomeData> {
    const all = Object.keys(this.s.items).map((k) => this.s.items[k])
    const resume = all.filter((it) => it.positionMs && !it.played && it.kind !== 'season')
    const next: MediaItem[] = []
    for (const lib of this.s.libraries) {
      for (const id of this.s.byLibrary[lib.id]) {
        if (this.s.items[id].kind !== 'series') continue
        const n = this.nextUpSync(id)
        if (n && !n.positionMs) next.push(n)
      }
    }
    const cw = resume.map(copy).concat(next)
    cw.sort((a, b) => Date.parse(b.lastPlayedAt || '1970') - Date.parse(a.lastPlayedAt || '1970'))
    return delay({
      continueWatching: filterHidden(cw, hidden || []),
      libraries: this.s.libraries.slice(),
      latest: this.s.libraries.map((library) => ({
        library,
        items: this.list(this.s.byLibrary[library.id].slice().sort((a, b) => this.s.added[b] - this.s.added[a]).slice(0, 16)),
      })),
    })
  }

  async libraryItems(libraryId: string, start: number, limit: number, sort: SortKey): Promise<Page<MediaItem>> {
    const ids = (this.s.byLibrary[libraryId] || []).slice()
    if (sort === 'name') ids.sort((a, b) => this.s.items[a].title.localeCompare(this.s.items[b].title))
    else if (sort === 'added') ids.sort((a, b) => this.s.added[b] - this.s.added[a])
    else if (sort === 'rating') ids.sort((a, b) => (this.s.items[b].rating || 0) - (this.s.items[a].rating || 0))
    else ids.sort((a, b) => (this.s.items[b].year || 0) - (this.s.items[a].year || 0))
    return delay({ items: this.list(ids.slice(start, start + limit)), total: ids.length })
  }

  async item(id: string): Promise<MediaItem> {
    const it = this.s.items[id]
    if (!it) throw new Error('Not found')
    const out = copy(it)
    if (it.kind === 'movie' || it.kind === 'series') {
      out.people = people(it.title)
      out.localTrailerCount = hash(it.title) % 3 === 0 ? 1 : 0
      out.remoteTrailers = [{ name: it.title + ' — Official Trailer', url: 'https://www.youtube.com/watch?v=aaaaaaaaaaa' }]
      out.canDelete = true
    }
    if ((it.kind === 'movie' || it.kind === 'episode') && it.durationMs) out.chapters = mockChapters(it)
    if (it.kind === 'movie' || it.kind === 'episode') out.video = mockVideo(it.id)
    return delay(out, 80)
  }

  async seasons(seriesId: string): Promise<MediaItem[]> {
    return delay(this.list(this.s.seasons[seriesId] || []))
  }

  async episodes(_seriesId: string, seasonId: string, start: number, limit: number): Promise<Page<MediaItem>> {
    const ids = this.s.episodes[seasonId] || []
    return delay({ items: this.list(ids.slice(start, start + limit)), total: ids.length })
  }

  async seriesFiles(seriesId: string): Promise<MediaItem[]> {
    const ids = (this.s.seasons[seriesId] || []).reduce((acc: string[], sid) => acc.concat(this.s.episodes[sid] || []), [])
    return delay(ids.map((id) => {
      const it = this.s.items[id]
      return { id, kind: it.kind, title: it.title, seasonNumber: it.seasonNumber, episodeNumber: it.episodeNumber, video: mockVideo(id) }
    }), 60)
  }

  async nextUp(seriesId: string): Promise<MediaItem | null> {
    const n = this.nextUpSync(seriesId)
    if (n) return delay(n)
    const first = this.s.seasons[seriesId] && this.s.seasons[seriesId][0]
    return delay(first ? copy(this.s.items[this.s.episodes[first][0]]) : null)
  }

  async episodeAfter(episode: MediaItem): Promise<MediaItem | null> {
    if (!episode.seasonId || !episode.seriesId) return null
    const ids = (this.s.seasons[episode.seriesId] || []).reduce((acc: string[], sid) => acc.concat(this.s.episodes[sid]), [])
    const i = ids.indexOf(episode.id)
    return delay(i >= 0 && i + 1 < ids.length ? copy(this.s.items[ids[i + 1]]) : null)
  }

  /** Library items that are also "available" discover fixtures carry their ids. */
  private withIds(it: MediaItem): MediaItem {
    const c = copy(it)
    const d = MOCK_DISCOVER.filter((x) => x.state === 'available' && x.title === it.title && x.kind === it.kind)[0]
    if (d) c.providerIds = { tmdb: String(d.tmdbId), tvdb: d.tvdbId != null ? String(d.tvdbId) : '' }
    return c
  }

  async search(query: string): Promise<MediaItem[]> {
    const q = query.toLowerCase()
    const all = Object.keys(this.s.items).map((k) => this.s.items[k])
    return delay(all.filter((it) => (it.kind === 'movie' || it.kind === 'series') && it.title.toLowerCase().indexOf(q) >= 0).map((it) => this.withIds(it)))
  }

  async findByProviderIds(kind: 'movie' | 'series', ids: { tmdb?: number | null; tvdb?: number | null }, title: string): Promise<MediaItem | null> {
    return pickByIds(await this.search(title), kind, ids)
  }

  async similar(id: string, limit = 16): Promise<MediaItem[]> {
    const it = this.s.items[id]
    const pool = it && it.kind === 'series' ? this.s.byLibrary['lib-shows'] : this.s.byLibrary['lib-movies']
    return delay(this.list(pool.filter((x) => x !== id).slice(0, limit)))
  }

  async localTrailers(id: string): Promise<MediaItem[]> {
    const it = this.s.items[id]
    if (!it || hash(it.title) % 3 !== 0) return delay([])
    return delay([{ id: id + '-trailer', kind: 'other', title: it.title + ' (trailer)', durationMs: 150000 }])
  }

  async resetProgress(id: string): Promise<void> {
    const it = this.s.items[id]
    if (it) { delete it.positionMs; delete it.progress }
    return delay(undefined)
  }

  async setPlayed(id: string, played: boolean): Promise<void> {
    const mark = (it: MediaItem) => {
      it.played = played
      delete it.positionMs
      delete it.progress
      if (played) it.lastPlayedAt = new Date().toISOString()
    }
    const it = this.s.items[id]
    if (!it) throw new Error('Not found')
    mark(it)
    if (it.kind === 'series') {
      for (const sid of this.s.seasons[id]) for (const eid of this.s.episodes[sid]) mark(this.s.items[eid])
      it.unplayedCount = played ? 0 : (this.s.seasons[id] || []).reduce((n, sid) => n + this.s.episodes[sid].length, 0)
    }
    return delay(undefined)
  }

  async libraryOf(itemId: string): Promise<string | null> {
    const it = this.s.items[itemId]
    const id = it && it.seriesId ? it.seriesId : itemId
    for (const lib in this.s.byLibrary) if (this.s.byLibrary[lib].indexOf(id) >= 0) return lib
    return null
  }

  /** With a real file, an intro near the start so the skip button can be seen. */
  async segments(): Promise<Segment[]> {
    return this.video ? [{ kind: 'intro', startMs: 3000, endMs: 45000 }] : []
  }

  async users(): Promise<UserSummary[]> {
    return delay([{ id: 'u-me', name: 'Mock Viewer' }, { id: 'u-2', name: 'Guest' }, { id: 'u-3', name: 'Kids' }])
  }

  async playback(itemId: string): Promise<PlaybackPlan> {
    const it = this.s.items[itemId]
    return delay({
      itemId, mediaSourceId: itemId, sessionId: 'mock', url: this.video || 'mock://no-video', hls: false, method: 'direct',
      durationMs: (it && it.durationMs) || 150000, audio: this.video ? MOCK_AUDIO : [], subtitles: this.video ? MOCK_SUBS : [],
      audioIndex: this.video ? 1 : -1, defaultSubtitleIndex: -1,
      burnedSubtitleIndex: -1, fontUrls: [],
    })
  }

  /** A data: URL in Jellyfin's Stream.js shape: one numbered line every 4 s, so drawn subtitles can be seen. */
  subtitleUrl(plan: PlaybackPlan, track: SubtitleTrack): string {
    const events: { Text: string; StartPositionTicks: number; EndPositionTicks: number }[] = []
    for (let s = 1; s * 4000 < plan.durationMs; s++) {
      events.push({ Text: track.label + ' line ' + s + ' -> "a != b"\nat ' + (s * 4) + ' s', StartPositionTicks: s * 4000 * 10000, EndPositionTicks: (s * 4000 + 3000) * 10000 })
    }
    return 'data:application/json,' + encodeURIComponent(JSON.stringify({ TrackEvents: events }))
  }

  async reportStart(): Promise<void> { /* nothing to report */ }
  async reportProgress(): Promise<void> { /* nothing to report */ }
  async reportStop(): Promise<void> { /* nothing to report */ }
}

// Made-up tracks, so the player's menus have something to list (choosing one reloads the file).
const MOCK_AUDIO = [
  { index: 1, ordinal: 0, language: 'jpn', label: 'Japanese - AAC - Stereo', codec: 'aac', isDefault: true },
  { index: 2, ordinal: 1, language: 'eng', label: 'English - AC3 - 5.1', codec: 'ac3', isDefault: false },
]
const MOCK_SUBS = [
  { index: 3, language: 'eng', label: 'English', codec: 'srt', isText: true, isAss: false, isForced: false, isHearingImpaired: false, isDefault: false },
  { index: 4, language: 'spa', label: 'Spanish', codec: 'srt', isText: true, isAss: false, isForced: false, isHearingImpaired: false, isDefault: false },
]

const MOCK_ANIME = ['Signal Fire', 'Paper Town', 'Ember Court', 'Night Ferry', 'Kitsune Line', 'Moonlit Courier']

/** Square SVG "logo" for a mock streaming service. */
function mockLogo(letter: string, fill: string): string {
  return 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="92" height="92"><rect width="92" height="92" fill="' + fill + '"/><text x="46" y="62" font-size="48" font-family="sans-serif" font-weight="700" text-anchor="middle" fill="#fff">' + letter + '</text></svg>')
}
const MOCK_NETFLIX: WatchProvider = { id: 8, name: 'Netflix', logoUrl: mockLogo('N', '#b20710'), kind: 'stream' }
const MOCK_PROVIDERS: WatchProvider[] = [
  { id: 384, name: 'HBO Max', logoUrl: mockLogo('H', '#5a2ca0'), kind: 'stream' },
  { id: 100, name: 'Movistar TV', logoUrl: mockLogo('M', '#1a73e8'), kind: 'stream' },
  { id: 337, name: 'Disney Plus', logoUrl: mockLogo('D', '#0c2d6b'), kind: 'stream' },
  { id: 300, name: 'Pluto TV', logoUrl: mockLogo('P', '#c9a400'), kind: 'free' },
  { id: 73, name: 'Tubi', logoUrl: null, kind: 'ads' },
]
/** The services the mock admin can pick in Settings (Netflix is picked at first, as the fixtures flag it). */
const MOCK_SERVICES: StreamingService[] = [MOCK_NETFLIX].concat(MOCK_PROVIDERS.filter((p) => p.logoUrl)).concat([
  { id: 119, name: 'Amazon Prime Video', logoUrl: mockLogo('A', '#00a8e1'), kind: 'stream' },
  { id: 531, name: 'Paramount Plus', logoUrl: mockLogo('P', '#0064ff'), kind: 'stream' },
] as WatchProvider[]).map((p) => ({ id: p.id, name: p.name, logoUrl: p.logoUrl }))

/** Letterboxd average of a mock title: none for every fifth id on the first ask (the server is still fetching it). */
function mockRating(tmdbId: number): number {
  return 2.6 + ((tmdbId * 7) % 20) / 10
}

const MOCK_DISCOVER: DiscoverItem[] = ([
  ['movie', 'Paper Satellites 2', 2026, 'none'], ['movie', 'Glass Harbor', 2025, 'none'], ['movie', 'Northbound', 2024, 'available'],
  ['movie', 'The Last Lighthouse', 2026, 'downloading'], ['movie', 'Salt Road', 2023, 'none'], ['movie', 'Midnight Orchard', 2025, 'none'],
  ['series', 'The Cold Archive', 2025, 'available'], ['series', 'Tidewater Nights', 2026, 'none'], ['series', 'Ember Court', 2024, 'downloading'],
  ['series', 'Signal Fire', 2026, 'none'], ['series', 'Paper Town', 2022, 'none'],
  ['movie', 'Quiet Frequency', 2026, 'downloading'], ['series', 'Stonebridge', 2025, 'downloading'], ['movie', 'Night Ferry', 2024, 'downloading'],
  ['series', 'Harbor Watch', 2026, 'downloading'], ['movie', 'Cold Storage', 2025, 'downloading'],
  ['series', 'Kitsune Line', 2026, 'none'], ['movie', 'Moonlit Courier', 2025, 'none'],
  ['series', 'Lantern Bay', 2025, 'none'], ['series', 'Driftwood County', 2024, 'none'],
] as [string, string, number, string][]).map((r, i) => ({
  kind: r[0] as 'movie' | 'series', title: r[1], year: r[2],
  overview: 'A quiet harbor town hides a signal that was never meant to be answered. When a local engineer decodes it, the whole coast starts to listen.',
  posterUrl: i === 3 ? null : posterArt(r[1], r[1]), tmdbId: 1000 + i, tvdbId: r[0] === 'series' ? 2000 + i : null,
  state: r[3] as DiscoverItem['state'], progress: null, anime: MOCK_ANIME.indexOf(r[1]) >= 0,
  // Some titles have no data on purpose: nothing is shown for them.
  providers: i % 5 === 1 || i === 0
    ? [MOCK_NETFLIX].concat(i % 3 === 1 ? MOCK_PROVIDERS : MOCK_PROVIDERS.slice(0, 1))
    : i % 3 === 0 ? undefined : i % 3 === 1 ? MOCK_PROVIDERS : MOCK_PROVIDERS.slice(0, 1),
  // A few titles are on the user's Netflix: flagged on the card, and Add asks "add anyway?".
  streamingOn: i % 5 === 1 || i === 0 ? ['Netflix'] : [],
  letterboxdRating: i % 4 === 3 ? null : Math.round(mockRating(1000 + i) * 10) / 10,
  tmdbRating: r[0] === 'series' ? Math.round(mockRating(3000 + i) * 20) / 10 : Math.round(mockRating(1000 + i) * 20) / 10,
}))

/** Starting progress of the mock downloads, by title (the rest start by searching). */
const MOCK_START: { [title: string]: Partial<Progress> } = {
  'The Last Lighthouse': { status: 'downloading', percent: 42 },
  'Ember Court': { status: 'searching', message: 'Searching for a release' },
  'Quiet Frequency': { status: 'queued' },
  'Stonebridge': { status: 'downloading', percent: 18, episodes: 8 },
  'Night Ferry': { status: 'importing', percent: 100 },
  'Harbor Watch': { status: 'stalled', percent: 63, message: 'No seeders, waiting' },
  'Cold Storage': { status: 'waiting', message: 'Waiting for a release to appear' },
}

function startProgress(title: string, kind: string): Progress {
  const o = MOCK_START[title] || { status: 'searching' }
  const p = Object.assign({ status: 'searching', percent: null, etaSeconds: null, sizeBytes: kind === 'movie' ? 4.2e9 : 18e9,
    leftBytes: null, message: null, episodes: null }, o) as Progress
  if (p.percent != null) {
    p.leftBytes = Math.round((p.sizeBytes as number) * (100 - p.percent) / 100)
    p.etaSeconds = p.status === 'downloading' ? Math.round((100 - p.percent) * 22) : null
  }
  return p
}

/** One poll later: searching, then queued, then the percent climbs until it imports. */
function advance(p: Progress): Progress {
  const n = Object.assign({}, p)
  if (n.status === 'searching') { n.status = 'queued'; n.message = null }
  else if (n.status === 'queued') { n.status = 'downloading'; n.percent = 3 }
  else if (n.status === 'downloading') {
    n.percent = Math.min(100, (n.percent || 0) + 7)
    if (n.percent >= 100) { n.status = 'importing'; n.etaSeconds = null; n.leftBytes = 0 }
  }
  if (n.status === 'downloading' && n.percent != null) {
    const size = n.sizeBytes || 4.2e9
    n.leftBytes = Math.round(size * (100 - n.percent) / 100)
    n.etaSeconds = Math.round((100 - n.percent) * 22)
  }
  return n
}

const MOCK_CAST = [
  ['Maren Voss', 'Dr. Ilse Hartmann'], ['Teodor Brandt', 'Captain Aldous'], ['Imogen Park', 'Nell'],
  ['Rafael Okoye', 'Deputy Sol'], ['Liesel Aaltonen', null], ['Jun Matsuda', 'The Keeper'],
] as [string, string | null][]

/** Companion features, all switched on, kept in memory. Deleting only pretends. */
export class MockExtras implements Extras {
  readonly shared = true
  private s: ExtrasSettings = Object.assign({}, DEFAULT_SETTINGS, { autoRemoveEnabled: true, streamingServices: [8] })
  private asked: { [key: string]: number } = {}
  private hiddenList: HiddenEntry[] = []
  private kept: string[] = ['m6']
  private prefs: { [id: string]: TrackPrefs } = {}
  private video: string

  constructor(video?: string) {
    this.video = video || ''
  }

  async skip(): Promise<SkipData> {
    return { season: {}, item: {} as ItemMarks }
  }
  async saveSeasonMark(): Promise<void> { /* ignored */ }
  async saveItemMark(): Promise<void> { /* ignored */ }
  async libraryPrefs(): Promise<{ [libraryId: string]: TrackPrefs }> {
    return this.prefs
  }
  async saveLibraryPrefs(libraryId: string, prefs: TrackPrefs): Promise<void> {
    this.prefs[libraryId] = prefs
  }
  async capabilities(): Promise<Capabilities> {
    return delay({ delete: true, trailers: true, recaps: true, autoRemove: true, request: true, trending: true, isAdmin: true, transcode: true, letterboxd: true }, 60)
  }
  async settings(): Promise<ExtrasSettings> {
    return delay(Object.assign({}, this.s))
  }
  async saveSettings(partial: Partial<ExtrasSettings>): Promise<void> {
    this.s = Object.assign({}, this.s, partial)
    return delay(undefined)
  }
  async hidden(): Promise<HiddenEntry[]> {
    return this.hiddenList.slice()
  }
  async hide(itemId: string): Promise<void> {
    this.hiddenList = this.hiddenList.filter((h) => h.itemId !== itemId).concat([{ itemId, hiddenAt: new Date().toISOString() }])
  }
  async unhide(itemId: string): Promise<void> {
    this.hiddenList = this.hiddenList.filter((h) => h.itemId !== itemId)
  }
  async keep(): Promise<string[]> {
    return this.kept.slice()
  }
  async setKeep(itemId: string, on: boolean): Promise<void> {
    this.kept = this.kept.filter((k) => k !== itemId).concat(on ? [itemId] : [])
  }
  async deleteItem(_itemId: string, scope: DeleteScope): Promise<DeleteResult> {
    return delay({ deleted: scope === 'item' ? 1 : 6, message: 'Pretended to delete (' + scope + ') — mock mode' }, 400)
  }
  private scanStart = 0
  private scanState(): LibraryScan {
    const t = Date.now() - this.scanStart
    return this.scanStart && t < 6000 ? { running: true, progress: Math.round((t / 6000) * 100) } : { running: false, progress: null }
  }
  async refreshLibrary(): Promise<LibraryScan> {
    this.scanStart = Date.now()
    return delay({ running: true, progress: 0 }, 200)
  }
  async libraryScan(): Promise<LibraryScan> {
    return delay(this.scanState(), 100)
  }
  private lib: Store | null = null
  async transcodeStatus(itemId: string): Promise<TranscodeInfo> {
    // Deterministic per id so every state shows up; "transcoding" ticks 0-100 over about a minute.
    const one = (id: string): TranscodeEpisode => {
      const h = hash(id)
      const status = (['done', 'done', 'transcoding', 'queued', 'failed', 'pending'] as TranscodeStatus[])[h % 6]
      return { id, status, progress: status === 'transcoding' ? Math.floor((Date.now() / 600 + h) % 100) : null }
    }
    const lib = this.lib || (this.lib = build())
    const seasons = lib.seasons[itemId] || (lib.episodes[itemId] ? [itemId] : [])
    const ids: string[] = []
    for (const sid of seasons) for (const e of lib.episodes[sid] || []) ids.push(e)
    if (!seasons.length) {
      const x = one(itemId)
      return delay({ status: x.status, progress: x.progress, done: x.status === 'done' ? 1 : 0, total: 1, episodes: [] }, 100)
    }
    const eps = ids.map(one)
    const active = eps.filter((e) => e.status === 'transcoding')[0] || eps.filter((e) => e.status === 'queued')[0]
    return delay({
      status: active ? active.status : eps.every((e) => e.status === 'done') ? 'done' : 'pending',
      progress: active ? active.progress : null,
      done: eps.filter((e) => e.status === 'done').length, total: eps.length, episodes: eps,
    }, 100)
  }
  async pendingRemovals(): Promise<PendingRemoval[]> {
    const day = (d: number) => new Date(Date.now() + d * DAY).toISOString()
    return delay([
      { itemId: 'm2', title: 'Paper Satellites', kind: 'movie', watchedAt: iso(5), removeAt: day(2), kept: false },
      { itemId: 's1-s1-e1', title: 'The Cold Archive · S1 E1', kind: 'episode', watchedAt: iso(4), removeAt: day(3), kept: false },
      { itemId: 'm6', title: 'Northbound', kind: 'movie', watchedAt: iso(6), removeAt: day(1), kept: true },
    ])
  }
  async removalLog(): Promise<RemovalLogEntry[]> {
    return delay([
      { itemId: 'x1', title: 'Harbor Lights', kind: 'movie', removedAt: iso(1), reason: 'auto', by: 'auto-remove' },
      { itemId: 'x2', title: 'Tidewater · S1 E3', kind: 'episode', removedAt: iso(2), reason: 'manual', by: 'Mock Viewer' },
    ])
  }
  async trailers(): Promise<TrailerInfo> {
    return delay({ local: 0, remote: [{ name: 'Official Trailer', youtubeId: 'aaaaaaaaaaa' }, { name: 'Teaser', youtubeId: 'bbbbbbbbbbb' }] })
  }
  async recaps(): Promise<Recap[]> {
    return delay([
      { youtubeId: 'ccccccccccc', title: 'Everything you need to know before the new season', channel: 'Recap Channel', durationSec: 512 },
      { youtubeId: 'ddddddddddd', title: 'Season recap in 5 minutes', channel: 'Another Channel', durationSec: 301 },
    ])
  }
  private discover: DiscoverItem[] = MOCK_DISCOVER.map((d) => Object.assign({}, d, {
    progress: d.state === 'downloading' ? startProgress(d.title, d.kind) : null,
  }))
  private find(item: DiscoverItem): DiscoverItem {
    const d = this.discover.filter((x) => x.kind === item.kind && x.tmdbId === item.tmdbId)[0]
    if (!d) throw new CompanionError(404, 'Not found on the Terminal server')
    return d
  }
  private view(d: DiscoverItem): DiscoverItem {
    return Object.assign({}, d, { progress: d.progress ? Object.assign({}, d.progress) : null })
  }
  /** Moves every running download one step (one poll). */
  private tick(): void {
    for (const d of this.discover) if (d.state === 'downloading' && d.progress) d.progress = advance(d.progress)
  }
  async discoverSearch(q: string): Promise<DiscoverItem[]> {
    const n = q.toLowerCase()
    return delay(this.discover.filter((d) => d.title.toLowerCase().indexOf(n) >= 0).map((d) => this.view(d)), 250)
  }
  async trending(kind: 'movie' | 'series' | 'anime'): Promise<DiscoverItem[]> {
    return delay(this.discover.filter((d) => (kind === 'anime' ? d.anime : d.kind === kind) && !this.isDismissed(d)).map((d) => this.view(d)), 200)
  }
  async request(item: DiscoverItem, choice?: SeasonChoice): Promise<RequestResult> {
    const d = this.find(item)
    if (d.state !== 'none') throw new CompanionError(409, d.title + ' is already added')
    d.state = 'downloading'
    d.progress = Object.assign(startProgress(d.title, d.kind), { status: 'searching', percent: null, etaSeconds: null, leftBytes: null, message: 'Searching for a release' } as Partial<Progress>)
    return delay({ title: d.title, state: 'downloading', message: 'Added ' + d.title + (choice && d.kind === 'series' ? ' (' + (choice.monitor === 'pick' ? 'Seasons ' + choice.seasons.join(', ') : choice.monitor === 'all' ? 'All seasons' : choice.monitor === 'first' ? 'First season' : 'Latest season') + ')' : '') + ' and searching for a release' } as RequestResult, 500)
  }
  private dismissedList: DismissedEntry[] = []
  private isDismissed(d: DiscoverItem): boolean {
    return this.dismissedList.some((e) => e.kind === d.kind && e.tmdbId === d.tmdbId)
  }
  async dismissed(): Promise<DismissedEntry[]> {
    return delay(this.dismissedList.slice())
  }
  async dismiss(item: DiscoverItem, reason: DismissReason): Promise<void> {
    if (item.tmdbId == null) throw new CompanionError(400, 'This title has no TMDB id')
    this.dismissedList = [{
      kind: item.kind, tmdbId: item.tmdbId, reason, title: item.title, year: item.year, posterUrl: item.posterUrl,
      anime: item.anime, at: new Date().toISOString(),
    } as DismissedEntry].concat(this.dismissedList.filter((e) => !(e.kind === item.kind && e.tmdbId === item.tmdbId)))
    return delay(undefined, 200)
  }
  async restore(kind: 'movie' | 'series', tmdbId: number): Promise<void> {
    this.dismissedList = this.dismissedList.filter((e) => !(e.kind === kind && e.tmdbId === tmdbId))
    return delay(undefined, 200)
  }
  async downloads(): Promise<DiscoverItem[]> {
    this.tick()
    return delay(this.discover.filter((d) => d.state === 'downloading').reverse().map((d) => this.view(d)), 150)
  }
  async discoverDetail(item: DiscoverItem): Promise<DiscoverDetail> {
    const d = this.find(item)
    if (d.state === 'downloading') this.tick()
    const odd = (d.tmdbId || 0) % 2 === 1
    const detail: DiscoverDetail = Object.assign(this.view(d), {
      anime: d.anime,
      backdropUrl: odd ? null : backdropArt(d.title),
      genres: ['Drama', 'Mystery', 'Sci-Fi'],
      runtimeMinutes: d.kind === 'movie' ? 118 : 52,
      rating: 7.4, tmdbRating: 7.4, certification: d.kind === 'movie' ? 'PG-13' : 'TV-14',
      network: d.kind === 'series' ? 'Northlight' : null, studio: d.kind === 'movie' ? 'Foghorn Pictures' : null,
      seasonCount: d.kind === 'series' ? 3 : null, status: d.kind === 'series' ? 'Continuing' : 'Released',
      releaseDate: (d.year || 2025) + '-03-14',
      cast: MOCK_CAST.map((c) => ({ name: c[0], character: c[1], photoUrl: null })),
      trailers: [{ name: 'Official Trailer', youtubeId: 'aaaaaaaaaaa' }, { name: 'Teaser', youtubeId: 'bbbbbbbbbbb' }],
      seasons: d.kind === 'series' ? [1, 2, 3].map((n) => ({ number: n, episodes: 8 + n, name: 'Season ' + n })) : [],
    })
    return delay(detail, 250)
  }
  async discoverRecaps(): Promise<Recap[]> {
    return this.recaps()
  }
  async cancelRequest(item: DiscoverItem): Promise<CancelResult> {
    const d = this.find(item)
    // "Has files": cancelling would leave them behind, so the server refuses.
    if (d.title === 'Stonebridge') {
      throw new CompanionError(409, 'Stonebridge already has files. Delete it from the library instead.')
    }
    if (d.state !== 'downloading') throw new CompanionError(409, d.title + ' is not downloading')
    d.state = 'none'
    d.progress = null
    return delay({ title: d.title, message: 'Cancelled ' + d.title }, 400)
  }
  async streamingServices(): Promise<StreamingService[]> {
    return delay(MOCK_SERVICES.slice(), 200)
  }
  async titleLookup(items: { kind: 'movie' | 'series'; tmdbId: number }[]): Promise<TitleLookup[]> {
    const out: TitleLookup[] = items.map((x) => {
      const key = x.kind + ':' + x.tmdbId
      this.asked[key] = (this.asked[key] || 0) + 1
      // Every fifth title has no rating on the first ask, as when the server is still fetching it.
      const pending = x.tmdbId % 5 === 0 && this.asked[key] < 2
      return {
        kind: x.kind, tmdbId: x.tmdbId, letterboxdRating: x.kind === 'series' || pending ? null : Math.round(mockRating(x.tmdbId) * 10) / 10,
        tmdbRating: Math.round(mockRating(x.tmdbId) * 20) / 10,
        streamingOn: x.tmdbId % 4 === 0 ? ['Netflix'] : [],
      }
    })
    return delay(out, 150)
  }
  async titleInfo(kind: 'movie' | 'series', tmdbId: number): Promise<TitleInfo> {
    const net = tmdbId % 4 === 0
    return delay({
      providers: (net ? [MOCK_NETFLIX] : []).concat(tmdbId % 3 === 0 ? [] : MOCK_PROVIDERS.slice(0, 3)),
      tmdbRating: 7.4,
      letterboxdRating: Math.round(mockRating(tmdbId) * 10) / 10,
      letterboxdUri: 'https://boxd.it/mock' + kind + tmdbId,
      streamingOn: net ? ['Netflix'] : [],
      originalLanguage: tmdbId % 2 === 0 ? 'ja' : 'en',
    }, 200)
  }
  async requestOptions(): Promise<RequestOptions> {
    return delay({
      movie: { profiles: [{ id: 1, name: 'HD-1080p' }, { id: 2, name: 'Ultra-HD' }, { id: 3, name: 'Any' }], roots: [{ path: '/data/movies' }, { path: '/data/movies-4k' }] },
      series: { profiles: [{ id: 1, name: 'HD-1080p' }, { id: 4, name: 'WEB-720p' }], roots: [{ path: '/data/tv' }] },
      defaults: { movieProfileId: 1, movieRootFolder: '/data/movies', seriesProfileId: 1, seriesRootFolder: '/data/tv' },
    })
  }

  // ---- Letterboxd ----
  private lb: LetterboxdStatus = {
    available: true,
    settings: { letterboxdUser: 'example_user', letterboxdEnabled: true, letterboxdList: 'to-download' },
    ownerUserId: 'u-me', running: false,
    lastSync: { at: new Date(Date.now() - 3 * 3600000).toISOString(), source: 'rss', read: 50, added: 2, updated: 1, marked: 3, dismissed: 2, unmatched: 2, error: null },
    entries: 412, fromRss: 50, fromExport: 362, marked: 188,
    unmatched: [
      { name: 'Short Film Nobody Has', year: 2019, letterboxdUri: 'https://boxd.it/aaaa', watchedDate: '2025-11-02', rating: 3.5, reason: 'no TMDB match' },
      { name: 'Obscure Documentary', year: null, letterboxdUri: null, watchedDate: null, rating: null, reason: 'no TMDB match' },
    ],
    lastResult: null,
    scrape: { running: false, phase: 'idle', done: 0, total: 0, error: null, finishedAt: new Date(Date.now() - 3 * 3600000).toISOString() },
    watchlist: 12, list: 4, feedUrl: '/api/letterboxd/radarr-list?token=mocktoken0123456789',
  }
  private scrapeStart = 0
  private lbView(): LetterboxdStatus {
    const t = Date.now() - this.scrapeStart
    const running = this.scrapeStart > 0 && t < 8000
    const scrape = running
      ? (t < 2000
        ? { running: true, phase: 'lists' as const, done: 0, total: 0, error: null, finishedAt: null }
        : { running: true, phase: 'films' as const, done: Math.round(((t - 2000) / 6000) * 40), total: 40, error: null, finishedAt: null })
      : this.lb.scrape
    return Object.assign({}, this.lb, { scrape, unmatched: this.lb.unmatched.slice() })
  }
  private lbResult(source: 'rss' | 'export'): SyncResult {
    return {
      source, read: source === 'export' ? 412 : 50, added: 3, updated: 1, matched: 40, unmatched: 2, marked: 5, alreadyPlayed: 30,
      notInLibrary: 300, skippedAddedLater: 2, dismissed: 6, errors: [],
      autoRemoveWouldDelete: {
        enabled: true, days: 7, count: 2, fromLetterboxd: 2,
        items: [
          { itemId: 'm2', title: 'Paper Satellites', kind: 'movie', watchedAt: iso(2), removeAt: new Date(Date.now() + DAY).toISOString(), kept: false },
          { itemId: 'm6', title: 'Northbound', kind: 'movie', watchedAt: iso(3), removeAt: new Date(Date.now() + 2 * DAY).toISOString(), kept: false },
        ],
      },
    }
  }
  async letterboxdStatus(): Promise<LetterboxdStatus> {
    return delay(this.lbView(), 150)
  }
  async letterboxdSettings(partial: Partial<LetterboxdSettings>): Promise<LetterboxdSettings> {
    if (partial.letterboxdUser !== undefined && !/^[A-Za-z0-9_]{0,40}$/.test(partial.letterboxdUser)) {
      throw new CompanionError(400, 'letterboxdUser must be a Letterboxd username')
    }
    this.lb.settings = Object.assign({}, this.lb.settings, partial)
    return delay(Object.assign({}, this.lb.settings), 200)
  }
  async letterboxdSync(): Promise<SyncResult> {
    this.scrapeStart = Date.now()
    this.lb.lastSync = { at: new Date().toISOString(), source: 'rss', read: 50, added: 3, updated: 1, marked: 5, dismissed: 6, unmatched: 2, error: null }
    this.lb.lastResult = this.lbResult('rss')
    return delay(this.lb.lastResult, 700)
  }
  async letterboxdImport(): Promise<SyncResult> {
    this.lb.lastResult = this.lbResult('export')
    return delay(this.lb.lastResult, 2500)
  }
  async letterboxdClearUnmatched(): Promise<void> {
    this.lb.unmatched = []
    return delay(undefined, 150)
  }
  async letterboxdEntry(tmdbId: number): Promise<LetterboxdEntry | null> {
    const base = { watchedDate: null, review: null, rewatch: false, liked: false, letterboxdUri: 'https://boxd.it/mock' }
    const entries: { [id: number]: Partial<LetterboxdEntry> & { title: string; year: number } } = {
      1002: {
        title: 'Northbound', year: 2024, watchedDate: '2026-02-14', rating: 4.5, liked: true,
        review: 'A road movie that knows exactly how much to leave unsaid.\n\nThe second half is quieter than the first, and better for it. '
          + 'The last shot stays with you for days.\n\nWatched it twice in one week; the second time the ending hurts more.',
      },
      1001: { title: 'Glass Harbor', year: 2025, watchedDate: '2025-12-30', rating: 3, rewatch: true },
      1000: { title: 'Paper Satellites 2', year: 2026, watchedDate: '2026-03-01', rating: 0.5, review: 'Short and not sweet.' },
    }
    const e = entries[tmdbId]
    if (!e) return delay(null, 150)
    return delay(Object.assign({ tmdbId }, base, { rating: null }, e) as LetterboxdEntry, 150)
  }
  async letterboxdWatchlist(sort: WatchlistSort): Promise<WatchlistItem[]> {
    this.tick()
    const picks: [number, number | null, boolean][] = [
      [0, 3.9, true], [1, 3.4, false], [2, 4.2, false], [3, 3.1, true], [4, null, false], [5, 3.7, false],
      [7, 4.0, false], [8, 3.8, true], [9, 2.9, false], [12, 3.5, false], [16, 4.4, false], [17, 3.3, false],
    ]
    const items = picks.map((p, rank) => {
      const d = this.discover[p[0]]
      return Object.assign(this.view(d), {
        letterboxdRating: p[1], addedRank: rank + 1, onList: p[2], letterboxdUri: 'https://boxd.it/mock' + p[0],
        jellyfinId: d.state === 'available' ? (d.kind === 'movie' ? 'm6' : 's1') : null,
      }) as WatchlistItem
    })
    const rateOf = (i: WatchlistItem) => i.letterboxdRating != null ? i.letterboxdRating : i.tmdbRating != null ? i.tmdbRating / 2 : -1
    if (sort === 'rating') items.sort((a, b) => rateOf(b) - rateOf(a))
    else if (sort === 'name') items.sort((a, b) => a.title.localeCompare(b.title))
    else if (sort === 'released') items.sort((a, b) => (b.year || 0) - (a.year || 0))
    return delay(items, 350)
  }

  ytStreamUrl(youtubeId: string, quality: TrailerQuality): string {
    return this.video ? this.video + '#' + youtubeId + '-' + quality : 'mock://yt/' + youtubeId + '?q=' + quality
  }
}

