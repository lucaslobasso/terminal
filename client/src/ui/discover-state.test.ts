import { describe, expect, it } from 'vitest'
import { badgeLabel, discoverKey, onPress, shownState } from './discover-state'
import type { DiscoverItem } from '../api/companion'

const item = (o: Partial<DiscoverItem>): DiscoverItem => Object.assign(
  { kind: 'movie', title: 'T', year: null, overview: null, posterUrl: null, tmdbId: null, tvdbId: null, state: 'none' }, o) as DiscoverItem

describe('discover state', () => {
  it('labels each state', () => {
    expect(badgeLabel('none')).toBe('Add')
    expect(badgeLabel('downloading')).toBe('Downloading')
    expect(badgeLabel('available')).toBe('In library')
  })

  it('requests only from none and not while in flight', () => {
    expect(onPress('none', false)).toEqual({ action: 'request' })
    expect(onPress('none', true)).toEqual({ action: 'ignore' })
    expect(onPress('downloading', false)).toEqual({ action: 'toast', text: 'Already downloading' })
    expect(onPress('available', false)).toEqual({ action: 'toast', text: 'Already in your library' })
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
