// Global keyboard shortcuts (a keyboard on the web; TV remotes never send these).

/** The parts of a KeyboardEvent the matchers read, so they can be tested without a DOM. */
export interface KeyLike {
  key?: string
  code?: string
  keyCode?: number
  altKey: boolean
  ctrlKey: boolean
  metaKey: boolean
  shiftKey?: boolean
}

/**
 * Alt+L opens or focuses search. Matched on the physical key (`code`, then `keyCode`) as well
 * as `key`, because Alt changes `key` on some layouts (Option+L on a Mac gives "¬").
 */
export function isSearchShortcut(e: KeyLike): boolean {
  if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return false
  if (e.code === 'KeyL') return true
  if (e.key === 'l' || e.key === 'L') return true
  return e.keyCode === 76
}
