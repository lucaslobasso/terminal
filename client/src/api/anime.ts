// Telling anime from other titles by metadata (the media server has only Movies and Shows
// libraries), and the Search filter built on it.

import type { MediaItem } from './types'

export type KindFilter = 'all' | 'movies' | 'shows' | 'anime'

export const KIND_FILTERS: { id: KindFilter; label: string }[] = [
  { id: 'all', label: 'All' }, { id: 'movies', label: 'Movies' }, { id: 'shows', label: 'Shows' }, { id: 'anime', label: 'Anime' },
]

function has(list: string[] | undefined, pred: (s: string) => boolean): boolean {
  if (!list) return false
  for (const v of list) if (pred(v.trim().toLowerCase())) return true
  return false
}

/** Genre "Anime", or "Animation" made in Japan. */
export function isAnime(item: { genres?: string[]; countries?: string[] }): boolean {
  if (has(item.genres, (g) => g === 'anime')) return true
  return has(item.genres, (g) => g === 'animation') && has(item.countries, (c) => c === 'japan' || c === 'jp')
}

/** Whether a movie/show of this kind belongs under the chosen filter. */
export function passesFilter(filter: KindFilter, kind: 'movie' | 'series', anime: boolean): boolean {
  if (filter === 'all') return true
  if (filter === 'anime') return anime
  return !anime && kind === (filter === 'movies' ? 'movie' : 'series')
}

export function filterLibrary(items: MediaItem[], filter: KindFilter): MediaItem[] {
  if (filter === 'all') return items
  return items.filter((it) => (it.kind === 'movie' || it.kind === 'series') && passesFilter(filter, it.kind, isAnime(it)))
}

export function isKindFilter(v: unknown): v is KindFilter {
  return v === 'all' || v === 'movies' || v === 'shows' || v === 'anime'
}

/** The chips on a series library (Shows): everything, series that are not anime, anime. */
export const SERIES_FILTERS: { id: KindFilter; label: string }[] = [
  { id: 'all', label: 'All' }, { id: 'shows', label: 'Shows' }, { id: 'anime', label: 'Anime' },
]

export function isSeriesFilter(v: unknown): v is KindFilter {
  return v === 'all' || v === 'shows' || v === 'anime'
}

/** One page of an in-memory list, in the shape the grid asks for. */
export function pageOf(items: MediaItem[], start: number, limit: number): { items: MediaItem[]; total: number } {
  return { items: items.slice(start, start + limit), total: items.length }
}

/** The Search tabs (no All): a stored "all" from the old chips opens Movies. */
export const SEARCH_TABS: { id: KindFilter; label: string }[] = [
  { id: 'movies', label: 'Movies' }, { id: 'shows', label: 'Shows' }, { id: 'anime', label: 'Anime' },
]

export function searchTabOf(v: unknown): KindFilter {
  return v === 'shows' || v === 'anime' ? v : 'movies'
}
