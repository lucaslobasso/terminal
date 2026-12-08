import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TitleLookup } from './companion'
import { DEBOUNCE_MS, LookupStore, MAX_BATCH, RETRY_MS, tmdbRefOf } from './title-lookup'
import type { MediaItem } from './types'

const item = (o: Partial<MediaItem>): MediaItem => Object.assign({ id: 'x', kind: 'movie', title: 'T' }, o) as MediaItem
const answer = (id: number, rating: number | null, on: string[] = []): TitleLookup => ({ kind: 'movie', tmdbId: id, letterboxdRating: rating, tmdbRating: null, streamingOn: on })

describe('tmdbRefOf', () => {
  it('needs a movie or show with a TMDB id', () => {
    expect(tmdbRefOf(item({ providerIds: { tmdb: '949' } }))).toEqual({ kind: 'movie', tmdbId: 949 })
    expect(tmdbRefOf(item({ kind: 'series', providerIds: { tmdb: '12' } }))).toEqual({ kind: 'series', tmdbId: 12 })
    expect(tmdbRefOf(item({ kind: 'episode', providerIds: { tmdb: '12' } }))).toBeNull()
    expect(tmdbRefOf(item({}))).toBeNull()
    expect(tmdbRefOf(item({ providerIds: { imdb: 'tt1' } }))).toBeNull()
    expect(tmdbRefOf(item({ providerIds: { tmdb: 'abc' } }))).toBeNull()
  })
})

describe('LookupStore', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  const make = (reply: (items: { kind: 'movie' | 'series'; tmdbId: number }[]) => TitleLookup[]) => {
    const calls: number[][] = []
    const store = new LookupStore()
    store.setAsk(async (items) => { calls.push(items.map((i) => i.tmdbId)); return reply(items) })
    return { store, calls }
  }

  it('batches asks inside the debounce window into one call and caches the answers', async () => {
    const { store, calls } = make((items) => items.map((i) => answer(i.tmdbId, 3.5, i.tmdbId === 2 ? ['Netflix'] : [])))
    store.want('movie', 1)
    store.want('movie', 2)
    store.want('movie', 1)
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS + 1)
    expect(calls).toEqual([[1, 2]])
    expect(store.get('movie', 2)).toMatchObject({ rating: 3.5, streamingOn: ['Netflix'] })
    store.want('movie', 1)
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS + 1)
    expect(calls).toHaveLength(1)
  })

  it('tells subscribers which title arrived', async () => {
    const { store } = make((items) => items.map((i) => answer(i.tmdbId, 4)))
    const seen: string[] = []
    const off = store.subscribe((k) => seen.push(k))
    store.want('movie', 7)
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS + 1)
    expect(seen).toEqual(['movie:7'])
    off()
  })

  it('asks a title without a rating once more after the retry delay, and then stops', async () => {
    let n = 0
    const { store, calls } = make((items) => items.map((i) => answer(i.tmdbId, ++n === 1 ? null : 3.1)))
    store.want('movie', 5)
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS + 1)
    expect(store.get('movie', 5)!.rating).toBeNull()
    await vi.advanceTimersByTimeAsync(RETRY_MS + 1)
    expect(calls).toEqual([[5], [5]])
    expect(store.get('movie', 5)!.rating).toBe(3.1)
    await vi.advanceTimersByTimeAsync(RETRY_MS * 3)
    expect(calls).toHaveLength(2)
  })

  it('does not retry a title that stays unknown more than once', async () => {
    const { store, calls } = make((items) => items.map((i) => answer(i.tmdbId, null)))
    store.want('movie', 5)
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS + RETRY_MS * 4)
    expect(calls).toEqual([[5], [5]])
  })

  it('counts a failed ask as an answer instead of hammering the server', async () => {
    const calls: number[] = []
    const store = new LookupStore()
    store.setAsk(async (items) => { calls.push(items.length); throw new Error('404') })
    store.want('movie', 1)
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS + 1)
    expect(store.get('movie', 1)).toMatchObject({ rating: null, streamingOn: [] })
    store.want('movie', 1)
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS + 1)
    expect(calls.length).toBe(1)
  })

  it('sends at most 200 titles per call', async () => {
    const { store, calls } = make((items) => items.map((i) => answer(i.tmdbId, 3)))
    for (let i = 1; i <= MAX_BATCH + 50; i++) store.want('movie', i)
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS + 1)
    await vi.advanceTimersByTimeAsync(1)
    expect(calls.map((c) => c.length)).toEqual([MAX_BATCH, 50])
  })
})
