// Matching library items to a TMDB/TVDB title by provider ids (pure; used by the Jellyfin
// adapter, the mock and the Search screen).

import type { MediaItem } from './types'

export interface ProviderIds {
  tmdb?: number | null
  tvdb?: number | null
}

/** True when the item is the given movie or show. Ids only, never names. Keys are case-insensitive. */
export function matchesIds(item: MediaItem, kind: 'movie' | 'series', ids: ProviderIds): boolean {
  if (item.kind !== kind || !item.providerIds) return false
  const found: { [k: string]: string } = {}
  for (const k of Object.keys(item.providerIds)) found[k.toLowerCase()] = item.providerIds[k]
  if (ids.tmdb != null && found.tmdb === String(ids.tmdb)) return true
  if (ids.tvdb != null && found.tvdb === String(ids.tvdb)) return true
  return false
}

/** First item matching the ids, or null. */
export function pickByIds(items: MediaItem[], kind: 'movie' | 'series', ids: ProviderIds): MediaItem | null {
  for (const it of items) if (matchesIds(it, kind, ids)) return it
  return null
}
