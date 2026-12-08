import { describe, expect, it } from 'vitest'
import {
  queueFilters, effectiveQueueFilter, filterQueue, searchCells,
  badgeLabel, bytesText, choiceLabel, defaultChoice, togglePicked, discoverKey, etaText, matchesDiscover, openTarget, pickByIds, progressMessage, queueLine, progressShort, shownState,
} from './discover-state'
import type { DiscoverItem, Progress } from '../api/companion'
import type { MediaItem } from '../api/types'

const item = (o: Partial<DiscoverItem>): DiscoverItem => Object.assign(
  { kind: 'movie', title: 'T', year: null, overview: null, posterUrl: null, tmdbId: null, tvdbId: null, state: 'none', progress: null }, o) as DiscoverItem
const prog = (o: Partial<Progress>): Progress => Object.assign(
  { status: 'downloading', percent: null, etaSeconds: null, sizeBytes: null, leftBytes: null, message: null, episodes: null }, o) as Progress
const media = (o: Partial<MediaItem>): MediaItem => Object.assign({ id: 'x', kind: 'movie', title: 'T' }, o) as MediaItem

describe('discover state', () => {
  it('labels each state', () => {
    expect(badgeLabel('none')).toBe('Add')
    expect(badgeLabel('downloading')).toBe('Downloading')
    expect(badgeLabel('available')).toBe('In library')
    expect(badgeLabel('downloading', prog({ percent: 41.6 }))).toBe('42%')
  })

  it('shortens each status', () => {
    expect(progressShort(prog({ status: 'queued' }))).toBe('Queued')
    expect(progressShort(prog({ status: 'searching' }))).toBe('Searching')
    expect(progressShort(prog({ status: 'importing' }))).toBe('Importing')
    expect(progressShort(prog({ status: 'stalled' }))).toBe('Stalled')
    expect(progressShort(prog({ status: 'waiting' }))).toBe('Waiting')
    expect(progressShort(prog({ status: 'downloading' }))).toBe('Downloading')
  })

  it('prefers the server message, else words its own', () => {
    expect(progressMessage(prog({ message: 'No release yet' }))).toBe('No release yet')
    expect(progressMessage(prog({ status: 'searching' }))).toBe('Searching for a release')
    expect(progressMessage(prog({ percent: 12 }))).toBe('Downloading, 12%')
  })

  it('formats the time left', () => {
    expect(etaText(null)).toBe('')
    expect(etaText(30)).toBe('30 s left')
    expect(etaText(12 * 60)).toBe('12 min left')
    expect(etaText(2 * 3600 + 5 * 60)).toBe('2 h 5 min left')
    expect(etaText(3600)).toBe('1 h left')
  })

  it('formats sizes', () => {
    expect(bytesText(null)).toBe('')
    expect(bytesText(850e6)).toBe('850 MB')
    expect(bytesText(1.4e9)).toBe('1.4 GB')
    expect(bytesText(5.5e6)).toBe('5.5 MB')
  })

  it('opens the library only for available titles', () => {
    expect(openTarget('available')).toBe('library')
    expect(openTarget('none')).toBe('discover')
    expect(openTarget('downloading')).toBe('discover')
  })

  it('matches library items by provider ids', () => {
    const m = media({ providerIds: { Tmdb: '5', tvdb: '9' } })
    expect(matchesDiscover(m, item({ tmdbId: 5 }))).toBe(true)
    expect(matchesDiscover(m, item({ tmdbId: 6, tvdbId: 9 }))).toBe(true)
    expect(matchesDiscover(m, item({ tmdbId: 6 }))).toBe(false)
    expect(matchesDiscover(m, item({ kind: 'series', tmdbId: 5 }))).toBe(false)
    expect(matchesDiscover(media({}), item({ tmdbId: 5 }))).toBe(false)
    const hit = pickByIds([media({ id: 'a' }), media({ id: 'b', providerIds: { tmdb: '5' } })], 'movie', { tmdb: 5 })
    expect(hit && hit.id).toBe('b')
    expect(pickByIds([], 'movie', { tmdb: 5 })).toBeNull()
  })

  it('prefers the local override', () => {
    expect(shownState('none', undefined)).toBe('none')
    expect(shownState('none', 'downloading')).toBe('downloading')
  })

  it('keys by kind and id', () => {
    expect(discoverKey(item({ tmdbId: 5 }))).toBe('movie:t5')
    expect(discoverKey(item({ kind: 'series', tvdbId: 7 }))).toBe('series:v7')
    expect(discoverKey(item({ title: 'X' }))).toBe('movie:X')
  })
})

describe('season choice helpers', () => {
  it('labels each choice', () => {
    expect(choiceLabel({ monitor: 'all' })).toBe('All seasons')
    expect(choiceLabel({ monitor: 'first' })).toBe('First season')
    expect(choiceLabel({ monitor: 'latest' })).toBe('Latest season')
    expect(choiceLabel({ monitor: 'pick', seasons: [3, 1] })).toBe('Seasons 1, 3')
    expect(choiceLabel({ monitor: 'pick', seasons: [2] })).toBe('Season 2')
  })

  it('takes the default from the settings', () => {
    expect(defaultChoice({ seriesMonitor: 'latest' })).toEqual({ monitor: 'latest' })
  })

  it('toggles a season, sorted and unique', () => {
    expect(togglePicked([], 2)).toEqual([2])
    expect(togglePicked([3, 1], 2)).toEqual([1, 2, 3])
    expect(togglePicked([1, 2, 3], 2)).toEqual([1, 3])
    expect(togglePicked([1, 1, 2], 3)).toEqual([1, 2, 3])
  })
})

describe('queueLine', () => {
  it('shows percent and what is left for a running download', () => {
    expect(queueLine(prog({ percent: 42, etaSeconds: 720 }))).toBe('42% \u00b7 12 min left')
    expect(queueLine(prog({ percent: 42, leftBytes: 2.4e9 }))).toBe('42% \u00b7 2.4 GB left')
    expect(queueLine(prog({}))).toBe('Downloading')
    expect(queueLine(null)).toBe('Downloading')
  })
  it('says what a download that is not running is waiting for', () => {
    expect(queueLine(prog({ status: 'queued' }))).toBe('In the download queue')
    expect(queueLine(prog({ status: 'stalled', message: 'No seeders, waiting' }))).toBe('No seeders, waiting')
  })
})

describe('queue filters', () => {
  const p = (status: string | null) => ({ progress: status ? ({ status } as never) : null })
  const items = [p('failed'), p('downloading'), p('waiting'), p('downloading'), p(null)]
  it('lists All and the present statuses in order with counts', () => {
    expect(queueFilters(items).map((f) => f.label + ' ' + f.count)).toEqual(['All 5', 'Downloading 3', 'Waiting for release 1', 'Failed 1'])
  })
  it('falls back to All when the choice has no items', () => {
    expect(effectiveQueueFilter('failed', items)).toBe('failed')
    expect(effectiveQueueFilter('stalled', items)).toBe('all')
    expect(effectiveQueueFilter(null, items)).toBe('all')
  })
  it('filters by status', () => {
    expect(filterQueue(items, 'downloading')).toHaveLength(3)
    expect(filterQueue(items, 'all')).toHaveLength(5)
  })
})

describe('searchCells', () => {
  const d = (title: string, kind: 'movie' | 'series', anime = false) => ({ kind, title, year: 2020, tmdbId: title.length, anime }) as never
  const trending = { movies: [d('M1', 'movie'), d('M2', 'movie')], shows: [d('S1', 'series'), d('A1', 'series', true)], anime: [d('A1', 'series', true)] }
  const hide = (x: { title: string }) => x.title === 'M2'
  it('shows the tab trending list without a query, minus dismissed and non-matching', () => {
    expect(searchCells('movies', '', [], [], trending, true, true, hide).map((c) => c.item.title)).toEqual(['M1'])
    expect(searchCells('shows', '', [], [], trending, true, true, hide).map((c) => c.item.title)).toEqual(['S1'])
    expect(searchCells('anime', '', [], [], trending, true, true, hide).map((c) => c.item.title)).toEqual(['A1'])
    expect(searchCells('movies', '', [], [], trending, true, false, hide)).toEqual([])
  })
  it('puts library matches before titles to add, only for admins', () => {
    const lib = [{ id: 'j1', kind: 'movie', title: 'Heat', year: 1995, providerIds: { tmdb: '4' } }] as never
    const found = [d('Heat', 'movie'), d('Heat 2', 'movie'), d('Heat Show', 'series')]
    const cells = searchCells('movies', 'heat', lib, found, trending, true, true, hide)
    expect(cells.map((c) => c.t + ':' + c.item.title)).toEqual(['lib:Heat', 'add:Heat 2'])
    expect(searchCells('movies', 'heat', lib, found, trending, false, false, hide).map((c) => c.t)).toEqual(['lib'])
  })
})
