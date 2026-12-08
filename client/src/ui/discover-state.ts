// Pure rules for the "Add to library" cards and the discover detail page: badge text, progress
// wording, sizes, and matching a TMDB/TVDB title against library items by their provider ids.

import type { DiscoverItem, DiscoverState, ExtrasSettings, Progress, ProgressStatus, SeasonChoice, SeriesMonitor } from '../api/companion'
import { matchesIds, pickByIds } from '../api/provider-match'
import type { MediaItem } from '../api/types'
import { filterLibrary, passesFilter } from '../api/anime'
import type { KindFilter } from '../api/anime'

export { matchesIds, pickByIds }

/** Badge text. `progress` shortens "Downloading" to "42%", "Queued" and so on. */
export function badgeLabel(state: DiscoverState, progress?: Progress | null): string {
  if (state === 'available') return 'In library'
  if (state === 'downloading') return progress ? progressShort(progress) : 'Downloading'
  return 'Add'
}

/** Short badge form of a download's progress. */
export function progressShort(p: Progress): string {
  switch (p.status) {
    case 'searching': return 'Searching'
    case 'waiting': return 'Waiting'
    case 'queued': return 'Queued'
    case 'importing': return 'Importing'
    case 'stalled': return 'Stalled'
    case 'failed': return 'Failed'
    default: return p.percent != null ? Math.round(p.percent) + '%' : 'Downloading'
  }
}

/** One sentence for the progress panel; the server's own message wins. */
export function progressMessage(p: Progress): string {
  if (p.message) return p.message
  switch (p.status) {
    case 'searching': return 'Searching for a release'
    case 'waiting': return 'Waiting for a release to appear'
    case 'queued': return 'In the download queue'
    case 'importing': return 'Download finished, importing'
    case 'stalled': return 'Download stalled'
    case 'failed': return 'Download failed'
    default: return p.percent != null ? 'Downloading, ' + Math.round(p.percent) + '%' : 'Downloading'
  }
}

/** "45 s left", "12 min left", "2 h 5 min left"; '' when unknown. */
export function etaText(seconds: number | null | undefined): string {
  if (seconds == null || !isFinite(seconds) || seconds < 0) return ''
  if (seconds < 60) return Math.max(1, Math.round(seconds)) + ' s left'
  const mins = Math.round(seconds / 60)
  if (mins < 60) return mins + ' min left'
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return h + ' h' + (m ? ' ' + m + ' min' : '') + ' left'
}

/** The status line under a Queue card: "42% · 12 min left", or what the download is waiting for. */
export function queueLine(p: Progress | null | undefined): string {
  if (!p) return 'Downloading'
  if (p.status !== 'downloading') return progressMessage(p)
  const bits: string[] = []
  if (p.percent != null) bits.push(Math.round(p.percent) + '%')
  const eta = etaText(p.etaSeconds)
  if (eta) bits.push(eta)
  else {
    const left = bytesText(p.leftBytes)
    if (left) bits.push(left + ' left')
  }
  return bits.length ? bits.join(' · ') : 'Downloading'
}

/** "850 MB", "1.4 GB"; '' when unknown. */
export function bytesText(n: number | null | undefined): string {
  if (n == null || !isFinite(n) || n < 0) return ''
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let v = n
  let i = 0
  while (v >= 1000 && i < units.length - 1) { v /= 1000; i++ }
  return (i >= 3 || (i > 0 && v < 10) ? v.toFixed(1) : String(Math.round(v))) + ' ' + units[i]
}

/** Stable key for a card (the same title can exist as a movie and a show). */
export function discoverKey(item: DiscoverItem): string {
  return item.kind + ':' + (item.tmdbId != null ? 't' + item.tmdbId : item.tvdbId != null ? 'v' + item.tvdbId : item.title)
}

export function matchesDiscover(item: MediaItem, d: DiscoverItem): boolean {
  return matchesIds(item, d.kind, { tmdb: d.tmdbId, tvdb: d.tvdbId })
}

/** What pressing a card does: open the library page, or the discover detail page. */
export function openTarget(state: DiscoverState): 'library' | 'discover' {
  return state === 'available' ? 'library' : 'discover'
}

/** The state shown while a request is out: optimistic downloading, reverted on failure. */
export function shownState(base: DiscoverState, override: DiscoverState | undefined): DiscoverState {
  return override !== undefined ? override : base
}

/** The one-press choice the server applies: the saved default. */
export function defaultChoice(settings: Pick<ExtrasSettings, 'seriesMonitor'>): SeasonChoice {
  return { monitor: settings.seriesMonitor }
}

const MONITOR_LABEL: { [k in SeriesMonitor]: string } = { all: 'All seasons', first: 'First season', latest: 'Latest season' }

/** "All seasons", "First season", "Latest season", "Seasons 1, 3". */
export function choiceLabel(choice: SeasonChoice): string {
  if (choice.monitor !== 'pick') return MONITOR_LABEL[choice.monitor]
  const list = choice.seasons.slice().sort((a, b) => a - b)
  return (list.length === 1 ? 'Season ' : 'Seasons ') + list.join(', ')
}

/** Adds or removes season `n`; the result is sorted and without duplicates. */
export function togglePicked(list: number[], n: number): number[] {
  const has = list.indexOf(n) >= 0
  const next = has ? list.filter((x) => x !== n) : list.concat([n])
  return next.filter((x, i) => next.indexOf(x) === i).sort((a, b) => a - b)
}

export type QueueFilter = 'all' | ProgressStatus

/** Chip order and labels of the Queue filter (statuses it has no items for are left out). */
export const QUEUE_STATUSES: { id: ProgressStatus; label: string }[] = [
  { id: 'downloading', label: 'Downloading' },
  { id: 'waiting', label: 'Waiting for release' },
  { id: 'searching', label: 'Searching' },
  { id: 'queued', label: 'Queued' },
  { id: 'importing', label: 'Importing' },
  { id: 'stalled', label: 'Stalled' },
  { id: 'failed', label: 'Failed' },
]

/** The status of a Queue item (an item without progress counts as downloading). */
export function queueStatus(it: { progress: Progress | null }): ProgressStatus {
  return it.progress ? it.progress.status : 'downloading'
}

/** The Queue chips: All, then one per status present, with counts. */
export function queueFilters(items: { progress: Progress | null }[]): { id: QueueFilter; label: string; count: number }[] {
  const counts: { [s: string]: number } = {}
  for (const it of items) counts[queueStatus(it)] = (counts[queueStatus(it)] || 0) + 1
  const out: { id: QueueFilter; label: string; count: number }[] = [{ id: 'all', label: 'All', count: items.length }]
  for (const s of QUEUE_STATUSES) if (counts[s.id]) out.push({ id: s.id, label: s.label, count: counts[s.id] })
  return out
}

/** The chosen filter, or All when it is unknown or has no items now. */
export function effectiveQueueFilter(chosen: string | null | undefined, items: { progress: Progress | null }[]): QueueFilter {
  for (const f of queueFilters(items)) if (f.id === chosen) return f.id
  return 'all'
}

export function filterQueue<T extends { progress: Progress | null }>(items: T[], filter: QueueFilter): T[] {
  return filter === 'all' ? items : items.filter((it) => queueStatus(it) === filter)
}

/** One cell of the Search grid: a library match, or a title to add. */
export type SearchCell = { t: 'lib'; item: MediaItem } | { t: 'add'; item: DiscoverItem }

/**
 * The Search grid of one tab. With a query: library matches, then (when `canAdd`) the titles to add
 * that are not already among them. Without one: the tab's trending list (minus dismissed titles).
 */
export function searchCells(
  tab: KindFilter, query: string, library: MediaItem[], found: DiscoverItem[],
  trending: { movies: DiscoverItem[]; shows: DiscoverItem[]; anime: DiscoverItem[] },
  canAdd: boolean, canTrend: boolean, hidden: (d: DiscoverItem) => boolean,
): SearchCell[] {
  const wanted = (l: DiscoverItem[]) => l.filter((d) => passesFilter(tab, d.kind, d.anime))
  if (query) {
    const lib = filterLibrary(library, tab)
    const out: SearchCell[] = lib.map((item) => ({ t: 'lib', item }))
    if (canAdd) for (const d of wanted(found)) if (!lib.some((m) => matchesDiscover(m, d))) out.push({ t: 'add', item: d })
    return out
  }
  if (!canTrend) return []
  const list = tab === 'anime' ? trending.anime : tab === 'shows' ? trending.shows : trending.movies
  return wanted(list).filter((d) => !hidden(d)).map((item) => ({ t: 'add', item }))
}
