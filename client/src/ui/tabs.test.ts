import { describe, expect, it } from 'vitest'
import type { Library } from '../api/types'
import { barOrder, libraryIcon, navItems, routeOfTab, tabOf } from './tabs'

const LIBS: Library[] = [
  { id: 'm', title: 'Movies', kind: 'movies' },
  { id: 's', title: 'Shows', kind: 'series' },
]

describe('tabOf', () => {
  it('maps each tab root to its nav item', () => {
    expect(tabOf({ name: 'home' })).toBe('home')
    expect(tabOf({ name: 'search' })).toBe('search')
    expect(tabOf({ name: 'settings' })).toBe('settings')
    expect(tabOf({ name: 'watchlist' })).toBe('watchlist')
    expect(tabOf({ name: 'queue' })).toBe('queue')
    expect(tabOf({ name: 'library', id: 's', title: 'Shows' })).toBe('lib:s')
  })

  it('lights Home for anything else at the root', () => {
    expect(tabOf({ name: 'detail', id: 'x' })).toBe('home')
    expect(tabOf({ name: 'player', id: 'x' })).toBe('home')
  })
})

describe('navItems', () => {
  it('lists Search first, Home, each library, and Settings in the footer; no Library or profile item', () => {
    const n = navItems(LIBS)
    expect(n.items.map((i) => i.id)).toEqual(['search', 'home', 'lib:m', 'lib:s'])
    expect(n.items.map((i) => i.label)).toEqual(['Search', 'Home', 'Movies', 'Shows'])
    expect(n.foot.map((i) => i.id)).toEqual(['settings'])
    expect(n.items.some((i) => i.only)).toBe(false)
  })

  it('keeps libraries past the bar slots on the rail only', () => {
    const libs: Library[] = LIBS.concat([
      { id: 'a', title: 'Anime', kind: 'series' },
      { id: 'h', title: 'Home videos', kind: 'mixed' },
    ])
    const n = navItems(libs)
    expect(n.items.filter((i) => i.only === 'rail').map((i) => i.id)).toEqual(['lib:h'])
  })
})

describe('watchlist tab', () => {
  it('comes after the libraries and only when asked for', () => {
    expect(navItems(LIBS, true).items.map((i) => i.id)).toEqual(['search', 'home', 'lib:m', 'lib:s', 'watchlist'])
    expect(navItems(LIBS).items.some((i) => i.id === 'watchlist')).toBe(false)
    expect(routeOfTab('watchlist', LIBS)).toEqual({ name: 'watchlist' })
  })

  it('takes a phone-bar slot from the libraries', () => {
    const libs: Library[] = LIBS.concat([{ id: 'a', title: 'Anime', kind: 'series' }])
    expect(navItems(libs, true).items.filter((i) => i.only === 'rail').map((i) => i.id)).toEqual(['lib:a'])
    expect(barOrder(navItems(libs, true))).toEqual(['home', 'lib:m', 'lib:s', 'search', 'watchlist', 'settings'])
  })
})

describe('queue tab', () => {
  it('comes last before Settings, after the watchlist, and only when asked for', () => {
    expect(navItems(LIBS, true, true).items.map((i) => i.id)).toEqual(['search', 'home', 'lib:m', 'lib:s', 'watchlist', 'queue'])
    expect(navItems(LIBS, false, true).items.map((i) => i.id)).toEqual(['search', 'home', 'lib:m', 'lib:s', 'queue'])
    expect(navItems(LIBS).items.some((i) => i.id === 'queue')).toBe(false)
    expect(navItems(LIBS, false, true).items.slice(-1)[0].icon).toBe('download')
    expect(routeOfTab('queue', LIBS)).toEqual({ name: 'queue' })
  })

  it('takes a phone-bar slot from the libraries', () => {
    const libs: Library[] = LIBS.concat([{ id: 'a', title: 'Anime', kind: 'series' }])
    expect(navItems(libs, true, true).items.filter((i) => i.only === 'rail').map((i) => i.id)).toEqual(['lib:s', 'lib:a'])
  })
})

describe('barOrder', () => {
  it('puts Search in the middle of the phone bar', () => {
    expect(barOrder(navItems(LIBS))).toEqual(['home', 'lib:m', 'search', 'lib:s', 'settings'])
    expect(barOrder(navItems([]))).toEqual(['home', 'search', 'settings'])
  })

  it('leaves rail-only libraries off the bar', () => {
    const libs: Library[] = LIBS.concat([
      { id: 'a', title: 'Anime', kind: 'series' },
      { id: 'h', title: 'Home videos', kind: 'mixed' },
    ])
    expect(barOrder(navItems(libs))).toEqual(['home', 'lib:m', 'lib:s', 'search', 'lib:a', 'settings'])
  })
})

describe('routeOfTab', () => {
  it('builds the root route of a tab', () => {
    expect(routeOfTab('home', LIBS)).toEqual({ name: 'home' })
    expect(routeOfTab('search', LIBS)).toEqual({ name: 'search' })
    expect(routeOfTab('lib:s', LIBS)).toEqual({ name: 'library', id: 's', title: 'Shows' })
    expect(routeOfTab('lib:nope', LIBS)).toBe(null)
    expect(routeOfTab('library', LIBS)).toBe(null)
  })
})

describe('libraryIcon', () => {
  it('picks a glyph by library kind', () => {
    expect(libraryIcon(LIBS[0])).toBe('film')
    expect(libraryIcon(LIBS[1])).toBe('tv')
    expect(libraryIcon({ id: 'a', title: 'Anime', kind: 'series' })).toBe('star')
    expect(libraryIcon({ id: 'x', title: 'Mixed', kind: 'mixed' })).toBe('library')
  })
})
