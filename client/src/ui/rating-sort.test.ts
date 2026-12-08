import { describe, expect, it } from 'vitest'
import type { TitleLookup } from '../api/companion'
import type { MediaItem } from '../api/types'
import { lookupKey, ratingKey, sortByRating } from './rating-sort'

function item(id: string, kind: 'movie' | 'series', tmdb: string | null, rating?: number): MediaItem {
  return { id, kind, title: id, providerIds: tmdb ? { tmdb } : {}, rating } as unknown as MediaItem
}
function ans(kind: 'movie' | 'series', tmdbId: number, lb: number | null, tmdb: number | null): TitleLookup {
  return { kind, tmdbId, letterboxdRating: lb, tmdbRating: tmdb, streamingOn: [] }
}

describe('rating sort', () => {
  it('keys titles by kind and TMDB id', () => {
    expect(lookupKey(item('a', 'movie', '12'))).toEqual({ kind: 'movie', tmdbId: 12 })
    expect(lookupKey(item('b', 'series', null))).toBeNull()
  })

  it('uses Letterboxd, then TMDB halved, then the server rating halved', () => {
    expect(ratingKey(item('a', 'movie', '1', 9), ans('movie', 1, 3.8, 7))).toBe(3.8)
    expect(ratingKey(item('a', 'series', '1', 9), ans('series', 1, null, 8))).toBe(4)
    expect(ratingKey(item('a', 'movie', '1', 7), undefined)).toBe(3.5)
    expect(ratingKey(item('a', 'movie', null), undefined)).toBe(-1)
  })

  it('puts the best first and unrated last, keeping order on ties', () => {
    const list = [item('x', 'movie', null), item('a', 'movie', '1'), item('b', 'movie', '2'), item('c', 'series', '3'), item('d', 'movie', '4')]
    const out = sortByRating(list, [ans('movie', 1, 3.0, null), ans('movie', 2, 4.1, null), ans('series', 3, null, 7.0), ans('movie', 4, 3.0, null)])
    expect(out.map((i) => i.id)).toEqual(['b', 'c', 'a', 'd', 'x'])
  })
})
