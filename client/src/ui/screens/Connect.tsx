// Sign-in: find the server, then pick a profile, use Quick Connect, or type a name.

import { useEffect, useRef, useState } from 'preact/hooks'
import { probeCompanion } from '../../api/companion'
import { autoProfileAllowed, saveGateUser, sameProfile, setSkipAutoProfile, transitProfile } from '../../api/gate-map'
import { login, publicUsers, quickConnectPoll, quickConnectStart, serverName, WrongPasswordError } from '../../api/jellyfin'
import type { PublicUser, QuickConnect, Session } from '../../api/jellyfin'
import { isTizen } from '../../platform'
import { loadLastAddress, saveLastAddress } from '../../store'
import type { Connection } from '../../store'
import { ScreenFrame, clientInfo, useKeys } from '../app'
import { Button, Spinner, TextField, initial } from '../components'
import { focusFirst } from '../focus'
// The brand mark (transit-ui app icon glyph, currentColor), inlined as markup.
import markSvg from '../transit/mark.svg?raw'

type Step = 'probing' | 'address' | 'users' | 'password' | 'manual'

interface Server {
  /** Jellyfin base URL. */
  url: string
  companionUrl: string
  name: string
}

const COMPANION_PORT = 7335
const JELLYFIN_PORT = 8096
const PROBE_TIMEOUT_MS = 5000
const QC_POLL_MS = 3000

function timeout<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise<T>((resolve) => {
    const t = setTimeout(() => resolve(fallback), ms)
    p.then((v) => { clearTimeout(t); resolve(v) }, () => { clearTimeout(t); resolve(fallback) })
  })
}

/** The URLs to try for what the user typed, most likely first. */
function candidates(typed: string): string[] {
  let a = typed.trim()
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(a)) a = 'http://' + a
  a = a.replace(/\/+$/, '')
  const m = /^([a-z][a-z0-9+.-]*:\/\/)([^/]*)(.*)$/i.exec(a)
  if (!m) return [a]
  const host = m[2]
  if (/:\d+$/.test(host)) return [a]
  const withPort = (port: number) => m[1] + host + ':' + port + m[3]
  return [withPort(COMPANION_PORT), withPort(JELLYFIN_PORT), a]
}

/** A Terminal companion at `base`, resolved to the Jellyfin server it fronts. */
async function viaCompanion(base: string): Promise<Server | null> {
  const jf = await timeout(probeCompanion(base), PROBE_TIMEOUT_MS, null)
  if (!jf) return null
  const url = jf.replace(/\/+$/, '')
  try {
    return { url, companionUrl: base, name: await serverName(url, clientInfo()) }
  } catch (e) {
    return null
  }
}

async function tryServer(base: string): Promise<Server | null> {
  const s = await viaCompanion(base)
  if (s) return s
  try {
    return { url: base, companionUrl: '', name: await serverName(base, clientInfo()) }
  } catch (e) {
    return null
  }
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

export function Connect(props: { onDone: (c: Connection) => void }) {
  const [step, setStep] = useState<Step>(isTizen ? 'address' : 'probing')
  const [address, setAddress] = useState(loadLastAddress)
  const [server, setServer] = useState<Server | null>(null)
  const [users, setUsers] = useState<PublicUser[] | null>(null)
  const [qc, setQc] = useState<QuickConnect | null>(null)
  const [user, setUser] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // The Jellyfin profile the signed-in PIN user maps to (web, gate on); picked once, see api/gate-map.ts.
  const [mapped, setMapped] = useState<string | null>(null)
  const triedMapped = useRef(false)
  const alive = useRef(true)
  useEffect(() => () => { alive.current = false }, [])

  const finish = (session: Session) => {
    setSkipAutoProfile(false)
    if (alive.current && server) props.onDone({ session, companionUrl: server.companionUrl })
  }

  const enterServer = (s: Server) => {
    setServer(s)
    setUsers(null)
    setQc(null)
    setError('')
    setStep('users')
    publicUsers(s.url, clientInfo()).then(
      (list) => { if (alive.current) setUsers(list) },
      () => { if (alive.current) setUsers([]) },
    )
    quickConnectStart(s.url, clientInfo()).then((q) => { if (alive.current) setQc(q) })
    // The PIN gate's cookie only belongs to the page's own server.
    setMapped(null)
    if (s.companionUrl && s.companionUrl === window.location.origin) {
      transitProfile('').then((p) => {
        if (!p) return
        saveGateUser(p.name)
        if (alive.current && p.jellyfinUser) setMapped(p.jellyfinUser)
      })
    }
  }

  // On the web the app is usually served by the Terminal companion itself.
  useEffect(() => {
    if (step !== 'probing') return
    const origin = window.location.origin
    const probe = /^https?:/.test(origin) ? viaCompanion(origin) : Promise.resolve(null)
    probe.then((s) => {
      if (!alive.current) return
      if (s) enterServer(s)
      else setStep('address')
    })
  }, [])

  const connect = async () => {
    if (busy || !address.trim()) return
    setBusy(true)
    setError('')
    let found: Server | null = null
    for (const c of candidates(address)) {
      found = await tryServer(c)
      if (found || !alive.current) break
    }
    if (!alive.current) return
    setBusy(false)
    if (!found) {
      setError('No Terminal or Jellyfin server answered at ' + address.trim() + '. Check the address and that the server is running.')
      return
    }
    saveLastAddress(address.trim())
    enterServer(found)
  }

  const signIn = async (name: string, pw: string) => {
    if (busy || !server || !name) return
    setBusy(true)
    setError('')
    try {
      const session = await login(server.url, clientInfo(), name, pw)
      finish(session)
    } catch (e) {
      if (!alive.current) return
      setError(errorText(e))
      setBusy(false)
    }
  }

  /** A profile press: profiles without a password sign straight in, the rest are asked for one. */
  const pickProfile = async (name: string) => {
    if (busy || !server) return
    setUser(name)
    setBusy(true)
    setError('')
    try {
      const session = await login(server.url, clientInfo(), name, '')
      finish(session)
    } catch (e) {
      if (!alive.current) return
      if (e instanceof WrongPasswordError) {
        go('password')
      } else {
        setError(errorText(e))
        setBusy(false)
      }
    }
  }

  // The mapped profile is signed in like a profile press: straight in without a password, else the
  // password step for that profile. Not after "Switch user" (the person is choosing).
  useEffect(() => {
    if (step !== 'users' || !users || !mapped || triedMapped.current) return
    triedMapped.current = true
    if (!autoProfileAllowed()) return
    const u = users.find((x) => sameProfile(x.name, mapped))
    if (u) pickProfile(u.name)
  }, [step, users, mapped])

  // Quick Connect: wait for the code to be approved on another device.
  useEffect(() => {
    if (step !== 'users' || !qc || !server) return
    let stopped = false
    let inFlight = false
    const timer = setInterval(() => {
      if (inFlight) return
      inFlight = true
      quickConnectPoll(server.url, clientInfo(), qc).then(
        (s) => {
          inFlight = false
          if (s && !stopped) {
            stopped = true
            clearInterval(timer)
            finish(s)
          }
        },
        () => { inFlight = false },
      )
    }, QC_POLL_MS)
    return () => {
      stopped = true
      clearInterval(timer)
    }
  }, [step, qc, server])

  // Each step (and the user list arriving) starts on its main control.
  // A field that already took the focus itself (web) keeps it.
  useEffect(() => {
    const a = document.activeElement
    if (!(a && a.tagName === 'INPUT')) focusFirst()
  }, [step, users === null])

  const go = (s: Step) => {
    setError('')
    setBusy(false)
    setPassword('')
    setStep(s)
  }

  useKeys((a) => {
    if (a !== 'back') return false
    if (step === 'password' || step === 'manual') go('users')
    else if (step === 'users') go('address')
    else return false
    return true
  }, true)

  let body
  if (step === 'probing') {
    body = <Spinner />
  } else if (step === 'address') {
    body = (
      <div class="connect-panel">
        <h1 class="connect-title">Connect to your server</h1>
        <p class="connect-hint">The address of your Terminal or Jellyfin server, for example 192.168.1.20</p>
        <TextField
          value={address}
          onInput={setAddress}
          onSubmit={connect}
          placeholder="Server address"
          first={!address}
          autoFocus={!isTizen}
        />
        <div class="connect-actions">
          <Button primary first={!!address} onClick={connect} disabled={busy}>{busy ? 'Connecting…' : 'Connect'}</Button>
        </div>
        {busy ? <Spinner /> : null}
      </div>
    )
  } else if (step === 'users' && server) {
    body = (
      <div class="connect-panel connect-wide">
        <h1 class="connect-title">Who's watching?</h1>
        <p class="connect-hint">{server.name}</p>
        <div class="connect-users-layout">
          <div class="profiles">
            {users === null ? <Spinner /> : users.map((u, i) => (
              <button
                type="button"
                key={u.id}
                class="profile"
                data-f=""
                data-f-first={i === 0 ? '' : undefined}
                tabIndex={-1}
                onClick={() => pickProfile(u.name)}
              >
                <span class="profile-avatar">{initial(u.name)}</span>
                <span class="profile-name">{u.name}</span>
              </button>
            ))}
            {users !== null ? (
              <button
                type="button"
                class="profile"
                data-f=""
                data-f-first={users.length ? undefined : ''}
                tabIndex={-1}
                onClick={() => { setUser(''); go('manual') }}
              >
                <span class="profile-avatar profile-other">+</span>
                <span class="profile-name">Other user</span>
              </button>
            ) : null}
          </div>
          {qc ? (
            <div class="quick-connect">
              <div class="qc-label">Quick Connect</div>
              <div class="qc-code no-liga">{qc.code}</div>
              <p class="connect-hint">Approve this code in Jellyfin: Settings → Quick Connect</p>
            </div>
          ) : null}
        </div>
        <div class="connect-actions">
          <Button onClick={() => go('address')}>Change server</Button>
        </div>
        {busy ? <Spinner /> : null}
      </div>
    )
  } else if (step === 'password') {
    body = (
      <div class="connect-panel">
        <h1 class="connect-title">{user}</h1>
        <p class="connect-hint">Enter your password</p>
        <TextField
          type="password"
          value={password}
          onInput={setPassword}
          onSubmit={() => signIn(user, password)}
          placeholder="Password"
          first
          autoFocus={!isTizen}
        />
        <div class="connect-actions">
          <Button primary onClick={() => signIn(user, password)} disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</Button>
          <Button onClick={() => go('users')}>Back</Button>
        </div>
      </div>
    )
  } else {
    body = (
      <div class="connect-panel">
        <h1 class="connect-title">Sign in</h1>
        <p class="connect-hint">{server ? server.name : ''}</p>
        <TextField value={user} onInput={setUser} placeholder="User name" first autoFocus={!isTizen} />
        <div class="field-gap" />
        <TextField
          type="password"
          value={password}
          onInput={setPassword}
          onSubmit={() => signIn(user.trim(), password)}
          placeholder="Password"
        />
        <div class="connect-actions">
          <Button primary onClick={() => signIn(user.trim(), password)} disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</Button>
          <Button onClick={() => go('users')}>Back</Button>
        </div>
      </div>
    )
  }

  return (
    <ScreenFrame active={true} class="ui connect">
      <div class="connect-brand">
        <span class="connect-mark" aria-hidden="true" dangerouslySetInnerHTML={{ __html: markSvg }} />
        Terminal
      </div>
      <div class="connect-body" data-vscroll="">
        {body}
        {error ? <p class="connect-error">{error}</p> : null}
      </div>
    </ScreenFrame>
  )
}

