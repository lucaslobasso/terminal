// Admin page: everything Radarr and Sonarr are downloading for requests, with progress. Press a
// card for its page; the long-press menu cancels (with a confirm). Refreshed every 10 s while in view.

import { useEffect, useRef, useState } from 'preact/hooks'
import type { DiscoverItem } from '../../api/companion'
import type { Page } from '../../api/types'
import { ScreenFrame, useApp } from '../app'
import { VirtualGrid, useReactivated } from '../components'
import { DiscoverCardContent, shown, useAdd, useOpenDiscover } from '../discover'
import { queueLine } from '../discover-state'

const POLL_MS = 10000

export function Queue(props: { active: boolean }) {
  const { extras, openDiscoverMenu } = useApp()
  // Bumped to start over (back on the screen); `tick` reloads the visible cells in place (polling).
  const [reload, setReload] = useState(0)
  const [tick, setTick] = useState(0)
  const cache = useRef<{ key: number; p: Promise<DiscoverItem[]> } | null>(null)
  const add = useAdd('queue|' + reload)
  const openDiscover = useOpenDiscover()

  const allItems = (): Promise<DiscoverItem[]> => {
    if (!cache.current || cache.current.key !== reload) {
      const entry = { key: reload, p: extras.downloads() }
      // A failed load must not stick, so Retry asks the server again.
      entry.p.catch(() => { if (cache.current === entry) cache.current = null })
      cache.current = entry
    }
    return cache.current.p
  }

  const refresh = (done?: () => void) => extras.downloads().then(
    (l) => {
      cache.current = { key: reload, p: Promise.resolve(l) }
      setTick((n) => n + 1)
      if (done) done()
    },
    (e) => { console.warn('downloads failed', e) },
  )

  useReactivated(props.active, () => {
    cache.current = null
    setReload((n) => n + 1)
  })

  // Downloads move on the server: ask again every 10 s while this screen is in view.
  useEffect(() => {
    if (!props.active) return
    let live = true
    let timer = 0
    const loop = () => {
      timer = window.setTimeout(() => {
        extras.downloads().then(
          (l) => {
            if (!live) return
            cache.current = { key: reload, p: Promise.resolve(l) }
            setTick((n) => n + 1)
          },
          (e) => { console.warn('downloads failed', e) },
        ).then(() => { if (live) loop() })
      }, POLL_MS)
    }
    loop()
    return () => {
      live = false
      window.clearTimeout(timer)
    }
  }, [props.active, reload])

  const fetchPage = (start: number, limit: number): Promise<Page<DiscoverItem>> =>
    allItems().then((all) => ({ items: all.slice(start, start + limit), total: all.length }))

  const select = (item: DiscoverItem) => openDiscover(shown(item, 'downloading', item.progress))
  const menu = (item: DiscoverItem) => openDiscoverMenu({
    item, state: 'downloading', canAdd: true, onAdd: () => undefined,
    onCancel: () => add.cancel(item, () => { refresh() }), onOpen: () => select(item),
  })

  const header = (
    <div class="grid-header">
      <h1 class="page-title">Queue</h1>
    </div>
  )

  return (
    <ScreenFrame active={props.active} class="ui">
      <VirtualGrid<DiscoverItem>
        fetchPage={fetchPage}
        variant="poster"
        renderItem={(it) => (
          <DiscoverCardContent item={it} state="downloading" progress={it.progress} sub={queueLine(it.progress)} />
        )}
        onSelect={select}
        onMenu={menu}
        resetKey={'queue|' + reload}
        refresh={tick}
        active={props.active}
        header={header}
        autoFocus
        emptyText="Nothing downloading"
      />
    </ScreenFrame>
  )
}
