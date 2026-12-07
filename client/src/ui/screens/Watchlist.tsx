// Your Letterboxd watchlist as a grid of posters: add one in a press (administrators), see its
// download, open it in the library, and hide titles you do not want. Sorted by when you added
// them or by the Letterboxd rating.

import { useEffect, useRef, useState } from 'preact/hooks'
import type { WatchlistItem } from '../../api/companion'
import { averageText } from '../../api/letterboxd'
import type { WatchlistSort } from '../../api/letterboxd'
import type { Page } from '../../api/types'
import { loadJson, saveJson } from '../../store'
import { ScreenFrame, useApp } from '../app'
import { Button, VirtualGrid, useReactivated } from '../components'
import { DiscoverCardContent, shown, useAdd, useOpenDiscover } from '../discover'
import { useDismissed } from '../dismissed'

const POLL_MS = 10000

export const SORTS: { id: WatchlistSort; label: string }[] = [
  { id: 'added', label: 'Latest added' },
  { id: 'rating', label: 'Letterboxd rating' },
]

function storedSort(): WatchlistSort {
  const v = loadJson<string>('watchlistSort')
  return v === 'rating' ? 'rating' : 'added'
}

/** What the grid says when there is nothing to show. */
export function emptyText(configured: boolean | null, admin: boolean): string {
  if (configured === false) return 'Set your Letterboxd user in Settings to see your watchlist here.'
  return admin ? 'Your Letterboxd watchlist is empty. Sync it from Settings.' : 'Your Letterboxd watchlist is empty.'
}

export function Watchlist(props: { active: boolean }) {
  const { extras, features, nav, openDiscoverMenu } = useApp()
  const [sort, setSortState] = useState<WatchlistSort>(storedSort)
  // Bumped to start over (back on the screen); `refresh` reloads in place (polling, dismissals).
  const [reload, setReload] = useState(0)
  const [tick, setTick] = useState(0)
  const [configured, setConfigured] = useState<boolean | null>(null)
  const [downloading, setDownloading] = useState(false)
  const cache = useRef<{ key: string; p: Promise<WatchlistItem[]> } | null>(null)
  const add = useAdd('watchlist|' + sort + '|' + reload)
  const openDiscover = useOpenDiscover()
  const dismissed = useDismissed()
  const admin = features.isAdmin
  const canAdd = features.request && admin
  const canDismiss = features.trending && admin

  const setSort = (s: WatchlistSort) => {
    setSortState(s)
    saveJson('watchlistSort', s)
  }

  // The whole list comes in one request; the grid pages through it in memory.
  const allItems = (): Promise<WatchlistItem[]> => {
    const key = sort + '|' + reload
    if (!cache.current || cache.current.key !== key) {
      const entry = { key, p: extras.letterboxdWatchlist(sort) }
      entry.p.then((l) => { if (cache.current === entry) setDownloading(l.some((x) => x.state === 'downloading')) }, () => {
        // A failed load must not stick, so Retry asks the server again.
        if (cache.current === entry) cache.current = null
      })
      cache.current = entry
    }
    return cache.current.p
  }

  // An administrator learns whether a user is set, for the empty text.
  useEffect(() => {
    if (!admin) return
    let live = true
    extras.letterboxdStatus().then(
      (s) => { if (live) setConfigured(!!s.settings.letterboxdUser) },
      () => undefined,
    )
    return () => { live = false }
  }, [admin, reload])

  useReactivated(props.active, () => {
    cache.current = null
    setReload((n) => n + 1)
  })

  // Downloads move on the server: ask again every 10 s while this screen is in view.
  useEffect(() => {
    if (!props.active || !downloading) return
    let live = true
    const t = window.setInterval(() => {
      const key = sort + '|' + reload
      extras.letterboxdWatchlist(sort).then(
        (l) => {
          if (!live) return
          cache.current = { key, p: Promise.resolve(l) }
          setDownloading(l.some((x) => x.state === 'downloading'))
          setTick((n) => n + 1)
        },
        () => undefined,
      )
    }, POLL_MS)
    return () => {
      live = false
      window.clearInterval(t)
    }
  }, [props.active, downloading, sort, reload])

  const fetchPage = (start: number, limit: number): Promise<Page<WatchlistItem>> =>
    allItems().then((all) => {
      const list = all.filter((it) => !dismissed.hidden(it))
      return { items: list.slice(start, start + limit), total: list.length }
    })

  const select = (item: WatchlistItem) => {
    if (item.jellyfinId) nav.push({ name: 'detail', id: item.jellyfinId })
    else openDiscover(shown(item, add.stateOf(item), add.progressOf(item)))
  }
  const menu = (item: WatchlistItem) => openDiscoverMenu({
    item, state: add.stateOf(item), canAdd, onAdd: () => add.add(item), onCancel: () => add.cancel(item), onOpen: () => select(item),
    onChoose: () => openDiscover(shown(item, add.stateOf(item), add.progressOf(item)), true),
    onDismiss: canDismiss && !item.jellyfinId ? (reason) => { dismissed.dismiss(item, reason) } : undefined,
  })

  const header = (
    <div class="grid-header">
      <h1 class="page-title">Watchlist</h1>
      <div class="filters" data-hscroll="">
        {SORTS.map((f, i) => (
          <Button key={f.id} first={i === 0} class={'btn-sm btn-chip' + (f.id === sort ? ' is-current' : '')} onClick={() => setSort(f.id)}>
            {f.label}
          </Button>
        ))}
      </div>
    </div>
  )

  return (
    <ScreenFrame active={props.active} class="ui">
      <VirtualGrid<WatchlistItem>
        fetchPage={fetchPage}
        variant="poster"
        renderItem={(it) => {
          const avg = averageText(it.letterboxdRating)
          return (
            <DiscoverCardContent
              item={it}
              state={add.stateOf(it)}
              progress={add.progressOf(it)}
              extra={avg || it.onList ? (
                <div class="card-tags">
                  {avg ? <span class="badge badge-scrim no-liga">{avg}</span> : null}
                  {it.onList ? <span class="badge badge-secondary" title="On your auto-download list">Auto</span> : null}
                </div>
              ) : null}
            />
          )
        }}
        onSelect={select}
        onMenu={menu}
        resetKey={sort + '|' + reload}
        refresh={tick * 100000 + dismissed.list.length}
        active={props.active}
        header={header}
        emptyText={emptyText(configured, admin)}
      />
    </ScreenFrame>
  )
}
