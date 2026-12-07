import { describe, expect, it } from 'vitest'
import type { DiscoverItem, DismissedEntry } from '../api/companion'
import {
  dismissKey, dismissedKeys, entryOf, itemDismissKey, mergeLoaded, withEntry, withoutDismissed, withoutKey,
} from './dismissed-state'

const item = (o: Partial<DiscoverItem>): DiscoverItem => Object.assign(
  { kind: 'movie', title: 'T', year: null, overview: null, posterUrl: null, tmdbId: null, tvdbId: null, state: 'none', progress: null, anime: false }, o) as DiscoverItem
const entry = (o: Partial<DismissedEntry>): DismissedEntry => Object.assign(
  { kind: 'movie', tmdbId: 1, reason: 'watched', title: 'T', year: null, posterUrl: null, anime: false, at: '' }, o) as DismissedEntry

describe('dismissed keys', () => {
  it('keys a title by kind and TMDB id', () => {
    expect(dismissKey('movie', 12)).toBe('movie:12')
    expect(dismissKey('series', 12)).not.toBe(dismissKey('movie', 12))
    expect(itemDismissKey(item({ kind: 'series', tmdbId: 4 }))).toBe('series:4')
    expect(itemDismissKey(item({ tmdbId: null }))).toBe(null)
  })

  it('filters dismissed items out and keeps the order', () => {
    const keys = dismissedKeys([entry({ tmdbId: 2 }), entry({ kind: 'series', tmdbId: 3 })])
    const list = [item({ tmdbId: 1 }), item({ tmdbId: 2 }), item({ tmdbId: 3 }), item({ kind: 'series', tmdbId: 3 }), item({ tmdbId: null })]
    expect(withoutDismissed(list, keys).map((i) => i.kind + i.tmdbId)).toEqual(['movie1', 'movie3', 'movienull'])
    expect(withoutDismissed(list, {}).length).toBe(5)
  })
})

describe('dismissed list changes', () => {
  it('builds an entry from a card, only with a TMDB id', () => {
    const e = entryOf(item({ kind: 'series', tmdbId: 9, title: 'Show', year: 2024, anime: true }), 'not_interested', 'now')
    expect(e).toEqual({ kind: 'series', tmdbId: 9, reason: 'not_interested', title: 'Show', year: 2024, posterUrl: null, anime: true, at: 'now' })
    expect(entryOf(item({ tmdbId: null }), 'watched', 'now')).toBe(null)
  })

  it('puts a new entry first and replaces an older one for the same title', () => {
    const list = [entry({ tmdbId: 1 }), entry({ tmdbId: 2 })]
    const next = withEntry(list, entry({ tmdbId: 2, reason: 'not_interested' }))
    expect(next.map((e) => e.tmdbId + e.reason)).toEqual(['2not_interested', '1watched'])
    expect(withoutKey(next, 'movie:2').map((e) => e.tmdbId)).toEqual([1])
  })

  it('merges a late load with changes made meanwhile', () => {
    const server = [entry({ tmdbId: 1 }), entry({ tmdbId: 2 })]
    const local = [entry({ tmdbId: 3 }), entry({ tmdbId: 1 })]
    expect(mergeLoaded(server, local, { 'movie:2': true }).map((e) => e.tmdbId)).toEqual([3, 1])
  })
})
