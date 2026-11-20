// App shell: sign-in gate, the screen stack, and the single place where key presses arrive.

import { createContext } from 'preact'
import { useContext, useEffect, useMemo, useRef, useState } from 'preact/hooks'
import type { ComponentChildren } from 'preact'
import { CompanionExtras, LocalExtras } from '../api/companion'
import type { Extras } from '../api/companion'
import { JellyfinAdapter } from '../api/jellyfin'
import { MockApi, MockExtras } from '../api/mock'
import type { ClientInfo } from '../api/jellyfin'
import { browserCaps, tizenCaps } from '../api/profile'
import type { DeviceCaps, Library, MediaApi, MediaItem } from '../api/types'
import { actionFor, deviceName, exitApp, isTizen, registerRemoteKeys } from '../platform'
import type { Action } from '../platform'
import { deviceId, loadConnection, saveConnection } from '../store'
import type { Connection } from '../store'
import { ensureFocus, focusEl, focused, move, popScope, pushScope } from './focus'
import { Connect } from './screens/Connect'
import { Detail } from './screens/Detail'
import { Home } from './screens/Home'
import { LibraryScreen } from './screens/Library'
import { PlayerScreen } from './screens/PlayerScreen'
import { Search } from './screens/Search'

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

export interface AppCtx {
  api: MediaApi
  extras: Extras
  caps: DeviceCaps
  nav: Nav
  libraries: Library[]
  setLibraries(l: Library[]): void
  signOut(): void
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

function onKeyDown(e: KeyboardEvent): void {
  const target = e.target as HTMLElement | null
  // Text fields handle their own keys (see TextField).
  if (target && target.tagName === 'INPUT') return
  const action = actionFor(e)
  if (!action) return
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
    if (el) el.click()
    e.preventDefault()
  } else if (action === 'back') {
    exitApp()
    e.preventDefault()
  }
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
        if (useHistory) history.pushState({ reel: true }, '')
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

  // The base of the key handler stack: back leaves the current screen.
  useKeys((a) => {
    if (a !== 'back') return false
    nav.back()
    return true
  }, true)

  const ctx: AppCtx = { api, extras, caps, nav, libraries, setLibraries, signOut: props.onSignOut }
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
        return <PlayerScreen key={e.key} active={active} id={r.id} restart={!!r.restart} />
      })}
    </Ctx.Provider>
  )
}

export function App() {
  const [conn, setConn] = useState<Connection | null>(() => (MOCK ? MOCK_CONNECTION : loadConnection()))

  useEffect(() => {
    registerRemoteKeys()
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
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
