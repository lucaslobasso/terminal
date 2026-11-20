import { describe, expect, it } from 'vitest'
import type { Library } from '../api/types'
import { currentTab, libraryIcon, resolveTab, routeOfTab, tabOf } from './tabs'

const LIBS: Library[] = [
  { id: 'm', title: 'Movies', kind: 'movies' },
  { id: 's', title: 'Shows', kind: 'series' },
]

describe('tabOf', () => {
  it('maps each tab root to its nav item', () => {
    expect(tabOf({ name: 'home' })).toBe('home')
    expect(tabOf({ name: 'search' })).toBe('search')
    expect(tabOf({ name: 'settings' })).toBe('settings')
    expect(tabOf({ name: 'library', id: 's', title: 'Shows' })).toBe('lib:s')
  })

  it('lights Home for anything else at the root', () => {
    expect(tabOf({ name: 'detail', id: 'x' })).toBe('home')
    expect(tabOf({ name: 'player', id: 'x' })).toBe('home')
  })
})

describe('currentTab', () => {
  it('lights the library itself on the rail and "Library" on the bar', () => {
    const root = { name: 'library', id: 'm', title: 'Movies' }
    expect(currentTab(root, false)).toBe('lib:m')
    expect(currentTab(root, true)).toBe('library')
    expect(currentTab({ name: 'search' }, true)).toBe('search')
  })
})

describe('resolveTab', () => {
  it('opens the library used last from the bar item, else the first', () => {
    expect(resolveTab('library', LIBS, 's')).toBe('lib:s')
    expect(resolveTab('library', LIBS, 'gone')).toBe('lib:m')
    expect(resolveTab('library', [], '')).toBe('')
  })

  it('passes other ids through', () => {
    expect(resolveTab('search', LIBS, '')).toBe('search')
    expect(resolveTab('lib:s', LIBS, '')).toBe('lib:s')
  })
})

describe('routeOfTab', () => {
  it('builds the root route of a tab', () => {
    expect(routeOfTab('home', LIBS)).toEqual({ name: 'home' })
    expect(routeOfTab('lib:s', LIBS)).toEqual({ name: 'library', id: 's', title: 'Shows' })
    expect(routeOfTab('lib:nope', LIBS)).toBe(null)
  })
})

describe('libraryIcon', () => {
  it('picks a glyph by library kind', () => {
    expect(libraryIcon(LIBS[0])).toBe('film')
    expect(libraryIcon(LIBS[1])).toBe('tv')
    expect(libraryIcon({ id: 'x', title: 'Mixed', kind: 'mixed' })).toBe('library')
  })
})
