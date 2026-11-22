import { describe, expect, it } from 'vitest'
import { filterLibrary, isAnime, isKindFilter, passesFilter } from './anime'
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
