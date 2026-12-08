// Shell tabs: the nav items, which item a route stack lights, and which route an item opens.
// Pure, so the rules are unit-tested (tabs.test.ts); app.tsx wires them to <Nav>.

import type { Library } from '../api/types'
import type { IconName } from './transit/src/Icon'
import type { NavItem } from './transit/src/Nav'
import { centerOrder } from './transit/src/nav-order'

/** The route names the tabs care about (app.tsx Route is the full union). */
export interface TabRoute {
  name: string
  id?: string
  title?: string
}

/** Slots on the phone bar (transit-ui's limit); Home, Search and Settings take three. */
export const BAR_SLOTS = 6

/** Tab ids: 'search', 'home', 'watchlist', 'queue', 'lib:<library id>' and 'settings'. */
export function tabOf(root: TabRoute): string {
  if (root.name === 'library' && root.id) return 'lib:' + root.id
  return root.name === 'search' || root.name === 'settings' || root.name === 'watchlist' || root.name === 'queue' ? root.name : 'home'
}

/**
 * The nav, top to bottom: Search, Home, one item per Jellyfin library (Movies, Shows, Anime...;
 * only real libraries from `api.libraries()`), Watchlist (Letterboxd, when the server has it), Queue
 * (admins with Add to library), then Settings in the footer. Libraries beyond the phone bar's slots
 * are rail-only; Home's rows still reach them there.
 */
export function navItems(libraries: Library[], watchlist = false, queue = false): { items: NavItem[]; foot: NavItem[] } {
  const items: NavItem[] = [
    { id: 'search', label: 'Search', icon: 'search' },
    { id: 'home', label: 'Home', icon: 'home' },
  ]
  // The watchlist and the queue (only when the server has them) take one phone-bar slot each.
  const room = BAR_SLOTS - 3 - (watchlist ? 1 : 0) - (queue ? 1 : 0)
  libraries.forEach((l, i) => {
    items.push({ id: 'lib:' + l.id, label: l.title, icon: libraryIcon(l), only: i < room ? undefined : 'rail' })
  })
  if (watchlist) items.push({ id: 'watchlist', label: 'Watchlist', icon: 'bookmark' })
  if (queue) items.push({ id: 'queue', label: 'Queue', icon: 'download' })
  return { items, foot: [{ id: 'settings', label: 'Settings', icon: 'settings' }] }
}

/** The phone bar's order: the same items with Search in the middle slot. */
export function barOrder(nav: { items: NavItem[]; foot: NavItem[] }): string[] {
  const ids = nav.items.concat(nav.foot).filter((i) => i.only !== 'rail' && !i.hidden).map((i) => i.id)
  return centerOrder(ids, 'search')
}

/** The root route of a tab id, or null for an unknown library. */
export function routeOfTab(id: string, libraries: Library[]): TabRoute | null {
  if (id === 'search' || id === 'settings' || id === 'home' || id === 'watchlist' || id === 'queue') return { name: id }
  if (id.indexOf('lib:') === 0) {
    const libId = id.slice(4)
    for (const l of libraries) if (l.id === libId) return { name: 'library', id: l.id, title: l.title }
  }
  return null
}

export function libraryIcon(l: Library): IconName {
  // A real Anime library must not repeat the Shows glyph.
  if (/anime/i.test(l.title)) return 'star'
  if (l.kind === 'series') return 'tv'
  if (l.kind === 'movies') return 'film'
  return 'library'
}
