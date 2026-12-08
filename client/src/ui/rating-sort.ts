// The "Rating" order of a library page: Letterboxd for films, TMDB for shows (halved onto the same
// 0-5 scale), else the media server's own rating (also 0-10). Unrated titles go last; ties keep
// the server's order. Pure, so it is unit-tested (rating-sort.test.ts).

import type { TitleLookup } from '../api/companion'
import { tmdbIdOf } from '../api/letterboxd'
import type { MediaItem } from '../api/types'

/** The kind and TMDB id the companion knows a library title by, or null. */
export function lookupKey(it: MediaItem): { kind: 'movie' | 'series'; tmdbId: number } | null {
  if (it.kind !== 'movie' && it.kind !== 'series') return null
  const id = tmdbIdOf(it.providerIds)
  return id ? { kind: it.kind, tmdbId: id } : null
}

/** 0-5, or -1 for unrated. */
export function ratingKey(it: MediaItem, found: TitleLookup | undefined): number {
  if (found && found.letterboxdRating != null) return found.letterboxdRating
  if (found && found.tmdbRating != null) return found.tmdbRating / 2
  return it.rating != null && it.rating > 0 ? it.rating / 2 : -1
}

/** Sorts `items` by rating, best first, given the companion's answers. */
export function sortByRating(items: MediaItem[], answers: TitleLookup[]): MediaItem[] {
  const by: { [key: string]: TitleLookup } = {}
  for (const a of answers) by[a.kind + ':' + a.tmdbId] = a
  return items
    .map((it, i) => {
      const k = lookupKey(it)
      return { it, i, r: ratingKey(it, k ? by[k.kind + ':' + k.tmdbId] : undefined) }
    })
    .sort((a, b) => (b.r - a.r) || (a.i - b.i))
    .map((x) => x.it)
}
