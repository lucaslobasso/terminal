// One library as a poster grid with its sort order (default: recently added). Its default audio and
// subtitle languages live in Settings. No Shows / Anime filter: the user removed it.

import { useEffect, useRef, useState } from 'preact/hooks'
import type { LibraryScan } from '../../api/companion'
import type { MediaItem, SortKey } from '../../api/types'
import { ScreenFrame, useApp } from '../app'
import { Button, CardContent, VirtualGrid, errorText, useReactivated } from '../components'

const SORTS: { key: SortKey; label: string }[] = [
  { key: 'added', label: 'Recently added' },
  { key: 'name', label: 'A–Z' },
  { key: 'released', label: 'Release date' },
  { key: 'rating', label: 'Rating' },
]

export function LibraryScreen(props: { active: boolean; id: string; title: string }) {
  const { api, extras, features, libraries, nav, openActions, toast } = useApp()
  const [sort, setSort] = useState<SortKey>('added')
  const [refresh, setRefresh] = useState(0)
  const reload = () => { setRefresh((n) => n + 1) }

  useReactivated(props.active, reload)

  // Admin: rescan the library. `scan` is null when idle; polled every 2 s while the screen is active.
  const admin = features.isAdmin
  const [scan, setScan] = useState<LibraryScan | null>(null)
  const scanning = !!scan
  const wasScanning = useRef(false)
  useEffect(() => {
    if (!admin || !props.active) return
    let live = true
    let timer = 0
    const tick = () => {
      extras.libraryScan().then((r) => {
        if (!live) return
        if (r.running) {
          setScan(r)
          wasScanning.current = true
          timer = window.setTimeout(tick, 2000)
        } else {
          setScan(null)
          if (wasScanning.current) { wasScanning.current = false; reload(); toast('Library refreshed') }
        }
      }, (e) => {
        if (!live) return
        setScan(null)
        wasScanning.current = false
        toast(errorText(e))
      })
    }
    // One look on entering (a scan started elsewhere); polling goes on only while one runs.
    if (scanning) timer = window.setTimeout(tick, 2000)
    else tick()
    return () => { live = false; window.clearTimeout(timer) }
  }, [admin, props.active, scanning, props.id])
  const startScan = () => {
    if (scanning) return
    extras.refreshLibrary().then((r) => {
      wasScanning.current = true
      setScan(r.running ? r : { running: true, progress: null })
      toast('Scanning library…')
    }, (e) => toast(errorText(e)))
  }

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
        {admin ? (
          <Button class="btn-sm btn-chip toolbar-end" icon="refresh" onClick={startScan}>
            {scan ? (scan.progress == null ? 'Scanning…' : 'Scanning ' + Math.round(scan.progress) + '%') : 'Refresh'}
          </Button>
        ) : null}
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
