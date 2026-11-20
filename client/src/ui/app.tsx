// App shell: sign-in gate, the screen stack, and the single place where key presses arrive.

import { createContext } from 'preact'
import { useContext, useEffect, useMemo, useRef, useState } from 'preact/hooks'
import type { ComponentChildren } from 'preact'
import { CompanionExtras, LocalExtras, NO_CAPABILITIES } from '../api/companion'
import type { Capabilities, Extras } from '../api/companion'
import { JellyfinAdapter } from '../api/jellyfin'
import { MockApi, MockExtras } from '../api/mock'
import type { ClientInfo } from '../api/jellyfin'
import { browserCaps, tizenCaps } from '../api/profile'
import type { DeviceCaps, Library, MediaApi, MediaItem } from '../api/types'
import { actionFor, deviceName, exitApp, isTizen, registerRemoteKeys } from '../platform'
import type { Action } from '../platform'
import { deviceId, loadConnection, saveConnection } from '../store'
import type { Connection } from '../store'
import { Toast, MENU_EVENT } from './components'
import { currentScope, ensureFocus, focusEl, focused, move, popScope, pushScope } from './focus'
import { LongPress } from './longpress'
import { isSearchShortcut } from './shortcuts'
import { Connect } from './screens/Connect'
import { Detail } from './screens/Detail'
import { Home } from './screens/Home'
import { LibraryScreen } from './screens/Library'
import { PlayerScreen } from './screens/PlayerScreen'
import { Search } from './screens/Search'
import { SettingsScreen } from './screens/Settings'
import { TrailerScreen } from './screens/Trailer'
import type { TrailerSource } from './screens/Trailer'
import { ActionSheet } from './sheet'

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
  | { name: 'detail'; id: string }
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
  /** Switches between the top-level sections (home, a library, search). */
  tab(route: Route): void
  back(): void
  open(item: MediaItem): void
}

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
  /** Shows a short message at the bottom of the screen. */
  toast(text: string): void
  openActions(req: ActionsRequest): void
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
  if (press.pending) {
    press.keyUp()
    e.preventDefault()
  }
}

/** Right-click opens the actions of the card under the pointer. */
function onContextMenu(e: MouseEvent): void {
  const t = e.target as HTMLElement | null
  const el = t && t.closest ? (t.closest('[data-menu]') as HTMLElement | null) : null
  const scope = currentScope()
  if (!el || !scope || !scope.contains(el)) return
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
  if (scope && scope.contains(el)) el.focus()
}

// ---- screens ------------------------------------------------------------------------

/**
 * One layer of the screen stack. Screens below the top one stay mounted but invisible,
 * so going back is instant and lands on the same card.
 */
export function ScreenFrame(props: { active: boolean; class?: string; children: ComponentChildren }) {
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
      if (holder) last.current = holder
    }
    el.addEventListener('focusin', onFocusIn)
    return () => el.removeEventListener('focusin', onFocusIn)
  }, [])
  useEffect(() => {
    const el = ref.current
    if (!props.active || !el) return
    pushScope(el)
    if (!(last.current && el.contains(last.current) && focusEl(last.current))) ensureFocus()
    return () => {
      const f = focused()
      if (f) last.current = f
      popScope(el)
    }
  }, [props.active])
  return (
    <div ref={ref} class={'screen ' + (props.class || '') + (props.active ? '' : ' screen-hidden')}>
      {props.children}
    </div>
  )
}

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
  const caps = useMemo(() => (isTizen ? tizenCaps() : browserCaps()), [])
  const [libraries, setLibraries] = useState<Library[]>([])
  const [stack, setStack] = useState<Entry[]>([{ key: 0, route: { name: 'home' } }])
  const stackRef = useRef(stack)
  const nextKey = useRef(1)
  const useHistory = !isTizen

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
    const n: Nav & { pop(): void } = {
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
        if (route.name === 'home') {
          if (s.length > 1) n.back()
        } else if (s.length <= 1) {
          n.push(route)
        } else {
          n.replace(route)
        }
      },
      back() {
        if (stackRef.current.length <= 1) {
          exitApp()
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
    }
    return n
  }, [])

  useEffect(() => {
    if (!useHistory) return
    const onPop = () => (nav as Nav & { pop(): void }).pop()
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

  const ctx: AppCtx = {
    api, extras, caps, features, nav, libraries, setLibraries, signOut: props.onSignOut, toast, openActions,
  }
  const top = stack.length - 1
  return (
    <Ctx.Provider value={ctx}>
      {stack.map((e, i) => {
        const active = i === top
        const r = e.route
        if (r.name === 'home') return <Home key={e.key} active={active} />
        if (r.name === 'library') return <LibraryScreen key={e.key} active={active} id={r.id} title={r.title} />
        if (r.name === 'search') return <Search key={e.key} active={active} />
        if (r.name === 'detail') return <Detail key={e.key} active={active} id={r.id} />
        if (r.name === 'settings') return <SettingsScreen key={e.key} active={active} />
        if (r.name === 'trailer') return <TrailerScreen key={e.key} active={active} title={r.title} sources={r.sources} />
        return <PlayerScreen key={e.key} active={active} id={r.id} restart={!!r.restart} />
      })}
      {actions ? <ActionSheet key={actions.n} req={actions.req} onClose={() => setActions(null)} /> : null}
      {toastMsg ? <Toast key={toastMsg.n} text={toastMsg.text} /> : null}
    </Ctx.Provider>
  )
}

export function App() {
  const [conn, setConn] = useState<Connection | null>(() => (MOCK ? MOCK_CONNECTION : loadConnection()))

  useEffect(() => {
    registerRemoteKeys()
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('keyup', onKeyUp)
    document.addEventListener('contextmenu', onContextMenu)
    document.addEventListener('mousemove', onMouseMove)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('keyup', onKeyUp)
      document.removeEventListener('contextmenu', onContextMenu)
      document.removeEventListener('mousemove', onMouseMove)
    }
  }, [])

  if (!conn) {
    return (
      <Connect onDone={(c) => {
        saveConnection(c)
        setConn(c)
      }} />
    )
  }
  return (
    <Main
      key={conn.session.token}
      conn={conn}
      onSignOut={() => {
        saveConnection(null)
        setConn(null)
      }}
    />
  )
}
