// Pure rule for Continue Watching entries the user hid. Kept separate from any backend.

import type { HiddenEntry, MediaItem } from './types'

/**
 * Hides an entry when its id (or its series id, for Next Up) is in `hidden` and the item was
 * not played after it was hidden. Playing it again brings it back.
 */
export function filterHidden(items: MediaItem[], hidden: HiddenEntry[]): MediaItem[] {
  if (!hidden.length) return items
  const at: { [id: string]: number } = {}
  for (const h of hidden) {
    const t = Date.parse(h.hiddenAt)
    at[h.itemId] = isNaN(t) ? Infinity : t
  }
  return items.filter((it) => {
    const played = it.lastPlayedAt ? Date.parse(it.lastPlayedAt) : NaN
    const isAfter = (hiddenAt: number | undefined): boolean => hiddenAt === undefined || (!isNaN(played) && played > hiddenAt)
    // Visible only if every matching hidden mark has been overtaken by a later play.
    if (!isAfter(at[it.id])) return false
    return !(it.seriesId && !isAfter(at[it.seriesId]))
  })
}
