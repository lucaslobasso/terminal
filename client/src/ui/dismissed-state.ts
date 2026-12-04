// The pure parts of recommendations and Watched it / Not interested (no DOM, no app context),
// kept apart so they can be unit-tested: dismissed-title keys and list changes, and which
// "Because you watched" rows to show.

import type { DiscoverItem, DismissReason, DismissedEntry, RecommendRow } from '../api/companion'

/** The key of a dismissed title: kind and TMDB id (the server's own key). */
export function dismissKey(kind: string, tmdbId: number): string {
  return kind + ':' + tmdbId
}

/** The key of an item, or null when it has no TMDB id (it can never be dismissed). */
export function itemDismissKey(item: { kind: string; tmdbId: number | null }): string | null {
  return item.tmdbId != null ? dismissKey(item.kind, item.tmdbId) : null
}

/** The keys of a dismissed list, for `withoutDismissed`. */
export function dismissedKeys(list: DismissedEntry[]): { [key: string]: boolean } {
  const out: { [key: string]: boolean } = {}
  for (const e of list) out[dismissKey(e.kind, e.tmdbId)] = true
  return out
}

/** The items that were not dismissed, in their order. */
export function withoutDismissed<T extends { kind: string; tmdbId: number | null }>(items: T[], keys: { [key: string]: boolean }): T[] {
  return items.filter((it) => {
    const k = itemDismissKey(it)
    return !(k && keys[k])
  })
}

/** The entry a dismiss stores, built from the card. */
export function entryOf(item: DiscoverItem, reason: DismissReason, at: string): DismissedEntry | null {
  if (item.tmdbId == null) return null
  return {
    kind: item.kind, tmdbId: item.tmdbId, reason, title: item.title, year: item.year,
    posterUrl: item.posterUrl, anime: item.anime, at,
  }
}

/** `list` with `entry` first (replacing an older entry for the same title). */
export function withEntry(list: DismissedEntry[], entry: DismissedEntry): DismissedEntry[] {
  return [entry].concat(withoutKey(list, dismissKey(entry.kind, entry.tmdbId)))
}

export function withoutKey(list: DismissedEntry[], key: string): DismissedEntry[] {
  return list.filter((e) => dismissKey(e.kind, e.tmdbId) !== key)
}

/**
 * The server's list with what changed here while it loaded: titles dismissed meanwhile stay
 * (first), titles restored meanwhile stay out.
 */
export function mergeLoaded(server: DismissedEntry[], local: DismissedEntry[], restored: { [key: string]: boolean }): DismissedEntry[] {
  const known = dismissedKeys(server)
  const added = local.filter((e) => !known[dismissKey(e.kind, e.tmdbId)])
  return added.concat(server.filter((e) => !restored[dismissKey(e.kind, e.tmdbId)]))
}

/** The title of a recommendation row. */
export function becauseTitle(row: RecommendRow): string {
  return (row.reason === 'favorite' ? 'Because you liked ' : 'Because you watched ') + row.seed
}

/**
 * The rows to show: each row's items through `pick` (a kind filter) and without dismissed
 * titles; rows left with fewer than `min` items are dropped.
 */
export function shownRows(rows: RecommendRow[], keys: { [key: string]: boolean }, pick: (items: DiscoverItem[]) => DiscoverItem[], min: number): RecommendRow[] {
  const out: RecommendRow[] = []
  for (const r of rows) {
    const items = withoutDismissed(pick(r.items), keys)
    if (items.length && items.length >= min) out.push({ seed: r.seed, seedKind: r.seedKind, reason: r.reason, items })
  }
  return out
}
