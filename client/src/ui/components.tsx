// Shared building blocks of the browse screens.

import { useEffect, useRef, useState } from 'preact/hooks'
import type { ComponentChildren, VNode } from 'preact'
import type { ImageRef, MediaItem, Page } from '../api/types'
import { IME_CANCEL, IME_DONE } from '../platform'
import { useApp } from './app'
import { focusEl, focusKey, focused, move } from './focus'

// ---- data -----------------------------------------------------------------------------

export interface AsyncState<T> {
  data: T | undefined
  error: Error | undefined
  loading: boolean
  /** Runs the request again, keeping the current data on screen meanwhile. */
  reload(): void
}

function toError(e: unknown): Error {
  return e instanceof Error ? e : new Error(String(e))
}

/** Runs `fn` whenever `deps` change; results of superseded runs are dropped. */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]): AsyncState<T> {
  const [state, setState] = useState<{ data?: T; error?: Error; loading: boolean }>({ loading: true })
  const fnRef = useRef(fn)
  fnRef.current = fn
  const gen = useRef(0)

  const run = (clear: boolean) => {
    const g = ++gen.current
    setState((s) => ({ data: clear ? undefined : s.data, loading: true }))
    fnRef.current().then(
      (data) => { if (g === gen.current) setState({ data, loading: false }) },
      (e) => { if (g === gen.current) setState((s) => ({ data: s.data, error: toError(e), loading: false })) },
    )
  }

  useEffect(() => {
    run(true)
  }, deps)
  useEffect(() => () => { gen.current++ }, [])

  return { data: state.data, error: state.error, loading: state.loading, reload: () => run(false) }
}

/** Calls `fn` each time `active` turns true again after having been false. */
export function useReactivated(active: boolean, fn: () => void): void {
  const was = useRef(active)
  useEffect(() => {
    if (active && !was.current) fn()
    was.current = active
  }, [active])
}

// ---- formatting -----------------------------------------------------------------------

export const IMAGE_WIDTH = { poster: 240, thumb: 480, backdrop: 1280 }

export function joinDot(parts: (string | undefined | null | false)[]): string {
  return parts.filter((p) => !!p).join(' · ')
}

/** "S1 · E3" style parts of an episode number. */
export function episodeParts(it: MediaItem): string[] {
  const out: string[] = []
  if (it.seasonNumber != null) out.push('S' + it.seasonNumber)
  if (it.episodeNumber != null) out.push('E' + it.episodeNumber)
  return out
}

/** 12:34 or 1:02:03. */
export function clock(ms: number): string {
  const total = Math.floor(ms / 1000)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const pad = (n: number) => (n < 10 ? '0' : '') + n
  return h ? h + ':' + pad(m) + ':' + pad(s) : m + ':' + pad(s)
}

/** 1 h 52 min. */
export function runtime(ms: number): string {
  const min = Math.round(ms / 60000)
  if (min < 60) return min + ' min'
  return Math.floor(min / 60) + ' h' + (min % 60 ? ' ' + (min % 60) + ' min' : '')
}

// ---- small pieces ---------------------------------------------------------------------

export function Button(props: {
  onClick: () => void
  children: ComponentChildren
  primary?: boolean
  first?: boolean
  fk?: string
  class?: string
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      class={'btn' + (props.primary ? ' btn-primary' : '') + (props.class ? ' ' + props.class : '')}
      data-f=""
      data-fk={props.fk}
      data-f-first={props.first ? '' : undefined}
      tabIndex={-1}
      // Not the `disabled` attribute: the browser would take the focus away from the button.
      aria-disabled={props.disabled ? 'true' : undefined}
      onClick={() => { if (!props.disabled) props.onClick() }}
    >
      {props.children}
    </button>
  )
}

export function Spinner() {
  return <div class="spinner-wrap"><div class="spinner" /></div>
}

export function Message(props: { text: string; onRetry?: () => void; first?: boolean }) {
  return (
    <div class="message">
      <p>{props.text}</p>
      {props.onRetry ? <Button onClick={props.onRetry} first={props.first}>Retry</Button> : null}
    </div>
  )
}

/**
 * TV-friendly text input. Arrowing onto the field only highlights it; Enter (or a click)
 * starts editing. Focusing the input right away would pop up the TV's on-screen keyboard.
 */
export function TextField(props: {
  value: string
  onInput: (v: string) => void
  onSubmit?: () => void
  placeholder?: string
  type?: 'text' | 'password'
  first?: boolean
  /** On the web, start in the input (no on-screen keyboard to worry about). */
  autoFocus?: boolean
}) {
  const wrap = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (props.autoFocus && input.current) input.current.focus()
  }, [])

  const leave = () => {
    if (input.current) input.current.blur()
    focusEl(wrap.current)
  }

  const onKeyDown = (e: KeyboardEvent) => {
    const k = e.keyCode
    if (k === 13 || k === IME_DONE) {
      e.stopPropagation()
      e.preventDefault()
      leave()
      if (props.onSubmit) props.onSubmit()
    } else if (k === 27 || k === IME_CANCEL || k === 10009) {
      e.stopPropagation()
      e.preventDefault()
      leave()
    } else if (k === 38 || k === 40) {
      e.stopPropagation()
      e.preventDefault()
      leave()
      move(k === 38 ? 'up' : 'down')
    }
  }

  const attrs = {
    ref: input,
    tabIndex: -1,
    value: props.value,
    placeholder: props.placeholder,
    autoComplete: 'off',
    autoCapitalize: 'off' as const,
    spellcheck: false,
    onInput: (e: Event) => props.onInput((e.currentTarget as HTMLInputElement).value),
    onKeyDown,
  }

  return (
    <div
      ref={wrap}
      class="field"
      data-f=""
      data-f-first={props.first ? '' : undefined}
      tabIndex={-1}
      onClick={() => { if (input.current && document.activeElement !== input.current) input.current.focus() }}
    >
      {props.type === 'password'
        ? <input type="password" {...attrs} />
        : <input type="text" {...attrs} />}
    </div>
  )
}

// ---- cards ----------------------------------------------------------------------------

export type CardVariant = 'poster' | 'thumb'

function cardImage(item: MediaItem, variant: CardVariant): ImageRef | undefined {
  return variant === 'poster' ? item.poster : item.thumb || item.backdrop
}

function cardText(item: MediaItem, variant: CardVariant): [string, string] {
  if (item.kind === 'episode') {
    if (variant === 'thumb') return [item.seriesTitle || item.title, joinDot(episodeParts(item).concat([item.title]))]
    return [item.title, joinDot([item.seriesTitle].concat(episodeParts(item)))]
  }
  return [item.title, item.year ? String(item.year) : '']
}

const TICK = (
  <svg viewBox="0 0 24 24" width="100%" height="100%" aria-hidden="true">
    <path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" />
  </svg>
)

/** The visual part of a card, without focus handling (VirtualGrid supplies the wrapper). */
export function CardContent(props: { item: MediaItem; variant: CardVariant; title?: string; subtitle?: string }) {
  const { api } = useApp()
  const { item, variant } = props
  const [badSrc, setBadSrc] = useState('')
  const ref = cardImage(item, variant)
  const src = ref ? api.imageUrl(ref, IMAGE_WIDTH[variant]) : ''
  const text = cardText(item, variant)
  const title = props.title != null ? props.title : text[0]
  const subtitle = props.subtitle != null ? props.subtitle : text[1]
  const unplayed = item.kind === 'series' && !item.played && item.unplayedCount ? item.unplayedCount : 0

  return (
    <div class="card-inner">
      <div class={'card-box card-box-' + variant}>
        {src && src !== badSrc
          ? <img class="card-img" src={src} alt="" onError={() => setBadSrc(src)} />
          : <div class="card-fallback">{title}</div>}
        {unplayed ? <div class="card-badge">{unplayed > 99 ? '99+' : unplayed}</div> : null}
        {item.played && !unplayed ? <div class="card-tick">{TICK}</div> : null}
        {item.progress && item.progress > 0 && !item.played
          ? <div class="card-progress"><div style={{ width: Math.min(100, item.progress * 100) + '%' }} /></div>
          : null}
      </div>
      <div class="card-meta">
        <div class="card-title">{title}</div>
        <div class="card-sub">{subtitle}</div>
      </div>
    </div>
  )
}

export function Card(props: {
  item: MediaItem
  variant: CardVariant
  onSelect: (item: MediaItem) => void
  fk?: string
  first?: boolean
  title?: string
  subtitle?: string
}) {
  return (
    <div
      class={'card card-' + props.variant}
      data-f=""
      data-fk={props.fk}
      data-f-first={props.first ? '' : undefined}
      tabIndex={-1}
      onClick={() => props.onSelect(props.item)}
    >
      <CardContent item={props.item} variant={props.variant} title={props.title} subtitle={props.subtitle} />
    </div>
  )
}

function PlaceholderContent(props: { variant: CardVariant }) {
  return (
    <div class="card-inner card-placeholder">
      <div class={'card-box card-box-' + props.variant} />
      <div class="card-meta">
        <div class="card-bar" />
        <div class="card-bar card-bar-short" />
      </div>
    </div>
  )
}

export function Row(props: { title: string; children: ComponentChildren }) {
  return (
    <section class="row">
      <h2 class="row-title">{props.title}</h2>
      <div class="row-scroll" data-hscroll="">
        <div class="row-track">{props.children}</div>
      </div>
    </section>
  )
}

// ---- top bar --------------------------------------------------------------------------

/** `current` is 'home', 'search' or a library id. */
export function TopBar(props: { current: string }) {
  const { api, nav, libraries, signOut } = useApp()
  const tab = (key: string, label: string, go: () => void) => (
    <button
      type="button"
      key={key}
      class={'tab' + (props.current === key ? ' tab-current' : '')}
      data-f=""
      tabIndex={-1}
      onClick={go}
    >
      {label}
    </button>
  )
  return (
    <header class="topbar">
      <div class="brand">Reel</div>
      <nav class="tabs" data-hscroll="">
        {tab('home', 'Home', () => nav.tab({ name: 'home' }))}
        {libraries.map((l) => tab(l.id, l.title, () => nav.tab({ name: 'library', id: l.id, title: l.title })))}
        {tab('search', 'Search', () => nav.tab({ name: 'search' }))}
      </nav>
      <button type="button" class="user" data-f="" tabIndex={-1} onClick={signOut}>
        <span class="user-name">{api.userName}</span>
        <span class="user-action">Switch user</span>
      </button>
    </header>
  )
}

// ---- virtual grid ---------------------------------------------------------------------

const PAGE = 60
const OVERSCAN_ROWS = 2
/** Card sizes in rem; must agree with styles.css (.card-meta height plus its margin). */
const MIN_WIDTH_REM = { poster: 11.5, thumb: 20 }
const COL_GAP_REM = 1.5
const ROW_GAP_REM = 1.6
const META_REM = 3.7

interface Layout {
  cols: number
  cellW: number
  rowH: number
  gap: number
}

function remPx(): number {
  return parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
}

/**
 * A vertically scrolling grid that only keeps the rows near the viewport in the DOM, so a
 * library of thousands of items stays smooth on a TV. Items load in pages as they come
 * into view; cells not loaded yet are focusable placeholders, so the remote never gets
 * stuck. The grid itself is the page's scroll container and renders `header` above the
 * cells.
 */
export function VirtualGrid(props: {
  fetchPage: (start: number, limit: number) => Promise<Page<MediaItem>>
  variant: CardVariant
  /** Visual content of a loaded cell; normally a CardContent. */
  renderItem: (item: MediaItem, index: number) => VNode
  onSelect: (item: MediaItem, index: number) => void
  /** Changing it drops all data and scrolls back to the top. */
  resetKey: string
  /** Changing it reloads the visible pages in place (e.g. watched state after playback). */
  refresh?: number
  active: boolean
  header?: ComponentChildren
  emptyText?: string
  /** Move focus to the first cell when the first page arrives. */
  autoFocus?: boolean
}) {
  const scroller = useRef<HTMLDivElement>(null)
  const spacer = useRef<HTMLDivElement>(null)
  const fetchRef = useRef(props.fetchPage)
  fetchRef.current = props.fetchPage

  const items = useRef<(MediaItem | undefined)[]>([])
  const pages = useRef<{ [page: number]: boolean }>({})
  const gen = useRef(0)
  const didAutoFocus = useRef(false)
  const [total, setTotal] = useState<number | null>(null)
  const [error, setError] = useState<Error | null>(null)
  const [, setVersion] = useState(0)
  const [layout, setLayout] = useState<Layout>({ cols: 1, cellW: 0, rowH: 1, gap: 0 })
  const [range, setRange] = useState({ first: 0, last: -1 })
  const layoutRef = useRef(layout)
  layoutRef.current = layout
  const totalRef = useRef(total)
  totalRef.current = total

  const loadPage = (p: number) => {
    if (pages.current[p]) return
    pages.current[p] = true
    const g = gen.current
    fetchRef.current(p * PAGE, PAGE).then(
      (page) => {
        if (g !== gen.current) return
        const arr = items.current
        for (let i = 0; i < page.items.length; i++) arr[p * PAGE + i] = page.items[i]
        if (totalRef.current !== page.total) {
          totalRef.current = page.total
          setTotal(page.total)
        }
        setError(null)
        setVersion((v) => v + 1)
      },
      (e) => {
        if (g !== gen.current) return
        delete pages.current[p]
        if (totalRef.current === null) setError(toError(e))
      },
    )
  }

  const measure = () => {
    const el = spacer.current
    if (!el || !el.clientWidth) return
    const rem = remPx()
    const gap = COL_GAP_REM * rem
    const w = el.clientWidth
    const cols = Math.max(1, Math.floor((w + gap) / (MIN_WIDTH_REM[props.variant] * rem + gap)))
    const cellW = (w - gap * (cols - 1)) / cols
    const boxH = props.variant === 'poster' ? cellW * 1.5 : cellW * 9 / 16
    const rowH = boxH + (META_REM + ROW_GAP_REM) * rem
    const l = layoutRef.current
    if (l.cols !== cols || Math.abs(l.cellW - cellW) > 0.5 || Math.abs(l.rowH - rowH) > 0.5) {
      // Update the ref right away so updateRange below already uses the new layout.
      layoutRef.current = { cols, cellW, rowH, gap }
      setLayout(layoutRef.current)
    }
  }

  const updateRange = () => {
    const sc = scroller.current
    const sp = spacer.current
    const t = totalRef.current
    const l = layoutRef.current
    if (!sc || !sp || !t || !l.cellW) return
    const rows = Math.ceil(t / l.cols)
    const y = sc.scrollTop - sp.offsetTop
    const first = Math.max(0, Math.floor(y / l.rowH) - OVERSCAN_ROWS)
    const last = Math.min(rows - 1, Math.floor((y + sc.clientHeight) / l.rowH) + OVERSCAN_ROWS)
    setRange((r) => (r.first === first && r.last === last ? r : { first, last }))
  }

  // Start over whenever the content changes.
  useEffect(() => {
    gen.current++
    items.current = []
    pages.current = {}
    totalRef.current = null
    setTotal(null)
    setError(null)
    setRange({ first: 0, last: -1 })
    if (scroller.current) scroller.current.scrollTop = 0
    loadPage(0)
  }, [props.resetKey])

  // Reload in place: forget which pages are loaded but keep showing the old items.
  const firstRefresh = useRef(true)
  useEffect(() => {
    if (firstRefresh.current) {
      firstRefresh.current = false
      return
    }
    pages.current = {}
    setVersion((v) => v + 1)
  }, [props.refresh])

  useEffect(() => {
    let frame = 0
    const onScroll = () => {
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        updateRange()
      })
    }
    const onResize = () => {
      measure()
      onScroll()
    }
    const sc = scroller.current
    if (sc) sc.addEventListener('scroll', onScroll)
    window.addEventListener('resize', onResize)
    return () => {
      if (sc) sc.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onResize)
      if (frame) cancelAnimationFrame(frame)
    }
  }, [])

  // The header can change height (e.g. text arriving), so measure after every render; it
  // only causes another render when something actually changed.
  useEffect(() => {
    measure()
    updateRange()
  })

  // Ask for the pages that cover the rows in view.
  useEffect(() => {
    if (!total) return
    const from = range.first * layout.cols
    const to = Math.min(total, (range.last + 1) * layout.cols) - 1
    for (let p = Math.floor(from / PAGE); p <= Math.floor(to / PAGE); p++) loadPage(p)
  })

  // Runs once the first cells are in the DOM.
  useEffect(() => {
    if (!props.autoFocus || didAutoFocus.current || !props.active || !total || range.last < 0) return
    didAutoFocus.current = true
    const f = focused()
    if (!(f && spacer.current && spacer.current.contains(f))) focusKey('0')
  }, [props.active, total, range.last])

  const cells: VNode[] = []
  if (total) {
    const { cols, cellW, rowH, gap } = layout
    const from = range.first * cols
    const to = Math.min(total, (range.last + 1) * cols)
    for (let i = from; i < to; i++) {
      const item = items.current[i]
      const row = Math.floor(i / cols)
      const col = i % cols
      cells.push(
        <div
          key={i}
          class={'card card-' + props.variant + ' vg-cell'}
          style={{ left: col * (cellW + gap) + 'px', top: row * rowH + 'px', width: cellW + 'px' }}
          data-f=""
          data-fk={String(i)}
          tabIndex={-1}
          onClick={() => {
            const it = items.current[i]
            if (it) props.onSelect(it, i)
          }}
        >
          {item ? props.renderItem(item, i) : <PlaceholderContent variant={props.variant} />}
        </div>,
      )
    }
  }

  const rows = total ? Math.ceil(total / layout.cols) : 0
  let status: VNode | null = null
  if (total === null) {
    status = error
      ? <Message text={error.message} onRetry={() => { setError(null); loadPage(0) }} />
      : <Spinner />
  } else if (total === 0) {
    status = <Message text={props.emptyText || 'Nothing here yet'} />
  }

  return (
    <div ref={scroller} class="vg" data-vscroll="">
      {props.header}
      <div class="vg-body">
        <div ref={spacer} class="vg-spacer" style={{ height: rows * layout.rowH + 'px' }}>
          {cells}
        </div>
        {status}
      </div>
    </div>
  )
}
