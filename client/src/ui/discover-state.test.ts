import { describe, expect, it } from 'vitest'
import {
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
