// useTitleTags: the Letterboxd rating and streaming flag of a library card, from the shared batched
// lookup (api/title-lookup.ts). Cards of movies and shows with a TMDB id ask; the answer arrives later.

import { useEffect, useState } from 'preact/hooks'
import type { MediaItem } from '../api/types'
import { LookupStore, lookupKey, tmdbRefOf } from '../api/title-lookup'
import { useApp } from './app'

const store = new LookupStore()

export function useTitleTags(item: MediaItem, enabled = true): { rating: number | null; tmdbRating: number | null; streamingOn: string[] } | null {
  const { extras } = useApp()
  const ref = enabled && extras.shared ? tmdbRefOf(item) : null
  const key = ref ? lookupKey(ref.kind, ref.tmdbId) : ''
  const [, bump] = useState(0)
  useEffect(() => {
    if (!ref) return
    store.setAsk((items) => extras.titleLookup(items))
    const off = store.subscribe((k) => { if (k === key) bump((n) => n + 1) })
    store.want(ref.kind, ref.tmdbId)
    return off
  }, [key])
  const e = ref ? store.get(ref.kind, ref.tmdbId) : undefined
  return e ? { rating: e.rating, tmdbRating: e.tmdbRating, streamingOn: e.streamingOn } : null
}
