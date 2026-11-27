// One library as a poster grid with its sort order. (Its default audio and subtitle languages
// moved to Settings.) A series library also has Shows / Anime chips (anime is told by metadata).

import { useRef, useState } from 'preact/hooks'
import { SERIES_FILTERS, filterLibrary, isSeriesFilter, pageOf } from '../../api/anime'
import type { KindFilter } from '../../api/anime'
import type { MediaItem, SortKey } from '../../api/types'
import { loadJson, saveJson } from '../../store'
import { ScreenFrame, useApp } from '../app'
import { Button, CardContent, VirtualGrid, useReactivated } from '../components'

const SORTS: { key: SortKey; label: string }[] = [
  { key: 'name', label: 'A–Z' },
  { key: 'added', label: 'Recently added' },
  { key: 'year', label: 'Year' },
]

const FETCH_ALL = 500

function storedFilter(id: string): KindFilter {
  const v = loadJson<string>('libFilter.' + id)
  return isSeriesFilter(v) ? v : 'all'
}

export function LibraryScreen(props: { active: boolean; id: string; title: string }) {
  const { api, libraries, nav, openActions } = useApp()
  const isSeries = libraries.some((l) => l.id === props.id && l.kind === 'series')
  const [filters, setFilters] = useState<Record<string, KindFilter>>({})
  const filter: KindFilter = isSeries ? filters[props.id] || storedFilter(props.id) : 'all'
  const setFilter = (f: KindFilter) => {
    const next: Record<string, KindFilter> = {}
    next[props.id] = f
    setFilters(Object.assign({}, filters, next))
    saveJson('libFilter.' + props.id, f)
  }
  // A filtered view loads the whole library once (the filter needs genres) and pages in memory.
  const all = useRef<{ key: string; p: Promise<MediaItem[]> } | null>(null)
  const allItems = (sort: SortKey): Promise<MediaItem[]> => {
    const key = props.id + '|' + sort
    if (!all.current || all.current.key !== key) {
      const entry = {
        key,
        p: (async () => {
          const out: MediaItem[] = []
          for (;;) {
            const page = await api.libraryItems(props.id, out.length, FETCH_ALL, sort)
            for (const it of page.items) out.push(it)
            if (!page.items.length || out.length >= page.total) return out
          }
        })(),
      }
      entry.p.catch(() => { if (all.current === entry) all.current = null })
      all.current = entry
    }
    return all.current.p
  }
  const [sort, setSort] = useState<SortKey>('name')
  const [refresh, setRefresh] = useState(0)
  const reload = () => { all.current = null; setRefresh((n) => n + 1) }

  useReactivated(props.active, reload)

  const header = (
    <div class="grid-header">
      {libraries.length > 1 ? (
        // Phones: the bar has one "Library" tab, so the libraries are picked here (CSS hides
        // this row where the rail lists them).
        <div class="chips lib-chips">
          {libraries.map((l) => (
            <Button
              key={l.id}
              class={'btn-sm btn-chip' + (l.id === props.id ? ' is-current' : '')}
              onClick={() => nav.tab({ name: 'library', id: l.id, title: l.title })}
            >
              {l.title}
            </Button>
          ))}
        </div>
      ) : null}
      <h1 class="page-title">{props.title}</h1>
      <div class="toolbar">
        {SORTS.map((s) => (
          <Button key={s.key} class={'btn-sm btn-chip' + (s.key === sort ? ' is-current' : '')} onClick={() => setSort(s.key)}>
            {s.label}
          </Button>
        ))}
      </div>
      {isSeries ? (
        <div class="filters" data-hscroll="">
          {SERIES_FILTERS.map((f) => (
            <Button key={f.id} class={'btn-sm btn-chip' + (f.id === filter ? ' is-current' : '')} onClick={() => setFilter(f.id)}>
              {f.label}
            </Button>
          ))}
        </div>
      ) : null}
    </div>
  )

  return (
    <ScreenFrame active={props.active} class="ui">
      <VirtualGrid
        fetchPage={filter === 'all'
          ? (start, limit) => api.libraryItems(props.id, start, limit, sort)
          : async (start, limit) => pageOf(filterLibrary(await allItems(sort), filter), start, limit)}
        variant="poster"
        renderItem={(item: MediaItem) => <CardContent item={item} variant="poster" />}
        onSelect={nav.open}
        onMenu={(item) => openActions({ item, onDone: reload })}
        resetKey={props.id + '|' + sort + '|' + filter}
        refresh={refresh}
        active={props.active}
        header={header}
        emptyText={filter === 'anime' ? 'No anime in ' + props.title : filter === 'shows' ? 'No shows (other than anime) in ' + props.title : 'This library is empty.'}
        autoFocus
      />
    </ScreenFrame>
  )
}
