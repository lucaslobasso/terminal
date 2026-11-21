// Shell tabs: which nav item a route stack lights, and which route a nav item opens. Pure, so
// the rules are unit-tested (tabs.test.ts); app.tsx wires them to <Nav>.

import type { Library } from '../api/types'
import type { IconName } from './transit/src/Icon'

/** The route names the tabs care about (app.tsx Route is the full union). */
export interface TabRoute {
  name: string
  id?: string
  title?: string
}

/** Tab ids: 'home', 'search', 'settings', 'lib:<library id>' and, on the phone bar, 'library'. */
export function tabOf(root: TabRoute): string {
  if (root.name === 'library' && root.id) return 'lib:' + root.id
  return root.name === 'search' || root.name === 'settings' ? root.name : 'home'
}

/**
 * The item to light. The phone bar has one "Library" item instead of one per library, so a
 * library root lights it there.
 */
export function currentTab(root: TabRoute, isBar: boolean): string {
  const t = tabOf(root)
  return isBar && t.indexOf('lib:') === 0 ? 'library' : t
}

/**
 * The tab a nav item stands for: 'library' (phone bar) opens the library used last, else the
 * first one; '' when there is none yet.
 */
export function resolveTab(id: string, libraries: Library[], lastLibraryId: string): string {
  if (id !== 'library') return id
  for (const l of libraries) if (l.id === lastLibraryId) return 'lib:' + l.id
  return libraries.length ? 'lib:' + libraries[0].id : ''
}

/** The root route of a tab id, or null for an unknown library. */
export function routeOfTab(id: string, libraries: Library[]): TabRoute | null {
  if (id === 'search' || id === 'settings' || id === 'home') return { name: id }
  if (id.indexOf('lib:') === 0) {
    const libId = id.slice(4)
    for (const l of libraries) if (l.id === libId) return { name: 'library', id: l.id, title: l.title }
  }
  return null
}

export function libraryIcon(l: Library): IconName {
  if (l.kind === 'series') return 'tv'
  if (l.kind === 'movies') return 'film'
  return 'library'
}
