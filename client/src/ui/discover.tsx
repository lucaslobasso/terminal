// "Add to library" cards and rows (Search): a poster from TMDB with a state badge, and the
// hooks that add, cancel and open them. Pressing a card opens the detail page (the library's
// own page when it is already there); the long-press menu adds or cancels in one step.

import { useEffect, useRef, useState } from 'preact/hooks'
import type { ComponentChildren } from 'preact'
import type { DiscoverItem, DiscoverState, DismissReason, Progress, SeasonChoice } from '../api/companion'
import { useApp, useKeys } from './app'
import { Button, Row, errorText, useMenuEvent } from './components'
import { CardTags, streamingConfirmText } from './card-tags'
import { badgeLabel, discoverKey, openTarget, shownState } from './discover-state'
import { neighborOf, useDismissed } from './dismissed'
import { focusEl, focusFirst, popScope, pushScope } from './focus'
import { Icon } from './transit/src/Icon'
import type { IconName } from './transit/src/Icon'

function stateClass(state: DiscoverState): string {
  return state === 'available' ? 'badge-success' : state === 'downloading' ? 'badge-accent' : 'badge-scrim'
}

function stateIcon(state: DiscoverState): IconName | null {
  return state === 'available' ? 'check' : state === 'none' ? 'plus' : null
}

/**
 * The inside of an Add to library card (poster, badge, tags, progress, title), without focus handling.
 * `tags` go after the rating tag (e.g. Auto); `sub` replaces the "Movie · 2026" line.
 */
export function DiscoverCardContent(props: {
  item: DiscoverItem
  state: DiscoverState
  progress: Progress | null
  tags?: ComponentChildren
  sub?: string
}) {
  const { item, state, progress } = props
  const [bad, setBad] = useState(false)
  const src = item.posterUrl && !bad ? item.posterUrl : ''
  const icon = stateIcon(state)
  const percent = state === 'downloading' && progress && progress.percent != null ? Math.max(0, Math.min(100, progress.percent)) : null
  return (
    <div class="card-inner">
      <div class="card-box card-box-poster">
        {src
          ? <img class="card-img" src={src} alt="" onError={() => setBad(true)} />
          : <div class="card-fallback">{item.title}</div>}
        {percent != null ? <div class="card-shade" /> : null}
        {state !== 'none' ? (
          <div class={'card-badge badge ' + stateClass(state)}>
            {icon ? <Icon name={icon} /> : null}
            {badgeLabel(state, progress)}
          </div>
        ) : null /* No "Add" mark on posters: it looked like a button and wasn't one. Add lives on the detail page. */}
        <CardTags rating={item.letterboxdRating} tmdbRating={item.tmdbRating} raised={percent != null}>{props.tags}</CardTags>
        {percent != null ? <div class="card-progress progress"><div class="progress-fill" style={{ width: percent + '%' }} /></div> : null}
      </div>
      <div class="card-meta">
        <div class="card-title">{item.title}</div>
        <div class="card-sub">{props.sub != null ? props.sub : (item.kind === 'series' ? (item.anime ? 'Anime' : 'Show') : 'Movie') + (item.year ? ' · ' + item.year : '')}</div>
      </div>
    </div>
  )
}

export function DiscoverCard(props: {
  item: DiscoverItem
  state: DiscoverState
  progress: Progress | null
  onSelect: (item: DiscoverItem) => void
  onMenu?: (item: DiscoverItem) => void
  first?: boolean
}) {
  const { item } = props
  const ref = useRef<HTMLDivElement>(null)
  const onMenu = props.onMenu
  useMenuEvent(ref, onMenu ? () => onMenu(item) : undefined)
  return (
    <div
      ref={ref}
      class="card card-poster"
      data-f=""
      data-f-first={props.first ? '' : undefined}
      data-menu={onMenu ? '' : undefined}
      tabIndex={-1}
      onClick={() => props.onSelect(item)}
    >
      <DiscoverCardContent item={item} state={props.state} progress={props.progress} />
    </div>
  )
}

interface Override {
  state: DiscoverState
  progress: Progress | null
}

const SEARCHING: Progress = {
  status: 'searching', percent: null, etaSeconds: null, sizeBytes: null, leftBytes: null, message: null, episodes: null,
}

/**
 * Card state with optimistic adds and cancels. `resetKey` forgets local changes when the list
 * changes; `live` is the freshest list of running downloads (Search polls it), which wins over
 * what a card was loaded with.
 */
export function useAdd(resetKey: string, live: DiscoverItem[] = []) {
  const { extras, toast, confirm } = useApp()
  const [over, setOver] = useState<{ [key: string]: Override }>({})
  const flight = useRef<{ [key: string]: boolean }>({})
  useEffect(() => { setOver({}) }, [resetKey])

  const set = (key: string, o: Override | undefined) => setOver((m) => {
    const n = Object.assign({}, m)
    if (o === undefined) delete n[key]
    else n[key] = o
    return n
  })

  const liveBy: { [key: string]: DiscoverItem } = {}
  for (const l of live) liveBy[discoverKey(l)] = l

  const stateOf = (item: DiscoverItem): DiscoverState => {
    const key = discoverKey(item)
    const o = over[key]
    if (o) return shownState(item.state, o.state)
    return liveBy[key] ? 'downloading' : item.state
  }

  const progressOf = (item: DiscoverItem): Progress | null => {
    const key = discoverKey(item)
    const o = over[key]
    if (o && o.state !== 'downloading') return null
    if (liveBy[key]) return liveBy[key].progress
    return o ? o.progress : item.progress
  }

  /** Adds the item; one already on a streaming service of the user asks "add anyway?" first. */
  const add = (item: DiscoverItem, done?: (state: DiscoverState) => void, choice?: SeasonChoice, confirmed?: boolean) => {
    const key = discoverKey(item)
    if (flight.current[key]) return
    const state = stateOf(item)
    if (state === 'available') { toast('Already in your library'); return }
    if (state === 'downloading') { toast('Already downloading'); return }
    if (!confirmed && item.streamingOn && item.streamingOn.length) {
      confirm({
        title: item.title, text: streamingConfirmText(item.streamingOn), confirmLabel: 'Add anyway',
        onConfirm: () => add(item, done, choice, true),
      })
      return
    }
    flight.current[key] = true
    const before = over[key]
    set(key, { state: 'downloading', progress: SEARCHING })
    extras.request(item, choice).then(
      (r) => {
        flight.current[key] = false
        set(key, { state: r.state, progress: r.state === 'downloading' ? SEARCHING : null })
        toast(r.message || 'Added ' + r.title)
        if (done) done(r.state)
      },
      (e) => {
        flight.current[key] = false
        set(key, before)
        toast(errorText(e))
      },
    )
  }

  const cancel = (item: DiscoverItem, done?: () => void) => {
    const key = discoverKey(item)
    if (flight.current[key]) return
    flight.current[key] = true
    extras.cancelRequest(item).then(
      (r) => {
        flight.current[key] = false
        set(key, { state: 'none', progress: null })
        toast(r.message || 'Cancelled ' + r.title)
        if (done) done()
      },
      (e) => {
        flight.current[key] = false
        toast(errorText(e))
      },
    )
  }

  return { stateOf, progressOf, add, cancel }
}

/** The item as a card currently shows it, for pages opened from it. */
export function shown(item: DiscoverItem, state: DiscoverState, progress: Progress | null): DiscoverItem {
  return Object.assign({}, item, { state, progress: state === 'downloading' ? progress : null })
}

/**
 * Opens a card: the library page for a title that is in the library (found by its ids; when
 * the media server has not scanned it yet, the discover page), else the discover page.
 */
export function useOpenDiscover() {
  const { api, nav } = useApp()
  return (item: DiscoverItem, pickSeasons?: boolean) => {
    const page = () => nav.push({ name: 'discover', item, pickSeasons })
    if (openTarget(item.state) !== 'library') { page(); return }
    api.findByProviderIds(item.kind, { tmdb: item.tmdbId, tvdb: item.tvdbId }, item.title).then(
      (m) => { if (m) nav.open(m); else page() },
      page,
    )
  }
}

export interface DiscoverMenuRequest {
  item: DiscoverItem
  state: DiscoverState
  onAdd: () => void
  onCancel: () => void
  onOpen: () => void
  /** Series: open the page with the season picker. */
  onChoose?: () => void
  /** Watched it / Not interested: hides the title from the trending rows. */
  onDismiss?: (reason: DismissReason) => void
  /** False hides Add, Choose seasons and Cancel (the signed-in user is not an administrator). */
  canAdd?: boolean
}

/** The long-press menu of a card: add or cancel in one step, or open its page. */
export function DiscoverSheet(props: { req: DiscoverMenuRequest; onClose: () => void }) {
  const { req } = props
  const layer = useRef<HTMLDivElement>(null)
  const opener = useRef<HTMLElement | null>(document.activeElement as HTMLElement | null)
  const [confirm, setConfirm] = useState(false)

  useEffect(() => {
    const el = layer.current
    if (!el) return
    pushScope(el)
    focusFirst()
    return () => {
      popScope(el)
      const o = opener.current
      if (!(o && document.body.contains(o) && o.offsetWidth > 0 && focusEl(o))) focusFirst()
    }
  }, [])
  useEffect(() => { focusFirst() }, [confirm])

  useKeys((a) => {
    if (a !== 'back' && a !== 'menu') return false
    if (confirm) setConfirm(false)
    else props.onClose()
    return true
  }, true)

  const entries: { key: string; icon: IconName; label: string; run: () => void; danger?: boolean }[] = []
  if (req.state === 'none' && req.canAdd !== false) entries.push({ key: 'add', icon: 'plus', label: 'Add to library', run: () => { props.onClose(); req.onAdd() } })
  if (req.state === 'none' && req.canAdd !== false && req.item.kind === 'series' && req.onChoose) {
    const choose = req.onChoose
    entries.push({ key: 'seasons', icon: 'list-view', label: 'Choose seasons…', run: () => { props.onClose(); choose() } })
  }
  if (req.state === 'downloading' && req.canAdd !== false) entries.push({ key: 'cancel', icon: 'close', label: 'Cancel download', danger: true, run: () => setConfirm(true) })
  const onDismiss = req.onDismiss
  const dismiss = (reason: DismissReason) => () => {
    // The card leaves its row: give the focus to the next card instead.
    const n = neighborOf(opener.current)
    if (n) opener.current = n
    props.onClose()
    if (onDismiss) onDismiss(reason)
  }
  entries.push({
    key: 'open', icon: req.state === 'available' ? 'play' : 'info',
    label: req.state === 'available' ? 'Open in library' : 'Details', run: () => { props.onClose(); req.onOpen() },
  })
  if (onDismiss && req.item.tmdbId != null && req.state !== 'available') {
    entries.push({ key: 'watched', icon: 'check-circle', label: 'Watched it', run: dismiss('watched') })
    entries.push({ key: 'not_interested', icon: 'eye-off', label: 'Not interested', run: dismiss('not_interested') })
  }

  if (confirm) {
    return (
      <div class="sheet-layer" ref={layer}>
        <div class="sheet-backdrop dialog-backdrop" />
        <div class="dialog dialog-danger" role="alertdialog">
          <h2 class="dialog-title">Cancel “{req.item.title}”?</h2>
          <p class="dialog-text">The download is removed from Radarr or Sonarr. Files that were already imported stay in the library.</p>
          <div class="dialog-actions">
            <Button first onClick={() => setConfirm(false)}>Keep downloading</Button>
            <Button class="btn-danger" icon="close" onClick={() => { props.onClose(); req.onCancel() }}>Cancel download</Button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div class="sheet-layer" ref={layer}>
      <div class="sheet-backdrop" onClick={props.onClose} />
      <div class="sheet" role="menu">
        <div class="sheet-grab" />
        <div class="sheet-head">
          <div class="sheet-title">{req.item.title}</div>
          <div class="sheet-sub">{(req.item.kind === 'series' ? 'Show' : 'Movie') + (req.item.year ? ' · ' + req.item.year : '')}</div>
        </div>
        <div class="sheet-body list list-menu">
          {entries.map((e, i) => (
            <div
              key={e.key}
              class={'list-item' + (e.danger ? ' list-item-danger' : '')}
              role="menuitem"
              data-f=""
              data-f-first={i === 0 ? '' : undefined}
              tabIndex={-1}
              onClick={e.run}
            >
              <Icon name={e.icon} />
              <span class="list-main"><span class="list-title">{e.label}</span></span>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

export function DiscoverRow(props: {
  title: string
  items: DiscoverItem[]
  stateOf: (item: DiscoverItem) => DiscoverState
  progressOf: (item: DiscoverItem) => Progress | null
  onSelect: (item: DiscoverItem) => void
  onMenu?: (item: DiscoverItem) => void
  /** Keep titles marked Watched it / Not interested (search results, downloads). */
  showDismissed?: boolean
}) {
  const dismissed = useDismissed()
  const items = props.showDismissed ? props.items : props.items.filter((it) => !dismissed.hidden(it))
  if (!items.length) return null
  return (
    <Row title={props.title}>
      {items.map((it) => (
        <DiscoverCard
          key={discoverKey(it)}
          item={it}
          state={props.stateOf(it)}
          progress={props.progressOf(it)}
          onSelect={props.onSelect}
          onMenu={props.onMenu}
        />
      ))}
    </Row>
  )
}
