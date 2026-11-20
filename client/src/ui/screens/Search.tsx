// Title search across all libraries.

import { useEffect, useRef, useState } from 'preact/hooks'
import type { MediaItem, Page } from '../../api/types'
import { isTizen } from '../../platform'
import { ScreenFrame, useApp } from '../app'
import { CardContent, TextField, TopBar, VirtualGrid } from '../components'

const DEBOUNCE_MS = 400
const MIN_CHARS = 2

export function Search(props: { active: boolean }) {
  const { api, nav, openActions } = useApp()
  const [text, setText] = useState('')
  const [query, setQuery] = useState('')
  // One request per query; the grid pages through the result in memory.
  const cache = useRef<{ q: string; p: Promise<MediaItem[]> } | null>(null)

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
    <div class="grid-header under-topbar" data-search>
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

  return (
    <ScreenFrame active={props.active} class="ui">
      <TopBar current="search" />
      <VirtualGrid
        fetchPage={fetchPage}
        variant="poster"
        renderItem={(item: MediaItem) => <CardContent item={item} variant="poster" />}
        onSelect={nav.open}
        onMenu={(item) => openActions({ item })}
        resetKey={query}
        active={props.active}
        header={header}
        emptyText={query ? 'Nothing found for “' + query + '”.' : 'Type at least two letters to search.'}
      />
    </ScreenFrame>
  )
}
