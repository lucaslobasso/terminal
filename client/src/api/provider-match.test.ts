import { describe, expect, it } from 'vitest'
import { matchesIds, pickByIds } from './provider-match'
import type { MediaItem } from './types'

const media = (o: Partial<MediaItem>): MediaItem => Object.assign({ id: 'x', kind: 'movie', title: 'T' }, o) as MediaItem

describe('provider id matching', () => {
  it('matches ids with case-insensitive keys', () => {
    expect(matchesIds(media({ providerIds: { Tmdb: '5' } }), 'movie', { tmdb: 5 })).toBe(true)
    expect(matchesIds(media({ providerIds: { TVDB: '9' } }), 'movie', { tvdb: 9 })).toBe(true)
  })
  it('needs the same kind and a shared id', () => {
    expect(matchesIds(media({ providerIds: { tmdb: '5' } }), 'series', { tmdb: 5 })).toBe(false)
    expect(matchesIds(media({ providerIds: { tmdb: '5' } }), 'movie', { tmdb: 6 })).toBe(false)
    expect(matchesIds(media({ providerIds: { tmdb: '5' } }), 'movie', { tmdb: null })).toBe(false)
    expect(matchesIds(media({}), 'movie', { tmdb: 5 })).toBe(false)
  })
  it('picks the first match or null', () => {
    const list = [media({ id: 'a' }), media({ id: 'b', providerIds: { tmdb: '5' } }), media({ id: 'c', providerIds: { tmdb: '5' } })]
    expect(pickByIds(list, 'movie', { tmdb: 5 })!.id).toBe('b')
    expect(pickByIds(list, 'movie', { tmdb: 7 })).toBeNull()
  })
})
