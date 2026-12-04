// Title search across all libraries, with a Movies / Shows / Anime filter. Admins also get
// "Add to library" results, what is downloading now, and trending rows.

import type { ComponentChildren } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { KIND_FILTERS, filterLibrary, isKindFilter, passesFilter } from '../../api/anime'
import type { KindFilter } from '../../api/anime'
import type { DiscoverItem } from '../../api/companion'
import type { MediaItem, Page } from '../../api/types'
import { isTizen } from '../../platform'
import { loadJson, saveJson } from '../../store'
import { ScreenFrame, useApp } from '../app'
import { Button, CardContent, TextField, VirtualGrid } from '../components'
import { DiscoverRow, shown, useAdd, useOpenDiscover } from '../discover'
import { matchesDiscover } from '../discover-state'
import { useDismissed } from '../dismissed'
import { BecauseRows, useBecause } from '../recommend'

const DEBOUNCE_MS = 400
const MIN_CHARS = 2
const DOWNLOADS_POLL_MS = 10000

function storedFilter(): KindFilter {
  const v = loadJson<string>('searchFilter')
  return isKindFilter(v) ? v : 'all'
}

export function Search(props: { active: boolean }) {
  const { api, extras, features, nav, openActions, openDiscoverMenu } = useApp()
  const [text, setText] = useState('')
  const [query, setQuery] = useState('')
  const [filter, setFilterState] = useState<KindFilter>(storedFilter)
  // One request per query; the grid pages through the result in memory.
  const cache = useRef<{ q: string; p: Promise<MediaItem[]> } | null>(null)

  const canRequest = features.request && features.isAdmin
  const canTrend = features.trending && features.isAdmin
  const canDownloads = features.isAdmin && (features.request || features.trending)
  const [found, setFound] = useState<DiscoverItem[]>([])
  const [library, setLibrary] = useState<MediaItem[]>([])
  const [downloads, setDownloads] = useState<DiscoverItem[]>([])
  const [trending, setTrending] = useState<{ movies: DiscoverItem[]; shows: DiscoverItem[]; anime: DiscoverItem[] }>({ movies: [], shows: [], anime: [] })
  const queryId = useRef(0)
  const add = useAdd(query, downloads)
  const openDiscover = useOpenDiscover()
  const because = useBecause()
  const dismissed = useDismissed()

  const setFilter = (f: KindFilter) => {
    setFilterState(f)
    saveJson('searchFilter', f)
  }

  const allResults = (q: string): Promise<MediaItem[]> => {
    if (!cache.current || cache.current.q !== q) {
      const entry = { q, p: api.search(q) }
      // A failed search must not stick, so Retry asks the server again.
      entry.p.catch(() => { if (cache.current === entry) cache.current = null })
      cache.current = entry
    }
    return cache.current.p
  }

  // Titles to add alongside the library results; a late answer for an older query is dropped.
  useEffect(() => {
    const id = ++queryId.current
    setFound([])
    setLibrary([])
    if (!query) return
    allResults(query).then((items) => { if (id === queryId.current) setLibrary(items) }, () => undefined)
    if (!canRequest) return
    extras.discoverSearch(query).then(
      (items) => { if (id === queryId.current) setFound(items) },
      (e) => { console.warn('discover search failed', e) },
    )
  }, [query, canRequest])

  useEffect(() => {
    if (!canTrend) return
    let live = true
    const load = (kind: 'movie' | 'series' | 'anime', put: (items: DiscoverItem[]) => void) =>
      extras.trending(kind).then((items) => { if (live) put(items) }, (e) => { console.warn('trending failed', e) })
    load('movie', (movies) => setTrending((t) => ({ movies, shows: t.shows, anime: t.anime })))
    load('series', (shows) => setTrending((t) => ({ movies: t.movies, shows, anime: t.anime })))
    return () => { live = false }
  }, [canTrend])

  // Popular anime, once the Anime chip has been chosen.
  const animeLoaded = useRef(false)
  useEffect(() => {
    if (!canTrend || filter !== 'anime' || animeLoaded.current) return
    animeLoaded.current = true
    extras.trending('anime').then(
      (anime) => setTrending((t) => ({ movies: t.movies, shows: t.shows, anime })),
      (e) => { animeLoaded.current = false; console.warn('trending anime failed', e) },
    )
  }, [canTrend, filter])

  // What is downloading, refreshed every 10 s while this screen is in view with no query.
  useEffect(() => {
    if (!canDownloads || !props.active || query) return
    let live = true
    let timer = 0
    const tick = () => {
      extras.downloads().then(
        (items) => { if (live) setDownloads(items) },
        (e) => { console.warn('downloads failed', e) },
      ).then(() => { if (live) timer = window.setTimeout(tick, DOWNLOADS_POLL_MS) })
    }
    tick()
    return () => {
      live = false
      window.clearTimeout(timer)
    }
  }, [canDownloads, props.active, query])

  const normalized = (t: string) => (t.trim().length >= MIN_CHARS ? t.trim() : '')

  useEffect(() => {
    const t = setTimeout(() => setQuery(normalized(text)), DEBOUNCE_MS)
    return () => clearTimeout(t)
  }, [text])

  const fetchPage = (start: number, limit: number): Promise<Page<MediaItem>> => {
    const q = query
    if (!q) return Promise.resolve({ items: [], total: 0 })
    return allResults(q).then((all) => {
      const list = filterLibrary(all, filter)
      return { items: list.slice(start, start + limit), total: list.length }
    })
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
      <div class="filters" data-hscroll="">
        {KIND_FILTERS.map((f) => (
          <Button key={f.id} class={'btn-sm btn-chip' + (f.id === filter ? ' is-current' : '')} onClick={() => setFilter(f.id)}>
            {f.label}
          </Button>
        ))}
      </div>
    </div>
  )

  const select = (item: DiscoverItem) => openDiscover(shown(item, add.stateOf(item), add.progressOf(item)))
  const menu = (item: DiscoverItem) => openDiscoverMenu({
    item, state: add.stateOf(item), onAdd: () => add.add(item), onCancel: () => add.cancel(item), onOpen: () => select(item),
    onChoose: () => openDiscover(shown(item, add.stateOf(item), add.progressOf(item)), true),
    onDismiss: canTrend ? (reason) => { dismissed.dismiss(item, reason) } : undefined,
  })
  const row = (title: string, items: DiscoverItem[], showDismissed?: boolean) => (
    <DiscoverRow title={title} items={items} stateOf={add.stateOf} progressOf={add.progressOf} onSelect={select} onMenu={menu} showDismissed={showDismissed} />
  )
  const wanted = (list: DiscoverItem[], onlyKind?: 'movie' | 'series') =>
    list.filter((d) => passesFilter(filter, d.kind, d.anime) && (!onlyKind || d.kind === onlyKind))

  let footer: ComponentChildren
  if (query) {
    // Only what is not already in the library results above.
    const shownLibrary = filterLibrary(library, filter)
    const toAdd = wanted(found).filter((d) => !shownLibrary.some((m) => matchesDiscover(m, d)))
    footer = canRequest ? row('Add to library', toAdd, true) : null
  } else if (canTrend || canDownloads) {
    footer = (
      <div>
        {row('Downloading', wanted(downloads), true)}
        {canTrend ? (
          <BecauseRows
            rows={because} pick={(l) => wanted(l)} min={4}
            stateOf={add.stateOf} progressOf={add.progressOf} onSelect={select} onMenu={menu}
          />
        ) : null}
        {canTrend && filter === 'anime' ? row('Popular anime', trending.anime) : null}
        {canTrend && (filter === 'all' || filter === 'movies') ? row('Trending movies', filter === 'all' ? trending.movies : wanted(trending.movies)) : null}
        {canTrend && (filter === 'all' || filter === 'shows') ? row('Trending shows', filter === 'all' ? trending.shows : wanted(trending.shows)) : null}
      </div>
    )
  }

  return (
    <ScreenFrame active={props.active} class="ui">
      <VirtualGrid
        fetchPage={fetchPage}
        variant="poster"
        renderItem={(item: MediaItem) => <CardContent item={item} variant="poster" />}
        onSelect={nav.open}
        onMenu={(item) => openActions({ item })}
        resetKey={query + '|' + filter}
        active={props.active}
        header={header}
        footer={footer}
        emptyText={query ? 'Nothing found for “' + query + '”.' : canTrend ? 'Search your library, or add something trending below.' : 'Type at least two letters to search.'}
      />
    </ScreenFrame>
  )
}
