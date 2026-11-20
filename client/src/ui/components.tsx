// Shared building blocks of the browse screens.

import { useEffect, useRef, useState } from 'preact/hooks'
import type { ComponentChildren, VNode } from 'preact'
import type { ImageRef, MediaItem, Page } from '../api/types'
import { IME_CANCEL, IME_DONE } from '../platform'
import { useApp } from './app'
import { focusEl, focusKey, focused, move } from './focus'
import { Icon } from './icons'
import type { IconName } from './icons'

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

export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

// ---- formatting -----------------------------------------------------------------------

export const IMAGE_WIDTH = { poster: 240, thumb: 480, backdrop: 1600, logo: 600, person: 200 }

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

/** "38 min left", from the resume point. */
export function remaining(it: MediaItem): string {
  if (!it.positionMs || !it.durationMs || it.positionMs >= it.durationMs) return ''
  return runtime(it.durationMs - it.positionMs) + ' left'
}

/** "Ends at 22:41" for something started now, from its resume point. */
export function endsAt(it: MediaItem): string {
  if (!it.durationMs) return ''
  const end = new Date(Date.now() + it.durationMs - (it.positionMs || 0))
  const m = end.getMinutes()
  return 'Ends at ' + end.getHours() + ':' + (m < 10 ? '0' : '') + m
}

// ---- small pieces ---------------------------------------------------------------------

/**
 * The one pill button. `class` adds variants from styles.css: btn-sm, btn-ghost (tabs),
 * btn-chip (seasons), btn-icon (icon only, give it a `label`), btn-danger.
 */
export function Button(props: {
  onClick: () => void
  children?: ComponentChildren
  primary?: boolean
  first?: boolean
  fk?: string
  class?: string
  disabled?: boolean
  icon?: IconName
  /** Accessible name, for icon-only buttons. */
  label?: string
}) {
  return (
    <button
      type="button"
      class={'btn' + (props.primary ? ' btn-primary' : '') + (props.class ? ' ' + props.class : '')}
      data-f=""
      data-fk={props.fk}
      data-f-first={props.first ? '' : undefined}
      tabIndex={-1}
      aria-label={props.label}
      title={props.label}
      // Not the `disabled` attribute: the browser would take the focus away from the button.
      aria-disabled={props.disabled ? 'true' : undefined}
      onClick={() => { if (!props.disabled) props.onClick() }}
    >
      {props.icon ? <Icon name={props.icon} /> : null}
      {props.children}
    </button>
  )
}

export function Spinner() {
  return <div class="spinner-wrap"><div class="spinner" /></div>
}

/**
 * An empty or error state (base.css .empty / .error): icon, title, optional text and actions.
 * `error` paints it in the danger colour. `children` adds more buttons after Retry.
 */
export function Message(props: {
  text: string
  title?: string
  error?: boolean
  icon?: IconName
  onRetry?: () => void
  first?: boolean
  children?: ComponentChildren
}) {
  const icon: IconName = props.icon || (props.error ? 'alert' : 'film')
  const title = props.title || (props.error ? 'Something went wrong' : '')
  return (
    <div class={props.error ? 'error' : 'empty'} role={props.error ? 'alert' : undefined}>
      <Icon name={icon} class="state-icon" />
      {title ? <h2 class="state-title">{title}</h2> : null}
      <p class="state-text">{props.text}</p>
      {props.onRetry || props.children ? (
        <div class="state-actions">
          {props.onRetry ? <Button onClick={props.onRetry} first={props.first} icon="restart">Retry</Button> : null}
          {props.children}
        </div>
      ) : null}
    </div>
  )
}

/** First character of a name for an avatar, safe for emoji and other surrogate pairs. */
export function initial(name: string): string {
  const chars = Array.from((name || '').trim())
  return chars.length ? chars[0].toUpperCase() : '?'
}

/** A short message at the bottom of the screen (shown through AppCtx.toast). */
export function Toast(props: { text: string }) {
  return <div class="toast" role="status"><span class="toast-body">{props.text}</span></div>
}

/**
 * Name of the DOM event that asks an element for its actions. app.tsx sends it to the
 * focused `data-menu` element on a long Enter press or the Tools key, and on right-click.
 */
export const MENU_EVENT = 'terminalmenu'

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
    if (variant === 'thumb') return [item.seriesTitle || item.title, joinDot(episodeParts(item).concat([remaining(item) || item.title]))]
    return [item.title, joinDot([item.seriesTitle].concat(episodeParts(item)))]
  }
  if (variant === 'thumb' && remaining(item)) return [item.title, remaining(item)]
  return [item.title, item.year ? String(item.year) : '']
}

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
  const progress = item.progress && item.progress > 0 && !item.played ? Math.min(100, item.progress * 100) : 0

  return (
    <div class="card-inner">
      <div class={'card-box card-box-' + variant}>
        {src && src !== badSrc
          ? <img class="card-img" src={src} alt="" onError={() => setBadSrc(src)} />
          : <div class="card-fallback">{title}</div>}
        {variant === 'thumb' && progress ? <div class="card-shade" /> : null}
        {unplayed ? <div class="card-badge badge badge-accent">{unplayed > 99 ? '99+' : unplayed}</div> : null}
        {item.played && !unplayed ? <div class="card-badge card-tick badge badge-scrim"><Icon name="check" /></div> : null}
        {progress ? <div class="card-progress progress"><div class="progress-fill" style={{ width: progress + '%' }} /></div> : null}
      </div>
      <div class="card-meta">
        <div class="card-title">{title}</div>
        <div class="card-sub">{subtitle}</div>
      </div>
    </div>
  )
}

/** Calls `fn` when the element receives MENU_EVENT. */
function useMenuEvent(ref: { current: HTMLElement | null }, fn: (() => void) | undefined): void {
  const fnRef = useRef(fn)
  fnRef.current = fn
  const has = !!fn
  useEffect(() => {
    const el = ref.current
    if (!el || !has) return
    const h = () => { if (fnRef.current) fnRef.current() }
    el.addEventListener(MENU_EVENT, h)
    return () => el.removeEventListener(MENU_EVENT, h)
  }, [has])
}

export function Card(props: {
  item: MediaItem
  variant: CardVariant
  onSelect: (item: MediaItem) => void
  /** Opens the item's actions (long press, Tools key, right-click). */
  onMenu?: (item: MediaItem) => void
  fk?: string
  first?: boolean
  title?: string
  subtitle?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const onMenu = props.onMenu
  useMenuEvent(ref, onMenu ? () => onMenu(props.item) : undefined)
  return (
    <div
      ref={ref}
      class={'card card-' + props.variant}
      data-f=""
      data-fk={props.fk}
      data-f-first={props.first ? '' : undefined}
      data-menu={onMenu ? '' : undefined}
      tabIndex={-1}
      onClick={() => props.onSelect(props.item)}
    >
      <CardContent item={props.item} variant={props.variant} title={props.title} subtitle={props.subtitle} />
    </div>
  )
}

/** A round portrait card for cast and crew. Focusable so the row can be browsed. */
export function PersonCard(props: { name: string; role?: string; image?: ImageRef }) {
  const { api } = useApp()
  const [bad, setBad] = useState(false)
  const initials = props.name.split(' ').filter((p) => !!p).slice(0, 2).map(initial).join('')
  return (
    <div class="card card-person" data-f="" tabIndex={-1}>
      <div class="card-box">
        {props.image && !bad
          ? <img class="card-img" src={api.imageUrl(props.image, IMAGE_WIDTH.person)} alt="" onError={() => setBad(true)} />
          : <div class="card-fallback">{initials}</div>}
      </div>
      <div class="card-meta">
        <div class="card-title">{props.name}</div>
        <div class="card-sub">{props.role || ''}</div>
      </div>
    </div>
  )
}

function PlaceholderContent(props: { variant: CardVariant }) {
  return (
    <div class="card-inner card-placeholder">
      <div class={'card-box card-box-' + props.variant + ' skeleton'} />
      <div class="card-meta">
        <div class="skeleton skeleton-line" />
        <div class="skeleton skeleton-line skeleton-line-short" />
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

/** `current` is 'home', 'search', 'settings' or a library id. Floats over the page. */
export function TopBar(props: { current: string }) {
  const { api, nav, libraries } = useApp()
  const ref = useRef<HTMLElement>(null)
  const [solid, setSolid] = useState(false)
  // The page below scrolls under the bar; past the top the bar gets a solid backing.
  useEffect(() => {
    const host = ref.current && ref.current.parentElement
    if (!host) return
    const onScroll = (e: Event) => {
      const t = e.target as HTMLElement
      if (t && t.hasAttribute && t.hasAttribute('data-vscroll')) setSolid(t.scrollTop > 8)
    }
    host.addEventListener('scroll', onScroll, true)
    return () => host.removeEventListener('scroll', onScroll, true)
  }, [])
  const tab = (key: string, label: string, go: () => void) => (
    <Button key={key} class={'btn-sm btn-ghost' + (props.current === key ? ' is-current' : '')} onClick={go}>
      {label}
    </Button>
  )
  return (
    <header class={'topbar' + (solid ? ' is-solid' : '')} ref={ref}>
      <div class="brand">Terminal</div>
      <nav class="tabs" data-hscroll="">
        {tab('home', 'Home', () => nav.tab({ name: 'home' }))}
        {libraries.map((l) => tab(l.id, l.title, () => nav.tab({ name: 'library', id: l.id, title: l.title })))}
      </nav>
      <div class="topbar-end">
        <Button
          class={'btn-sm btn-icon' + (props.current === 'search' ? ' btn-chip is-current' : '')}
          icon="search"
          label="Search"
          onClick={() => nav.tab({ name: 'search' })}
        />
        <Button
          class={'btn-sm btn-icon' + (props.current === 'settings' ? ' btn-chip is-current' : '')}
          icon="gear"
          label="Settings"
          onClick={() => nav.tab({ name: 'settings' })}
        />
        <span class="avatar" title={api.userName}>{api.userName.charAt(0)}</span>
      </div>
    </header>
  )
}

// ---- virtual grid ---------------------------------------------------------------------

const PAGE = 60
const OVERSCAN_ROWS = 2
/** Fallbacks only: the sizes come from the card variables in styles.css (:root). */
const FALLBACK_REM: { [name: string]: number } = {
  '--poster-w': 12, '--thumb-w': 21, '--card-gap': 1.5, '--card-row-gap': 1.8, '--card-meta-h': 3.6,
}

interface Layout {
  cols: number
  cellW: number
  rowH: number
  gap: number
}

function remPx(): number {
  return parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
}

/** A `--name: 12rem` variable from :root, in rem. */
function remVar(style: CSSStyleDeclaration, name: string): number {
  const v = parseFloat(style.getPropertyValue(name))
  return isNaN(v) ? FALLBACK_REM[name] : v
}

/**
 * A vertically scrolling grid that only keeps the rows near the viewport in the DOM, so a
 * library of thousands of items stays smooth on a TV. Items load in pages as they come
 * into view; cells not loaded yet are focusable placeholders, so the remote never gets
 * stuck. The grid itself is the page's scroll container and renders `header` above the
 * cells. Cards have the same size as in rows (the --poster-w / --thumb-w variables).
 */
export function VirtualGrid(props: {
  fetchPage: (start: number, limit: number) => Promise<Page<MediaItem>>
  variant: CardVariant
  /** Visual content of a loaded cell; normally a CardContent. */
  renderItem: (item: MediaItem, index: number) => VNode
  onSelect: (item: MediaItem, index: number) => void
  /** Opens a cell's actions (long press, Tools key, right-click). */
  onMenu?: (item: MediaItem, index: number) => void
  /** Changing it drops all data and scrolls back to the top. */
  resetKey: string
  /** Changing it reloads the visible pages in place (e.g. watched state after playback). */
  refresh?: number
  active: boolean
  header?: ComponentChildren
  /** Rendered below the cells (e.g. more rows on a detail page). */
  footer?: ComponentChildren
  emptyText?: string
  /** Move focus to the first cell when the first page arrives. */
  autoFocus?: boolean
}) {
  const scroller = useRef<HTMLDivElement>(null)
  const spacer = useRef<HTMLDivElement>(null)
  const fetchRef = useRef(props.fetchPage)
  fetchRef.current = props.fetchPage
  const onMenuRef = useRef(props.onMenu)
  onMenuRef.current = props.onMenu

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
    const css = getComputedStyle(document.documentElement)
    // Cards keep their row size; the grid fits as many as the width allows.
    const gap = remVar(css, '--card-gap') * rem
    const w = el.clientWidth
    const cardW = remVar(css, props.variant === 'poster' ? '--poster-w' : '--thumb-w') * rem
    const cols = Math.max(1, Math.floor((w + gap) / (cardW + gap)))
    const cellW = Math.min(cardW, w)
    const boxH = props.variant === 'poster' ? cellW * 1.5 : cellW * 9 / 16
    const rowH = boxH + (remVar(css, '--card-meta-h') + remVar(css, '--card-row-gap')) * rem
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

  // One listener for every cell: the event names the cell through its data-fk.
  useEffect(() => {
    const el = spacer.current
    if (!el) return
    const h = (e: Event) => {
      const cell = (e.target as HTMLElement).closest('[data-fk]') as HTMLElement | null
      const i = cell ? Number(cell.getAttribute('data-fk')) : -1
      const it = i >= 0 ? items.current[i] : undefined
      if (it && onMenuRef.current) onMenuRef.current(it, i)
    }
    el.addEventListener(MENU_EVENT, h)
    return () => el.removeEventListener(MENU_EVENT, h)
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
          data-menu={props.onMenu && item ? '' : undefined}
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
      ? <Message error text={error.message} onRetry={() => { setError(null); loadPage(0) }} />
      : <Spinner />
  } else if (total === 0) {
    status = <Message text={props.emptyText || 'Nothing here yet'} />
  }

  return (
    <div ref={scroller} class={'vg' + (props.footer ? ' vg-with-footer' : '')} data-vscroll="">
      {props.header}
      <div class="vg-body">
        <div ref={spacer} class="vg-spacer" style={{ height: rows * layout.rowH + 'px' }}>
          {cells}
        </div>
        {status}
      </div>
      {props.footer ? <div class="vg-footer">{props.footer}</div> : null}
    </div>
  )
}
