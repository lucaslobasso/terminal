// Title search across all libraries.

import { useEffect, useRef, useState } from 'preact/hooks'
import type { DiscoverItem } from '../../api/companion'
import type { MediaItem, Page } from '../../api/types'
import { isTizen } from '../../platform'
import { ScreenFrame, useApp } from '../app'
import { CardContent, TextField, VirtualGrid } from '../components'
import { DiscoverRow, useAdd } from '../discover'

const DEBOUNCE_MS = 400
const MIN_CHARS = 2

export function Search(props: { active: boolean }) {
  const { api, extras, features, nav, openActions } = useApp()
  const [text, setText] = useState('')
  const [query, setQuery] = useState('')
  // One request per query; the grid pages through the result in memory.
  const cache = useRef<{ q: string; p: Promise<MediaItem[]> } | null>(null)

  const canRequest = features.request && features.isAdmin
  const canTrend = features.trending && features.isAdmin
  const [found, setFound] = useState<DiscoverItem[]>([])
  const [trending, setTrending] = useState<{ movies: DiscoverItem[]; shows: DiscoverItem[] }>({ movies: [], shows: [] })
  const queryId = useRef(0)
  const add = useAdd(query)

  // Titles to add alongside the library results; a late answer for an older query is dropped.
  useEffect(() => {
    const id = ++queryId.current
    setFound([])
    if (!query || !canRequest) return
    extras.discoverSearch(query).then(
      (items) => { if (id === queryId.current) setFound(items) },
      (e) => { console.warn('discover search failed', e) },
    )
  }, [query, canRequest])

  useEffect(() => {
    if (!canTrend) return
    let live = true
    const load = (kind: 'movie' | 'series', put: (items: DiscoverItem[]) => void) =>
      extras.trending(kind).then((items) => { if (live) put(items) }, (e) => { console.warn('trending failed', e) })
    load('movie', (movies) => setTrending((t) => ({ movies, shows: t.shows })))
    load('series', (shows) => setTrending((t) => ({ movies: t.movies, shows })))
    return () => { live = false }
  }, [canTrend])

  const normalized = (t: string) => (t.trim().length >= MIN_CHARS ? t.trim() : '')

  useEffect(() => {
    const t = setTimeout(() => setQuery(normalized(text)), DEBOUNCE_MS)
    return () => clearTimeout(t)
  }, [text])

  const fetchPage = (start: number, limit: number): Promise<Page<MediaItem>> => {
    const q = query
    if (!q) return Promise.resolve({ items: [], total: 0 })
    if (!cache.current || cache.current.q !== q) {
      const entry = { q, p: api.search(q) }
      // A failed search must not stick, so Retry asks the server again.
      entry.p.catch(() => { if (cache.current === entry) cache.current = null })
      cache.current = entry
    }
    return cache.current.p.then((all) => ({ items: all.slice(start, start + limit), total: all.length }))
  }

  const header = (
    <div class="grid-header" data-search>
      <h1 class="page-title">Search</h1>
      <TextField
        value={text}
        onInput={setText}
        onSubmit={() => setQuery(normalized(text))}
        placeholder="Search movies and shows"
        first
        autoFocus={!isTizen}
      />
    </div>
  )

  const footer = query ? (
    canRequest ? <DiscoverRow title="Add to library" items={found} stateOf={add.stateOf} onSelect={add.press} /> : null
  ) : canTrend ? (
    <div>
      <DiscoverRow title="Trending movies" items={trending.movies} stateOf={add.stateOf} onSelect={add.press} />
      <DiscoverRow title="Trending shows" items={trending.shows} stateOf={add.stateOf} onSelect={add.press} />
    </div>
  ) : undefined

  return (
    <ScreenFrame active={props.active} class="ui">
      <VirtualGrid
        fetchPage={fetchPage}
        variant="poster"
        renderItem={(item: MediaItem) => <CardContent item={item} variant="poster" />}
        onSelect={nav.open}
        onMenu={(item) => openActions({ item })}
        resetKey={query}
        active={props.active}
        header={header}
        footer={footer}
        emptyText={query ? 'Nothing found for “' + query + '”.' : canTrend ? 'Search your library, or add something trending below.' : 'Type at least two letters to search.'}
      />
    </ScreenFrame>
  )
}
