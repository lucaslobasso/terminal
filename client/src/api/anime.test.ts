import { describe, expect, it } from 'vitest'
import { filterLibrary, isAnime, isKindFilter, isSeriesFilter, pageOf, passesFilter } from './anime'
import type { MediaItem } from './types'

const m = (o: Partial<MediaItem>): MediaItem => Object.assign({ id: 'x', kind: 'movie', title: 'T' }, o) as MediaItem

describe('isAnime', () => {
  it('knows the Anime genre', () => {
    expect(isAnime({ genres: ['Drama', 'anime'] })).toBe(true)
  })
  it('needs Japan for plain animation', () => {
    expect(isAnime({ genres: ['Animation'], countries: ['Japan'] })).toBe(true)
    expect(isAnime({ genres: ['Animation'], countries: ['United States of America'] })).toBe(false)
    expect(isAnime({ genres: ['Animation'] })).toBe(false)
    expect(isAnime({ genres: ['Drama'], countries: ['Japan'] })).toBe(false)
    expect(isAnime({})).toBe(false)
  })
})

describe('filters', () => {
  it('applies the chip rules', () => {
    expect(passesFilter('all', 'movie', true)).toBe(true)
    expect(passesFilter('movies', 'movie', false)).toBe(true)
    expect(passesFilter('movies', 'movie', true)).toBe(false)
    expect(passesFilter('movies', 'series', false)).toBe(false)
    expect(passesFilter('shows', 'series', false)).toBe(true)
    expect(passesFilter('shows', 'series', true)).toBe(false)
    expect(passesFilter('anime', 'movie', true)).toBe(true)
    expect(passesFilter('anime', 'series', false)).toBe(false)
  })
  it('filters library items', () => {
    const list = [m({ id: 'a' }), m({ id: 'b', kind: 'series' }), m({ id: 'c', kind: 'series', genres: ['Anime'] }), m({ id: 'd', kind: 'episode' })]
    expect(filterLibrary(list, 'all').length).toBe(4)
    expect(filterLibrary(list, 'movies').map((i) => i.id)).toEqual(['a'])
    expect(filterLibrary(list, 'shows').map((i) => i.id)).toEqual(['b'])
    expect(filterLibrary(list, 'anime').map((i) => i.id)).toEqual(['c'])
  })
  it('validates stored values', () => {
    expect(isKindFilter('anime')).toBe(true)
    expect(isKindFilter('x')).toBe(false)
  })
})

describe('series library filter', () => {
  const show = (id: string, genres: string[]) => m({ id, kind: 'series', genres })
  const items = [show('a', ['Drama']), show('b', ['Animation', 'Anime']), show('c', ['Comedy']), show('d', ['Anime'])]
  it('splits Shows from Anime', () => {
    expect(filterLibrary(items, 'shows').map((i) => i.id)).toEqual(['a', 'c'])
    expect(filterLibrary(items, 'anime').map((i) => i.id)).toEqual(['b', 'd'])
    expect(filterLibrary(items, 'all')).toHaveLength(4)
    expect(filterLibrary([items[0], items[2]], 'anime')).toEqual([])
  })
  it('accepts only series chips', () => {
    expect(isSeriesFilter('anime')).toBe(true)
    expect(isSeriesFilter('movies')).toBe(false)
    expect(isSeriesFilter(null)).toBe(false)
  })
  it('pages the filtered list with the right total', () => {
    const a = filterLibrary(items, 'anime')
    expect(pageOf(a, 0, 1)).toEqual({ items: [items[1]], total: 2 })
    expect(pageOf(a, 1, 5).items).toEqual([items[3]])
    expect(pageOf(a, 5, 5)).toEqual({ items: [], total: 2 })
  })
})
