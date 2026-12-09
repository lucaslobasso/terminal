// Title search across all libraries, in Movies / Shows / Anime tabs, one poster grid per tab. Admins
// also get "Add to library" results after the library matches, and the tab's trending titles when
// nothing is typed (what is downloading lives on the Queue page).

import { useEffect, useRef, useState } from 'preact/hooks'
import { SEARCH_TABS, searchTabOf } from '../../api/anime'
import type { KindFilter } from '../../api/anime'
import type { DiscoverItem } from '../../api/companion'
import type { MediaItem, Page } from '../../api/types'
import { isTizen } from '../../platform'
import { loadJson, saveJson } from '../../store'
import { ScreenFrame, useApp } from '../app'
import { Button, CardContent, TextField, VirtualGrid } from '../components'
import { DiscoverCardContent, shown, useAdd, useOpenDiscover } from '../discover'
import { searchCells } from '../discover-state'
import type { SearchCell } from '../discover-state'
import { useDismissed } from '../dismissed'

const DEBOUNCE_MS = 400
const MIN_CHARS = 2

function storedFilter(): KindFilter {
  return searchTabOf(loadJson<string>('searchFilter'))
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
  const [found, setFound] = useState<DiscoverItem[]>([])
  const [library, setLibrary] = useState<MediaItem[]>([])
  const [trending, setTrending] = useState<{ movies: DiscoverItem[]; shows: DiscoverItem[]; anime: DiscoverItem[] }>({ movies: [], shows: [], anime: [] })
  const queryId = useRef(0)
  const add = useAdd(query)
  const openDiscover = useOpenDiscover()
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

  // Popular anime, once the Anime tab has been chosen.
  const animeLoaded = useRef(false)
  useEffect(() => {
    if (!canTrend || filter !== 'anime' || animeLoaded.current) return
    animeLoaded.current = true
    extras.trending('anime').then(
      (anime) => setTrending((t) => ({ movies: t.movies, shows: t.shows, anime })),
      (e) => { animeLoaded.current = false; console.warn('trending anime failed', e) },
    )
  }, [canTrend, filter])

  // Pull to refresh: forget the cached answer and ask again for the query and the trending lists.
  const pull = (): Promise<unknown> => {
    cache.current = null
    const id = ++queryId.current
    const jobs: Promise<unknown>[] = []
    if (query) {
      jobs.push(allResults(query).then((items) => { if (id === queryId.current) setLibrary(items) }, () => undefined))
      if (canRequest) {
        jobs.push(extras.discoverSearch(query).then(
          (items) => { if (id === queryId.current) setFound(items) },
          (e) => { console.warn('discover search failed', e) },
        ))
      }
    }
    if (canTrend) {
      const kinds: ('movie' | 'series' | 'anime')[] = animeLoaded.current ? ['movie', 'series', 'anime'] : ['movie', 'series']
      for (const k of kinds) {
        jobs.push(extras.trending(k).then(
          (items) => setTrending((t) => ({ movies: k === 'movie' ? items : t.movies, shows: k === 'series' ? items : t.shows, anime: k === 'anime' ? items : t.anime })),
          (e) => { console.warn('trending failed', e) },
        ))
      }
    }
    return Promise.all(jobs)
  }

  const normalized = (t: string) => (t.trim().length >= MIN_CHARS ? t.trim() : '')

  useEffect(() => {
    const t = setTimeout(() => setQuery(normalized(text)), DEBOUNCE_MS)
    return () => clearTimeout(t)
  }, [text])

  const fetchPage = (start: number, limit: number): Promise<Page<SearchCell>> => {
    const q = query
    const cells = (lib: MediaItem[]) => searchCells(filter, q, lib, found, trending, canRequest, canTrend, dismissed.hidden)
    if (!q) { const l = cells([]); return Promise.resolve({ items: l.slice(start, start + limit), total: l.length }) }
    return allResults(q).then((all) => {
      const l = cells(all)
      return { items: l.slice(start, start + limit), total: l.length }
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
        {SEARCH_TABS.map((f) => (
          <Button key={f.id} class={'btn-sm btn-chip' + (f.id === filter ? ' is-current' : '')} onClick={() => setFilter(f.id)}>
            {f.label}
          </Button>
        ))}
      </div>
    </div>
  )

  const tabName = SEARCH_TABS.filter((t) => t.id === filter)[0].label
  const trendingCount = trending.movies.length * 7 + trending.shows.length * 13 + trending.anime.length * 29

  const select = (item: DiscoverItem) => openDiscover(shown(item, add.stateOf(item), add.progressOf(item)))
  const menu = (item: DiscoverItem) => openDiscoverMenu({
    item, state: add.stateOf(item), onAdd: () => add.add(item), onCancel: () => add.cancel(item), onOpen: () => select(item),
    onChoose: () => openDiscover(shown(item, add.stateOf(item), add.progressOf(item)), true),
    onDismiss: canTrend ? (reason) => { dismissed.dismiss(item, reason) } : undefined,
  })

  const selectCell = (c: SearchCell) => { if (c.t === 'lib') nav.open(c.item); else select(c.item) }
  const menuCell = (c: SearchCell) => { if (c.t === 'lib') openActions({ item: c.item }); else menu(c.item) }

  return (
    <ScreenFrame active={props.active} class="ui">
      <VirtualGrid<SearchCell>
        fetchPage={fetchPage}
        variant="poster"
        renderItem={(c) => c.t === 'lib'
          ? <CardContent item={c.item} variant="poster" />
          : <DiscoverCardContent item={c.item} state={add.stateOf(c.item)} progress={add.progressOf(c.item)} />}
        onSelect={selectCell}
        onMenu={menuCell}
        // Sizes are in the key: the grid starts empty and `refresh` cannot grow it from nothing, so the
        // trending lists and late "Add to library" answers start it over. Dismissals only refresh.
        resetKey={query + '|' + filter + '|' + found.length + '|' + library.length + '|' + trendingCount}
        refresh={dismissed.list.length}
        onPullRefresh={pull}
        active={props.active}
        header={header}
        hideEmpty={!query && canTrend}
        emptyText={query ? 'Nothing found for “' + query + '” in ' + tabName.toLowerCase() + '.' : 'Type at least two letters to search.'}
      />
    </ScreenFrame>
  )
}
