import { describe, expect, it } from 'vitest'
import {
  autoRemoveWarning, averageText, dateText, entryFromWire, feedDisplayUrl, normalizeRating, ratingText, resultSummary,
  isLongReview, safeLink, scrapePercent, scrapeText, timeText, settingsFromWire, starString, statusFromWire, syncResultFromWire, tmdbIdOf,
} from './letterboxd'
import { watchlistFromWire } from './companion'

describe('stars and ratings', () => {
  it('draws half steps', () => {
    expect(starString(5)).toBe('★★★★★')
    expect(starString(3.5)).toBe('★★★½')
    expect(starString(0.5)).toBe('½')
    expect(starString(1)).toBe('★')
  })

  it('snaps and clamps, and treats 0 and junk as no rating', () => {
    expect(normalizeRating(3.7)).toBe(3.5)
    expect(normalizeRating(9)).toBe(5)
    expect(normalizeRating(0)).toBeNull()
    expect(normalizeRating(null)).toBeNull()
    expect(normalizeRating('4')).toBeNull()
    expect(starString(null)).toBe('')
    expect(ratingText(4)).toBe('4')
    expect(ratingText(2.5)).toBe('2.5')
    expect(ratingText(null)).toBe('')
  })

  it('formats the Letterboxd average', () => {
    expect(averageText(3.94)).toBe('★ 3.9')
    expect(averageText(4)).toBe('★ 4.0')
    expect(averageText(0)).toBe('')
    expect(averageText(null)).toBe('')
  })
})

describe('text helpers', () => {
  it('formats dates', () => {
    expect(dateText('2026-01-05')).toBe('Jan 5, 2026')
    expect(dateText('2025-12-31')).toBe('Dec 31, 2025')
    expect(dateText(null)).toBe('')
    expect(dateText('whenever')).toBe('whenever')
    expect(dateText('2026-13-01')).toBe('2026-13-01')
  })

  it('describes the scrape', () => {
    const base = { running: true, phase: 'films' as const, done: 12, total: 200, error: null, finishedAt: null }
    expect(scrapeText(base)).toBe('Reading films 12 / 200')
    expect(scrapePercent(base)).toBe(6)
    expect(scrapeText({ ...base, phase: 'lists' })).toBe('Reading your lists…')
    expect(scrapePercent({ ...base, phase: 'lists' })).toBeNull()
    expect(scrapeText({ ...base, running: false })).toBe('')
    expect(scrapePercent({ ...base, total: 0 })).toBeNull()
  })

  it('shows the Radarr feed address', () => {
    expect(feedDisplayUrl('/api/letterboxd/radarr-list?token=abc')).toBe('http://terminal:7335/api/letterboxd/radarr-list?token=abc')
    expect(feedDisplayUrl('')).toBe('')
  })

  it('reads the TMDB id of a library item', () => {
    expect(tmdbIdOf({ tmdb: '949', imdb: 'tt1' })).toBe(949)
    expect(tmdbIdOf({ tmdb: '' })).toBeNull()
    expect(tmdbIdOf({ imdb: 'tt1' })).toBeNull()
    expect(tmdbIdOf(undefined)).toBeNull()
  })
})

describe('sync result', () => {
  const wire = {
    source: 'export', read: 100, added: 5, updated: 2, matched: 90, unmatched: 3, marked: 7, alreadyPlayed: 1, notInLibrary: 80,
    skippedAddedLater: 2, dismissed: 4, errors: ['x', 5],
    autoRemoveWouldDelete: {
      enabled: true, days: 7, count: 2, fromLetterboxd: 1,
      items: [{ itemId: 'a', title: 'Heat', kind: 'movie', watchedAt: '2026-01-01T00:00:00Z', removeAt: '2026-01-08T00:00:00Z', kept: false }, { nope: 1 }],
    },
  }

  it('maps and summarises', () => {
    const r = syncResultFromWire(wire)!
    expect(r.source).toBe('export')
    expect(r.errors).toEqual(['x'])
    expect(r.autoRemoveWouldDelete!.items).toHaveLength(1)
    expect(resultSummary(r)).toBe('Read 100, 5 new, 2 updated, 7 marked played, 4 hidden from trending, 3 not matched')
  })

  it('warns only when something would be deleted', () => {
    expect(autoRemoveWarning(syncResultFromWire(wire)!.autoRemoveWouldDelete))
      .toBe('Auto-remove would delete 2 titles on its next run (7 days after watching), 1 of them because of this sync.')
    expect(autoRemoveWarning(null)).toBe('')
    expect(autoRemoveWarning({ enabled: true, days: 1, count: 0, fromLetterboxd: 0, items: [] })).toBe('')
    expect(autoRemoveWarning({ enabled: true, days: 1, count: 1, fromLetterboxd: 0, items: [] })).toBe('Auto-remove would delete 1 title on its next run (1 day after watching).')
  })

  it('returns null for no body', () => {
    expect(syncResultFromWire(null)).toBeNull()
    expect(syncResultFromWire({ source: 'rss' })!.autoRemoveWouldDelete).toBeNull()
  })
})

describe('status and settings', () => {
  it('fills defaults', () => {
    const s = statusFromWire({ available: true, settings: { letterboxdUser: ' example_user ', letterboxdEnabled: true, letterboxdList: '' }, lastSync: null })
    expect(s.settings).toEqual({ letterboxdUser: 'example_user', letterboxdEnabled: true, letterboxdList: 'to-download' })
    expect(s.unmatched).toEqual([])
    expect(s.scrape.phase).toBe('idle')
    expect(s.feedUrl).toBe('')
    expect(settingsFromWire(null).letterboxdUser).toBe('')
  })

  it('maps unmatched and the last sync', () => {
    const s = statusFromWire({
      lastSync: { at: '2026-01-01T00:00:00Z', source: 'rss', read: 3, error: 'boom' },
      unmatched: [{ name: 'Foo', year: 2020, reason: 'no TMDB match' }, { year: 1 }],
      scrape: { running: true, phase: 'lists', done: 1, total: 2 }, watchlist: 10, list: 4, feedUrl: '/api/x?token=t',
    })
    expect(s.lastSync!.error).toBe('boom')
    expect(s.unmatched).toEqual([{ name: 'Foo', year: 2020, letterboxdUri: null, watchedDate: null, rating: null, reason: 'no TMDB match' }])
    expect(s.scrape.running).toBe(true)
    expect(s.watchlist).toBe(10)
  })
})

describe('entry', () => {
  it('maps a logged film', () => {
    const e = entryFromWire({ tmdbId: 949, title: 'Heat', year: 1995, watchedDate: '2026-01-05', rating: 4.5, review: 'Great.\r\nSecond line\n', rewatch: true, liked: false, letterboxdUri: 'https://boxd.it/x' })!
    expect(e.review).toBe('Great.\nSecond line')
    expect(e.rating).toBe(4.5)
    expect(e.rewatch).toBe(true)
  })

  it('drops empty reviews and zero ratings, and rejects junk', () => {
    const e = entryFromWire({ tmdbId: 1, title: 'X', review: '   ', rating: 0 })!
    expect(e.review).toBeNull()
    expect(e.rating).toBeNull()
    expect(entryFromWire({ title: 'X' })).toBeNull()
    expect(entryFromWire(null)).toBeNull()
  })
})

describe('watchlist wire', () => {
  it('maps items on top of the discover mapping', () => {
    const [a, b] = watchlistFromWire({
      items: [
        { kind: 'movie', title: 'Heat', year: 1995, tmdbId: 949, tvdbId: null, state: 'available', progress: null, anime: false, slug: 'heat', letterboxdRating: 4.2, addedRank: 1, onList: true, letterboxdUri: 'https://boxd.it/h', jellyfinId: 'jf1' },
        { kind: 'series', title: 'Show', tmdbId: 2, state: 'downloading', progress: { status: 'downloading', percent: 40 }, letterboxdRating: 0 },
        { nope: true },
      ],
    })
    expect(a.letterboxdRating).toBe(4.2)
    expect(a.onList).toBe(true)
    expect(a.jellyfinId).toBe('jf1')
    expect(b.letterboxdRating).toBeNull()
    expect(b.jellyfinId).toBeNull()
    expect(b.progress!.percent).toBe(40)
    expect(b.letterboxdUri).toBe('')
    expect(watchlistFromWire(null)).toEqual([])
  })
})

describe('review and link helpers', () => {
  it('clamps only long reviews', () => {
    expect(isLongReview(null)).toBe(false)
    expect(isLongReview('Short.')).toBe(false)
    expect(isLongReview('a\nb\nc')).toBe(false)
    expect(isLongReview('a\nb\nc\nd')).toBe(true)
    expect(isLongReview('x'.repeat(221))).toBe(true)
  })

  it('allows https links only', () => {
    expect(safeLink('https://boxd.it/abc')).toBe('https://boxd.it/abc')
    expect(safeLink('javascript:alert(1)')).toBeNull()
    expect(safeLink('http://boxd.it/abc')).toBeNull()
    expect(safeLink(null)).toBeNull()
  })

  it('formats a time, or nothing for junk', () => {
    expect(timeText('nope')).toBe('')
    expect(timeText(null)).toBe('')
    expect(timeText('2026-01-05T12:00:00Z')).toMatch(/^Jan \d{1,2}, \d{2}:\d{2}$/)
  })
})
