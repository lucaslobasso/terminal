// One library as a poster grid with its sort order. (Its default audio and subtitle languages
// moved to Settings.)

import { useState } from 'preact/hooks'
import type { MediaItem, SortKey } from '../../api/types'
import { ScreenFrame, useApp } from '../app'
import { Button, CardContent, VirtualGrid, useReactivated } from '../components'

const SORTS: { key: SortKey; label: string }[] = [
  { key: 'name', label: 'A–Z' },
  { key: 'added', label: 'Recently added' },
  { key: 'year', label: 'Year' },
]

export function LibraryScreen(props: { active: boolean; id: string; title: string }) {
  const { api, libraries, nav, openActions } = useApp()
  const [sort, setSort] = useState<SortKey>('name')
  const [refresh, setRefresh] = useState(0)
  const reload = () => setRefresh((n) => n + 1)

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
    </div>
  )

  return (
    <ScreenFrame active={props.active} class="ui">
      <VirtualGrid
        fetchPage={(start, limit) => api.libraryItems(props.id, start, limit, sort)}
        variant="poster"
        renderItem={(item: MediaItem) => <CardContent item={item} variant="poster" />}
        onSelect={nav.open}
        onMenu={(item) => openActions({ item, onDone: reload })}
        resetKey={props.id + '|' + sort}
        refresh={refresh}
        active={props.active}
        header={header}
        emptyText="This library is empty."
        autoFocus
      />
    </ScreenFrame>
  )
}
