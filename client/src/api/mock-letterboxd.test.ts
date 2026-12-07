import { describe, expect, it } from 'vitest'
import { MockExtras } from './mock'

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
