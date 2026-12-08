import { describe, expect, it } from 'vitest'
import { MockExtras } from './mock'

describe('mock streaming and ratings', () => {
  it('flags some discover titles on Netflix and rates most', async () => {
    const m = new MockExtras()
    const list = await m.trending('movie')
    expect(list.some((d) => d.streamingOn.length > 0 && d.streamingOn[0] === 'Netflix')).toBe(true)
    expect(list.some((d) => d.letterboxdRating != null)).toBe(true)
    const detail = await m.discoverDetail(list[0])
    expect(detail.tmdbRating).toBe(7.4)
  })

  it('has queue items, the services catalogue and a picked service', async () => {
    const m = new MockExtras()
    const q = await m.downloads()
    expect(q.length).toBeGreaterThanOrEqual(3)
    expect(q.every((d) => d.state === 'downloading')).toBe(true)
    const services = await m.streamingServices()
    expect(services.map((s) => s.name)).toContain('Netflix')
    expect((await m.settings()).streamingServices).toEqual([8])
    await m.saveSettings({ streamingServices: [8, 337] })
    expect((await m.settings()).streamingServices).toEqual([8, 337])
  })

  it('looks up library titles, leaving every fifth unrated on the first ask', async () => {
    const m = new MockExtras()
    const ask = [{ kind: 'movie' as const, tmdbId: 5000 }, { kind: 'movie' as const, tmdbId: 5001 }]
    const first = await m.titleLookup(ask)
    expect(first[0].letterboxdRating).toBeNull()
    expect(first[0].streamingOn).toEqual(['Netflix'])
    expect(first[1].letterboxdRating).not.toBeNull()
    expect((await m.titleLookup([ask[0]]))[0].letterboxdRating).not.toBeNull()
    const info = await m.titleInfo('movie', 5000)
    expect(info.tmdbRating).toBe(7.4)
    expect(info.streamingOn).toEqual(['Netflix'])
    expect(info.providers.map((p) => p.name)).toContain('Netflix')
  })
})

describe('mock Letterboxd fixtures', () => {
  it('serves a watchlist of mixed states, sortable by rating', async () => {
    const m = new MockExtras()
    const added = await m.letterboxdWatchlist('added')
    expect(added).toHaveLength(12)
    expect(added.some((i) => i.kind === 'series')).toBe(true)
    expect(new Set(added.map((i) => i.state)).size).toBeGreaterThan(1)
    expect(added.some((i) => i.jellyfinId)).toBe(true)
    const byRating = await m.letterboxdWatchlist('rating')
    expect(byRating[0].letterboxdRating).toBe(4.4)
  })

  it('has an entry with a multi-line review, and 404 as null', async () => {
    const m = new MockExtras()
    const e = await m.letterboxdEntry(1002)
    expect(e!.review!.split('\n').length).toBeGreaterThan(3)
    expect(await m.letterboxdEntry(424242)).toBeNull()
  })

  it('syncs with a scrape that finishes', async () => {
    const m = new MockExtras()
    expect((await m.letterboxdStatus()).scrape.running).toBe(false)
    const r = await m.letterboxdSync()
    expect(r.autoRemoveWouldDelete!.count).toBe(2)
    expect((await m.letterboxdStatus()).scrape.running).toBe(true)
  })
})
