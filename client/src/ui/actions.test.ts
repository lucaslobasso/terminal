import { describe, expect, it } from 'vitest'
import { NO_CAPABILITIES } from '../api/companion'
import type { Capabilities } from '../api/companion'
import type { MediaItem } from '../api/types'
import { actionIds, deleteChoices, hidePlan, recapSeason } from './actions'

const ALL: Capabilities = { delete: true, trailers: true, recaps: true, autoRemove: true, request: true, trending: true, isAdmin: true, transcode: true, letterboxd: true }
const movie: MediaItem = { id: 'm', kind: 'movie', title: 'M' }
const ep = (season: number, episode: number, extra?: Partial<MediaItem>): MediaItem =>
  Object.assign({ id: 'e', kind: 'episode', title: 'E', seriesId: 's', seasonNumber: season, episodeNumber: episode }, extra || {})

describe('actionIds', () => {
  it('offers only the watched toggle without a companion', () => {
    expect(actionIds({ item: movie, features: NO_CAPABILITIES, inContinue: false, kept: false })).toEqual(['played'])
  })
  it('offers unplayed for a played item and hide when in progress', () => {
    const played = Object.assign({}, movie, { played: true })
    expect(actionIds({ item: played, features: NO_CAPABILITIES, inContinue: true, kept: false })).toEqual(['unplayed', 'hide'])
  })
  it('adds keep and delete for an administrator with the features', () => {
    expect(actionIds({ item: movie, features: ALL, inContinue: false, kept: false })).toEqual(['played', 'keep', 'delete'])
    expect(actionIds({ item: movie, features: ALL, inContinue: false, kept: true })).toEqual(['played', 'unkeep', 'delete'])
  })
  it('hides keep and delete from non-administrators', () => {
    const f = Object.assign({}, ALL, { isAdmin: false })
    expect(actionIds({ item: movie, features: f, inContinue: false, kept: false })).toEqual(['played'])
  })
  it('respects a server that refuses deletion of the item', () => {
    const it2 = Object.assign({}, movie, { canDelete: false })
    expect(actionIds({ item: it2, features: ALL, inContinue: false, kept: false })).toEqual(['played', 'keep'])
  })
})

describe('hidePlan', () => {
  it('hides the series for a Next Up episode', () => {
    expect(hidePlan(ep(2, 1))).toEqual({ hideId: 's', resetId: null })
  })
  it('hides and resets a half-watched episode or movie', () => {
    expect(hidePlan(ep(2, 3, { positionMs: 5000 }))).toEqual({ hideId: 'e', resetId: 'e' })
    expect(hidePlan(Object.assign({}, movie, { positionMs: 1 }))).toEqual({ hideId: 'm', resetId: 'm' })
  })
})

describe('deleteChoices', () => {
  it('has one choice for a movie', () => {
    expect(deleteChoices(movie, {}).map((c) => c.scope)).toEqual(['item'])
  })
  it('offers episode and season for an episode', () => {
    expect(deleteChoices(ep(3, 2), {}).map((c) => c.label)).toEqual(['Delete this episode', 'Delete season 3'])
  })
  it('offers watched, the season in view and the series for a series', () => {
    const series: MediaItem = { id: 's', kind: 'series', title: 'S' }
    const season: MediaItem = { id: 'ss', kind: 'season', title: 'Season 2', seasonNumber: 2 }
    const c = deleteChoices(series, { season, hasWatched: true })
    expect(c.map((x) => x.scope)).toEqual(['watched', 'season', 'series'])
    expect(c[1].itemId).toBe('ss')
    expect(deleteChoices(series, { hasWatched: false }).map((x) => x.scope)).toEqual(['series'])
  })
})

describe('recapSeason', () => {
  it('recaps the previous season before a new one starts', () => {
    expect(recapSeason(ep(3, 1), [1, 2, 3])).toBe(2)
  })
  it('recaps the current season mid-season', () => {
    expect(recapSeason(ep(3, 4), [1, 2, 3])).toBe(3)
    expect(recapSeason(ep(3, 1, { positionMs: 60000 }), [1, 2, 3])).toBe(3)
  })
  it('has nothing to recap at the very start or in specials', () => {
    expect(recapSeason(ep(1, 1), [0, 1, 2])).toBeNull()
    expect(recapSeason(ep(0, 2), [0, 1, 2])).toBeNull()
  })
  it('skips missing season numbers and recaps the last season when finished', () => {
    expect(recapSeason(ep(4, 1), [1, 2, 4])).toBe(2)
    expect(recapSeason(null, [0, 1, 2, 3])).toBe(3)
    expect(recapSeason(null, [])).toBeNull()
  })
})
