// App shell: sign-in gate, the shell nav (transit-ui <Nav>: a rail on TV and wide screens, a
// tab bar on phones), the screen stack, and the single place where key presses arrive.

import { createContext } from 'preact'
import { useContext, useEffect, useMemo, useRef, useState } from 'preact/hooks'
import type { ComponentChildren } from 'preact'
import { CompanionExtras, LocalExtras, NO_CAPABILITIES } from '../api/companion'
import type { Capabilities, DiscoverItem, Extras } from '../api/companion'
import { JellyfinAdapter } from '../api/jellyfin'
import { MockApi, MockExtras } from '../api/mock'
import type { ClientInfo } from '../api/jellyfin'
import { browserCaps, tizenCaps } from '../api/profile'
import { configureRemoteLog } from './transit/src/shell/remote-log'
import type { DeviceCaps, Library, MediaApi, MediaItem } from '../api/types'
import { actionFor, deviceName, exitApp, isTizen, registerRemoteKeys, webviewBridge } from '../platform'
import type { Action } from '../platform'
import { deviceId, loadConnection, saveConnection } from '../store'
import type { Connection } from '../store'
import { Toast, MENU_EVENT } from './components'
import { currentScope, ensureFocus, focusEl, focused, move, popScope, pushScope } from './focus'
import { inReach, inShell, isBaseScope, rememberMainFocus } from './transit/src/focus-shell'
import { Nav as ShellNav } from './transit/src/Nav'
import type { NavStatus } from './transit/src/Nav'
import { barOrder, navItems, routeOfTab, tabOf } from './tabs'
// The brand mark (transit-ui app icon glyph), inlined as markup for the rail.
import { EnterGate, LongPress } from './longpress'
import { isSearchShortcut } from './shortcuts'
import { Connect } from './screens/Connect'
import { Detail } from './screens/Detail'
import { DiscoverDetail } from './screens/DiscoverDetail'
import { Home } from './screens/Home'
import { LibraryScreen } from './screens/Library'
import { PlayerScreen } from './screens/PlayerScreen'
import { Search } from './screens/Search'
import { SettingsScreen } from './screens/Settings'
import { Queue } from './screens/Queue'
import { Watchlist } from './screens/Watchlist'
import { TrailerScreen } from './screens/Trailer'
import type { TrailerSource } from './screens/Trailer'
import { DiscoverSheet } from './discover'
import type { DiscoverMenuRequest } from './discover'
import { ConfirmDialog } from './confirm'
import type { ConfirmRequest } from './confirm'
import { ActionSheet } from './sheet'
import { UpdateHost } from './update'
import { markReady, onDeepLink } from './transit/src/shell/shell'
import { deepLinkRoute, deepLinkStack } from './deep-link'
import { WindowControls } from './transit/src/WindowControls'
import * as fullscreen from '../fullscreen'
import { startMediaToken } from '../auth'
import { loadGateUser, saveGateUser, setSkipAutoProfile, shouldResetSession, transitProfile } from '../api/gate-map'

export const VERSION = '0.1.0'

/**
 * Development only: `?mock=1` runs the app on made-up data (api/mock.ts), `&nocomp=1` without
 * companion features, `&video=<url>` with a real file for playback. Always false in builds,
 * which then drop api/mock.ts.
 */
const MOCK = import.meta.env.DEV && /[?&]mock=/.test(window.location.search)

function mockParam(name: string): string {
  const m = new RegExp('[?&]' + name + '=([^&]*)').exec(window.location.search)
  return m ? decodeURIComponent(m[1]) : ''
}

const MOCK_CONNECTION: Connection = {
  session: { serverUrl: 'mock://', token: 'mock', userId: 'u-me', userName: 'Mock Viewer' },
  companionUrl: 'mock://',
}

export function clientInfo(): ClientInfo {
  return { device: deviceName(), deviceId: deviceId(), version: VERSION }
}

export type Route =
  | { name: 'home' }
  | { name: 'library'; id: string; title: string }
  | { name: 'search' }
  | { name: 'watchlist' }
  | { name: 'queue' }
  | { name: 'detail'; id: string }
  /** A movie or show that may not be in the library yet (from Search's Add to library). */
  | { name: 'discover'; item: DiscoverItem; pickSeasons?: boolean }
  | { name: 'player'; id: string; restart?: boolean }
  | { name: 'settings' }
  /** Trailers or recaps: a light player that steps through `sources`. */
  | { name: 'trailer'; title: string; sources: TrailerSource[] }

interface Entry {
  key: number
  route: Route
}

export interface Nav {
  push(route: Route): void
  replace(route: Route): void
  /**
   * Switches to a top-level section (home, a library, search, settings): it becomes the root
   * of the stack, replacing the history entries instead of adding one. Choosing the section
   * already at the root pops back to it and scrolls it to the top, without a remount.
   */
  tab(route: Route): void
  back(): void
  open(item: MediaItem): void
}

/** Sent to a screen's root to scroll it back to the top (the current tab chosen again). */
export const TO_TOP_EVENT = 'terminaltotop'

/** What the actions sheet is opened for (see sheet.tsx). */
export interface ActionsRequest {
  item: MediaItem
  /** The item is shown in Continue Watching (offers "Remove from Continue Watching"). */
  inContinue?: boolean
  /** The season in view on a series page, for the delete choices. */
  season?: MediaItem | null
  /** The series has played episodes ("Delete watched episodes"). */
  hasWatched?: boolean
  /** Runs after an action succeeded; 'deleted' means the item is gone. */
  onDone?: (what: 'played' | 'hidden' | 'kept' | 'deleted') => void
}

export interface AppCtx {
  api: MediaApi
  extras: Extras
  caps: DeviceCaps
  /** What the companion server can do; all false until known, or without one. */
  features: Capabilities
  nav: Nav
  libraries: Library[]
  setLibraries(l: Library[]): void
  signOut(): void
  /** The companion server (the PIN gate and the account panels talk to it); '' without one. */
  companionUrl: string
  /** Shows a short message at the bottom of the screen. */
  toast(text: string): void
  openActions(req: ActionsRequest): void
  /** The long-press menu of an Add to library card. */
  openDiscoverMenu(req: DiscoverMenuRequest): void
  /** A two-button confirm dialog (e.g. adding a title that is on one of your streaming services). */
  confirm(req: ConfirmRequest): void
}

const Ctx = createContext<AppCtx | null>(null)

export function useApp(): AppCtx {
  const c = useContext(Ctx)
  if (!c) throw new Error('No app context')
  return c
}

// ---- keys ---------------------------------------------------------------------------

type KeyHandler = (action: Action, e: KeyboardEvent) => boolean
const keyHandlers: KeyHandler[] = []

/** Lets a screen see key presses before the default navigation. Return true to consume. */
export function useKeys(handler: KeyHandler, active: boolean): void {
  const ref = useRef(handler)
  ref.current = handler
  useEffect(() => {
    if (!active) return
    const h: KeyHandler = (a, e) => ref.current(a, e)
    keyHandlers.push(h)
    return () => {
      const i = keyHandlers.indexOf(h)
      if (i >= 0) keyHandlers.splice(i, 1)
    }
  }, [active])
}

/** Asks an element with `data-menu` for its actions (see MENU_EVENT in components.tsx). */
function openMenuOf(el: HTMLElement): void {
  let ev: Event
  try {
    ev = new CustomEvent(MENU_EVENT, { bubbles: true })
  } catch (e) {
    ev = document.createEvent('Event')
    ev.initEvent(MENU_EVENT, true, true)
  }
  el.dispatchEvent(ev)
}

// Enter on an element with actions (`data-menu`): a short press clicks on release, holding it
// opens the actions. Until a key release has been seen (remotes that never send one), Enter
// clicks on press as before, so nothing can get stuck.
let pressTarget: HTMLElement | null = null
let enterUpSeen = false
// Key repeats of a held Enter never click again (see EnterGate).
const enterGate = new EnterGate()
const press = new LongPress(
  () => { if (pressTarget && focused() === pressTarget) pressTarget.click() },
  () => { if (pressTarget && focused() === pressTarget) openMenuOf(pressTarget) },
)

// Alt+L: set by Main while signed in, since the key handler below lives outside the app tree.
let searchShortcut: (() => void) | null = null

/** Focuses the input of the search screen in view; with `select`, also selects its text. */
function focusSearchInput(select: boolean): boolean {
  const input = document.querySelector('.screen:not(.screen-hidden) [data-search] input') as HTMLInputElement | null
  if (!input) return false
  input.focus()
  if (select) input.select()
  return true
}

function onKeyDown(e: KeyboardEvent): void {
  // Before the text-field check: the shortcut also works while typing.
  if (searchShortcut && isSearchShortcut(e)) {
    e.preventDefault()
    searchShortcut()
    return
  }
  const target = e.target as HTMLElement | null
  // Text fields handle their own keys (see TextField).
  if (target && target.tagName === 'INPUT') return
  const action = actionFor(e)
  if (!action) return
  if (action === 'enter' && !enterGate.down(e.repeat)) {
    e.preventDefault()
    return
  }
  if (action !== 'enter') press.cancel()
  if (action === 'menu') {
    const el = focused()
    if (el && el.hasAttribute('data-menu')) {
      openMenuOf(el)
      e.preventDefault()
      return
    }
  }
  for (let i = keyHandlers.length - 1; i >= 0; i--) {
    if (keyHandlers[i](action, e)) {
      e.preventDefault()
      return
    }
  }
  if (action === 'left' || action === 'right' || action === 'up' || action === 'down') {
    move(action)
    e.preventDefault()
  } else if (action === 'enter') {
    const el = focused()
    e.preventDefault()
    if (el && enterUpSeen && el.hasAttribute('data-menu')) {
      if (!press.pending) pressTarget = el
      press.keyDown(e.repeat)
      return
    }
    if (el) el.click()
  } else if (action === 'back') {
    exitApp()
    e.preventDefault()
  }
}

function onKeyUp(e: KeyboardEvent): void {
  if (e.keyCode !== 13) return
  enterUpSeen = true
  enterGate.up()
  if (press.pending) {
    press.keyUp()
    e.preventDefault()
  }
}

/** The window lost the focus: a held key's release will not come here. */
function onBlur(): void {
  enterGate.reset()
  press.cancel()
}

/** Right-click opens the actions of the card under the pointer. */
function onContextMenu(e: MouseEvent): void {
  const t = e.target as HTMLElement | null
  const el = t && t.closest ? (t.closest('[data-menu]') as HTMLElement | null) : null
  const scope = currentScope()
  if (!el || !scope || !inReach(el, scope, isBaseScope(scope))) return
  e.preventDefault()
  focusEl(el)
  openMenuOf(el)
}

// The pointer moves the focus, so hover and focus never show two different things. Only real
// movement counts: Chrome also sends mouse events when content scrolls under a still pointer.
let lastX = -1
let lastY = -1
function onMouseMove(e: MouseEvent): void {
  if (e.clientX === lastX && e.clientY === lastY) return
  lastX = e.clientX
  lastY = e.clientY
  const t = e.target as HTMLElement | null
  const el = t && t.closest ? (t.closest('[data-f]') as HTMLElement | null) : null
  const active = document.activeElement as HTMLElement | null
  if (!el || el === active || (active && active.tagName === 'INPUT')) return
  const scope = currentScope()
  // The rail counts as part of every screen (not of sheets and dialogs).
  if (scope && inReach(el, scope, isBaseScope(scope))) {
    el.focus()
    rememberMainFocus(el)
  }
}

// ---- screens ------------------------------------------------------------------------

/**
 * One layer of the screen stack. Screens below the top one stay mounted but invisible,
 * so going back is instant and lands on the same card. `bleed`: the screen runs under the
 * rail (Home, Detail; styles.css .screen-bleed).
 */
export function ScreenFrame(props: { active: boolean; class?: string; bleed?: boolean; children: ComponentChildren }) {
  const ref = useRef<HTMLDivElement>(null)
  const last = useRef<HTMLElement | null>(null)
  // Remembered as it happens: once the screen is hidden the browser has already moved the
  // focus away, so it cannot be read on the way out.
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const onFocusIn = (e: FocusEvent) => {
      const t = e.target as HTMLElement
      const holder = t && t.closest ? (t.closest('[data-f]') as HTMLElement | null) : null
      if (holder) {
        last.current = holder
        rememberMainFocus(holder)
      }
    }
    // The tab was chosen again: back to the top, and Right from the rail lands at the top.
    const onTop = () => {
      const scrollers = el.querySelectorAll('[data-vscroll]')
      for (let i = 0; i < scrollers.length; i++) (scrollers[i] as HTMLElement).scrollTop = 0
      const first = (el.querySelector('[data-f-first]') || el.querySelector('[data-f]')) as HTMLElement | null
      last.current = first
      rememberMainFocus(first)
      if (first && !inShell(document.activeElement as HTMLElement | null) && el.contains(document.activeElement)) focusEl(first)
    }
    el.addEventListener('focusin', onFocusIn)
    el.addEventListener(TO_TOP_EVENT, onTop)
    return () => {
      el.removeEventListener('focusin', onFocusIn)
      el.removeEventListener(TO_TOP_EVENT, onTop)
    }
  }, [])
  useEffect(() => {
    const el = ref.current
    if (!props.active || !el) return
    pushScope(el)
    // A tab switched from the rail keeps the focus on the rail; otherwise restore it here.
    if (!inShell(document.activeElement as HTMLElement | null)) {
      if (!(last.current && el.contains(last.current) && focusEl(last.current))) ensureFocus()
    }
    return () => {
      const f = focused()
      if (f && el.contains(f)) last.current = f
      popScope(el)
    }
  }, [props.active])
  return (
    <div
      ref={ref}
      data-f-base=""
      class={'screen ' + (props.class || '') + (props.bleed ? ' screen-bleed' : '') + (props.active ? '' : ' screen-hidden')}
    >
      {props.children}
    </div>
  )
}

/** Sends an event that does not bubble (CustomEvent with a fallback for old engines). */
function sendEvent(el: Element, name: string): void {
  let ev: Event
  try {
    ev = new CustomEvent(name)
  } catch (e) {
    ev = document.createEvent('Event')
    ev.initEvent(name, false, false)
  }
  el.dispatchEvent(ev)
}

/**
 * Libraries for the nav, loaded once by the shell; retried with a growing delay on failure.
 * The third value is the media server's state as the nav shows it: true once the libraries
 * loaded, false while a load fails (and is retried), null before the first answer.
 */
function useLibraries(api: MediaApi): [Library[], (l: Library[]) => void, boolean | null] {
  const [libraries, setLibraries] = useState<Library[]>([])
  const [attempt, setAttempt] = useState(0)
  const [online, setOnline] = useState<boolean | null>(null)
  useEffect(() => {
    let live = true
    let timer = 0
    api.libraries().then(
      (l) => {
        if (!live) return
        setLibraries(l)
        setOnline(true)
      },
      () => {
        if (!live) return
        setOnline(false)
        timer = window.setTimeout(() => setAttempt((n) => n + 1), Math.min(30000, 2000 * (attempt + 1)))
      },
    )
    return () => {
      live = false
      window.clearTimeout(timer)
    }
  }, [api, attempt])
  return [libraries, setLibraries, online]
}

/** Nav plus what only Main uses: the browser-history pop and the Smart Hub tile jump. */
type InternalNav = Nav & { pop(): void; link(route: Route): void }

function Main(props: { conn: Connection; onSignOut: () => void }) {
  const { conn } = props
  const api: MediaApi = useMemo(() => {
    if (MOCK) return new MockApi(mockParam('video'))
    const a = new JellyfinAdapter(conn.session, clientInfo())
    a.onSignedOut = props.onSignOut
    return a
  }, [conn])
  const extras: Extras = useMemo(() => {
    if (MOCK) return mockParam('nocomp') ? new LocalExtras() : new MockExtras(mockParam('video'))
    return conn.companionUrl ? new CompanionExtras(conn.companionUrl, conn.session.token) : new LocalExtras()
  }, [conn])
  // TV diagnostics go to the companion's log (transit-ui shell/remote-log.ts); off without a companion.
  useEffect(() => {
    configureRemoteLog(MOCK ? null : conn.companionUrl || null, conn.session.token, deviceName(), isTizen)
  }, [conn])
  // Installed TV app: a media token so <video> URLs of the companion pass the PIN gate (no-op elsewhere).
  useEffect(() => (MOCK ? undefined : startMediaToken(conn.companionUrl)), [conn])
  const caps = useMemo(() => (isTizen ? tizenCaps() : browserCaps()), [])
  const [libraries, setLibraries, online] = useLibraries(api)
  const librariesRef = useRef(libraries)
  librariesRef.current = libraries
  const [stack, setStack] = useState<Entry[]>([{ key: 0, route: { name: 'home' } }])
  const stackRef = useRef(stack)
  const nextKey = useRef(1)
  const useHistory = !isTizen
  // popstate events caused by our own history.go() (unwinding after a tab switch) to ignore.
  const skipPops = useRef(0)

  const nav = useMemo<Nav>(() => {
    const apply = (next: Entry[]) => {
      stackRef.current = next
      setStack(next)
    }
    const entry = (route: Route): Entry => ({ key: nextKey.current++, route })
    const pop = () => {
      const s = stackRef.current
      if (s.length > 1) apply(s.slice(0, -1))
    }
    // Drops the history entries of screens that were removed from the stack in one go.
    const unwind = (count: number) => {
      if (!useHistory || count <= 0) return
      skipPops.current++
      history.go(-count)
    }
    const n: InternalNav = {
      pop,
      push(route) {
        apply(stackRef.current.concat([entry(route)]))
        if (useHistory) history.pushState({ terminal: true }, '')
      },
      replace(route) {
        apply(stackRef.current.slice(0, -1).concat([entry(route)]))
      },
      tab(route) {
        const s = stackRef.current
        if (tabOf(route) === tabOf(s[0].route)) {
          // The section at the root: back to it (same screen, same key) and to its top.
          if (s.length > 1) {
            apply([s[0]])
            unwind(s.length - 1)
          }
          const root = document.querySelector('.app-stage > .screen')
          if (root) sendEvent(root, TO_TOP_EVENT)
          return
        }
        apply([entry(route)])
        unwind(s.length - 1)
      },
      back() {
        const s = stackRef.current
        if (s.length <= 1) {
          // Back from another section goes Home first, then leaves the app.
          if (s[0].route.name !== 'home') apply([entry({ name: 'home' })])
          else exitApp()
          return
        }
        if (useHistory) history.back()
        else pop()
      },
      open(item) {
        if (item.kind === 'episode') n.push({ name: 'player', id: item.id })
        else if (item.kind === 'season' && item.seriesId) n.push({ name: 'detail', id: item.seriesId })
        else n.push({ name: 'detail', id: item.id })
      },
      link(route) {
        const s = stackRef.current
        const next = deepLinkStack(s.map((e) => e.route), route)
        if (!next) return
        apply(next.map(entry))
        // Keep the browser history one entry per screen above the root (deep links come from the
        // TV shell, which has no history; this only matters if a browser ever sends one).
        if (!useHistory) return
        if (s.length === 1) history.pushState({ terminal: true }, '')
        else unwind(s.length - 2)
      },
    }
    return n
  }, [])

  // Smart Hub Preview tile clicks (deep-link.ts). Main only exists once connected and signed in, so
  // the click that launched the app stays pending in the TV shell until then; later clicks arrive
  // while the app runs. A no-op on the web and on shells older than SHELL_VERSION 3.
  useEffect(() => onDeepLink((data) => {
    const route = deepLinkRoute(data)
    if (route) (nav as InternalNav).link(route)
  }), [])

  useEffect(() => {
    if (!useHistory) return
    const onPop = () => {
      if (skipPops.current > 0) {
        skipPops.current--
        return
      }
      (nav as InternalNav).pop()
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  // Alt+L opens search, or focuses and selects its text when it is already open.
  useEffect(() => {
    searchShortcut = () => {
      const s = stackRef.current
      if (s[s.length - 1].route.name === 'search') {
        focusSearchInput(true)
        return
      }
      nav.tab({ name: 'search' })
      // Search keeps its text when it was already the section; the input is reached anyway.
      // The new screen mounts on the next render; try for a few frames.
      let tries = 0
      const attempt = () => {
        if (!focusSearchInput(false) && ++tries < 20) window.setTimeout(attempt, 16)
      }
      window.setTimeout(attempt, 0)
    }
    return () => { searchShortcut = null }
  }, [])

  // The base of the key handler stack: back leaves the current screen.
  useKeys((a) => {
    if (a !== 'back') return false
    nav.back()
    return true
  }, true)

  // Companion features: everything stays off until the server says otherwise, and a failed
  // request simply leaves them off.
  const [features, setFeatures] = useState<Capabilities>(NO_CAPABILITIES)
  useEffect(() => {
    let live = true
    extras.capabilities().then((c) => { if (live) setFeatures(c) }, () => undefined)
    return () => { live = false }
  }, [extras])

  const [toastMsg, setToastMsg] = useState<{ text: string; n: number } | null>(null)
  const toastTimer = useRef(0)
  const toast = (text: string) => {
    window.clearTimeout(toastTimer.current)
    setToastMsg((t) => ({ text, n: t ? t.n + 1 : 1 }))
    toastTimer.current = window.setTimeout(() => setToastMsg(null), 3500)
  }
  useEffect(() => () => window.clearTimeout(toastTimer.current), [])

  const [actions, setActions] = useState<{ req: ActionsRequest; n: number } | null>(null)
  const openActions = (req: ActionsRequest) => setActions((a) => ({ req, n: a ? a.n + 1 : 1 }))
  const [discoverMenu, setDiscoverMenu] = useState<{ req: DiscoverMenuRequest; n: number } | null>(null)
  const openDiscoverMenu = (req: DiscoverMenuRequest) => setDiscoverMenu((m) => ({ req, n: m ? m.n + 1 : 1 }))
  const [confirmReq, setConfirmReq] = useState<{ req: ConfirmRequest; n: number } | null>(null)
  const confirm = (req: ConfirmRequest) => setConfirmReq((c) => ({ req, n: c ? c.n + 1 : 1 }))

  // ---- shell nav: Search, Home, the libraries, Settings (the profile lives in Settings) ----
  const navTabs = navItems(libraries, features.letterboxd, features.isAdmin && (features.request || features.trending))
  const status: NavStatus = {
    online,
    text: online === true ? 'Server online' : online === false ? 'Server offline' : 'Connecting…',
  }
  const onTab = (id: string) => {
    const route = routeOfTab(id, librariesRef.current) as Route | null
    if (route) nav.tab(route)
  }

  const ctx: AppCtx = {
    api, extras, caps, features, nav, libraries, setLibraries, signOut: props.onSignOut, companionUrl: MOCK ? '' : conn.companionUrl, toast, openActions, openDiscoverMenu, confirm,
  }
  const top = stack.length - 1
  const topName = stack[top].route.name
  // Full-screen video: no nav, no offsets.
  const immersive = topName === 'player' || topName === 'trailer'
  return (
    <Ctx.Provider value={ctx}>
      <div class={'app-shell' + (immersive ? ' nav-off' : '')}>
        <ShellNav
          brand={{ name: 'Terminal', glyph: 'brand-terminal' }}
          variant="cinematic"
          items={navTabs.items}
          footerItems={navTabs.foot}
          barOrder={barOrder(navTabs)}
          status={status}
          current={tabOf(stack[0].route)}
          onSelect={onTab}
        />
        <div class="app-stage">
          {stack.map((e, i) => {
            const active = i === top
            const r = e.route
            if (r.name === 'home') return <Home key={e.key} active={active} />
            if (r.name === 'library') return <LibraryScreen key={e.key} active={active} id={r.id} title={r.title} />
            if (r.name === 'search') return <Search key={e.key} active={active} />
            if (r.name === 'watchlist') return <Watchlist key={e.key} active={active} />
            if (r.name === 'queue') return <Queue key={e.key} active={active} />
            if (r.name === 'detail') return <Detail key={e.key} active={active} id={r.id} />
            if (r.name === 'discover') return <DiscoverDetail key={e.key} active={active} item={r.item} pickSeasons={r.pickSeasons} />
            if (r.name === 'settings') return <SettingsScreen key={e.key} active={active} />
            if (r.name === 'trailer') return <TrailerScreen key={e.key} active={active} title={r.title} sources={r.sources} />
            return <PlayerScreen key={e.key} active={active} id={r.id} restart={!!r.restart} />
          })}
        </div>
        {actions ? <ActionSheet key={actions.n} req={actions.req} onClose={() => setActions(null)} /> : null}
        {discoverMenu ? <DiscoverSheet key={discoverMenu.n} req={discoverMenu.req} onClose={() => setDiscoverMenu(null)} /> : null}
        {confirmReq ? <ConfirmDialog key={confirmReq.n} req={confirmReq.req} onClose={() => setConfirmReq(null)} /> : null}
        <UpdateHost serverUrl={MOCK ? '' : conn.companionUrl} hold={immersive} />
        {toastMsg ? <Toast key={toastMsg.n} text={toastMsg.text} /> : null}
      </div>
    </Ctx.Provider>
  )
}

export function App() {
  const [conn, setConn] = useState<Connection | null>(() => (MOCK ? MOCK_CONNECTION : loadConnection()))

  useEffect(() => {
    registerRemoteKeys()
    // The TV boot loader counts a freshly installed UI as good once it got this far.
    markReady()
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('keyup', onKeyUp)
    document.addEventListener('contextmenu', onContextMenu)
    document.addEventListener('mousemove', onMouseMove)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('blur', onBlur)
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('keyup', onKeyUp)
      document.removeEventListener('contextmenu', onContextMenu)
      document.removeEventListener('mousemove', onMouseMove)
    }
  }, [])

  // PIN gate on the web: when a different person than last time signed in and is mapped to a Jellyfin
  // profile, a saved session of another profile is dropped so Connect picks theirs (api/gate-map.ts).
  useEffect(() => {
    if (MOCK || isTizen || !conn) return
    let off = false
    transitProfile('').then((p) => {
      if (off || !p) return
      const reset = shouldResetSession(loadGateUser(), p.name, conn.session.userName, p.jellyfinUser)
      saveGateUser(p.name)
      if (reset) {
        saveConnection(null)
        setConn(null)
      }
    })
    return () => { off = true }
  }, [])

  // Windows app: the frameless window's caption (transit WindowControls), hidden in fullscreen.
  const [fs, setFs] = useState(fullscreen.isActive())
  useEffect(() => fullscreen.onChange(() => setFs(fullscreen.isActive())), [])
  const caption = <WindowControls webview={webviewBridge} hidden={fs} />

  if (!conn) {
    return (
      <>
        <Connect onDone={(c) => {
          saveConnection(c)
          setConn(c)
        }} />
        {caption}
      </>
    )
  }
  return (
    <>
      <Main
        key={conn.session.token}
        conn={conn}
        onSignOut={() => {
          // "Switch user": let them pick, do not jump straight back to the mapped profile.
          setSkipAutoProfile(true)
          saveConnection(null)
          setConn(null)
        }}
      />
      {caption}
    </>
  )
}
