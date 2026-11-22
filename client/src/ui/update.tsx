// TV app updates (see src/shell.ts and shells/tizen/boot.js): the background check after
// start, the "Update available" dialog and the "TV app" panel in Settings. Inert on the web.

import { useEffect, useRef, useState } from 'preact/hooks'
import { useApp, useKeys } from './app'
import { Button, errorText } from './components'
import { focusEl, focusFirst, popScope, pushScope } from './focus'
import {
  AUTO_CHECK_DELAY_MS, autoCheckDue, decideUpdate, describeShell, fetchManifest, installUpdate, shellInfo,
} from '../shell'
import type { Manifest, UpdateDecision } from '../shell'

interface Prompt {
  kind: 'update' | 'reinstall'
  manifest: Manifest
}

// Module state: one app session (the page) has one host.
let server = ''
let lastCheck = 0
/** "Later" pressed for this version: no automatic prompt again until the next start. */
let dismissed: string | null = null
let showPrompt: ((p: Prompt) => void) | null = null

const RECHECK_TICK_MS = 30 * 60 * 1000

/** Checks the server; opens the dialog for an update or a needed reinstall. */
export async function checkForUpdates(manual: boolean): Promise<UpdateDecision> {
  const s = shellInfo()
  if (!s) throw new Error('Updates need the TV app')
  if (!server) throw new Error('Updates need the Terminal server')
  lastCheck = Date.now()
  const m = await fetchManifest(server)
  const d = decideUpdate(
    m,
    { shell: s.shell, version: s.version, built: s.built, fonts: s.bundled.fonts || [], bad: s.bad || [] },
    { manual, dismissed },
  )
  if ((d.kind === 'update' || d.kind === 'reinstall') && showPrompt) showPrompt({ kind: d.kind, manifest: m })
  return d
}

/**
 * Mounted once in Main. `companionUrl` is the Terminal server ('' without one); `hold` keeps a
 * prompt back while video plays.
 */
export function UpdateHost(props: { companionUrl: string; hold: boolean }) {
  const { toast } = useApp()
  const [prompt, setPrompt] = useState<Prompt | null>(null)
  server = props.companionUrl

  useEffect(() => {
    const s = shellInfo()
    if (!s) return
    showPrompt = setPrompt
    if (s.rolledBack) toast('The last TV app update did not start, so the previous version is running')
    if (!props.companionUrl) return () => { showPrompt = null }
    const auto = () => {
      if (!autoCheckDue(lastCheck, Date.now())) return
      checkForUpdates(false).catch(() => undefined) // a failed background check stays silent
    }
    const first = window.setTimeout(auto, AUTO_CHECK_DELAY_MS)
    const tick = window.setInterval(auto, RECHECK_TICK_MS)
    return () => {
      window.clearTimeout(first)
      window.clearInterval(tick)
      showPrompt = null
    }
  }, [props.companionUrl])

  if (!prompt || props.hold) return null
  return (
    <UpdateDialog
      prompt={prompt}
      onClose={(later) => {
        if (later) dismissed = prompt.manifest.version
        setPrompt(null)
      }}
    />
  )
}

function UpdateDialog(props: { prompt: Prompt; onClose: (later: boolean) => void }) {
  const { prompt } = props
  const layer = useRef<HTMLDivElement>(null)
  const opener = useRef<HTMLElement | null>(document.activeElement as HTMLElement | null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const alive = useRef(true)

  useEffect(() => {
    const el = layer.current
    if (!el) return
    pushScope(el)
    focusFirst()
    return () => {
      alive.current = false
      popScope(el)
      const o = opener.current
      if (!(o && document.body.contains(o) && o.offsetWidth > 0 && focusEl(o))) focusFirst()
    }
  }, [])

  useKeys((a) => {
    if (a !== 'back') return false
    if (!busy) props.onClose(true)
    return true
  }, true)

  const update = async () => {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await installUpdate(server, prompt.manifest)
      window.location.reload()
    } catch (e) {
      if (!alive.current) return
      setBusy(false)
      setError(errorText(e))
    }
  }

  const version = <span class="no-liga">{prompt.manifest.version}</span>
  return (
    <div class="sheet-layer" ref={layer}>
      <div class="sheet-backdrop dialog-backdrop" />
      {prompt.kind === 'update' ? (
        <div class="dialog" role="alertdialog">
          <h2 class="dialog-title">Update available</h2>
          <p class="dialog-text">
            Version {version} of the TV app is on your Terminal server. Updating takes a few seconds and restarts the app.
          </p>
          {error ? <p class="dialog-text">Could not update: {error}</p> : null}
          <div class="dialog-actions">
            <Button first onClick={() => props.onClose(true)} disabled={busy}>Later</Button>
            <Button primary icon="download" onClick={update} disabled={busy}>{busy ? 'Updating…' : 'Update now'}</Button>
          </div>
        </div>
      ) : (
        <div class="dialog" role="alertdialog">
          <h2 class="dialog-title">A new TV app is needed</h2>
          <p class="dialog-text">
            Version {version} needs a newer TV app than the one installed. Reinstall Terminal with Apps2Samsung
            (see the Samsung TV section of the README); your sign-in is kept.
          </p>
          <div class="dialog-actions">
            <Button first primary onClick={() => props.onClose(true)}>OK</Button>
          </div>
        </div>
      )}
    </div>
  )
}

/** Settings > TV app. Renders nothing outside the TV app. */
export function TvAppPanel(props: { first?: boolean }) {
  const { toast } = useApp()
  const s = shellInfo()
  const [busy, setBusy] = useState(false)
  if (!s) return null

  const check = async () => {
    if (busy) return
    setBusy(true)
    try {
      const d = await checkForUpdates(true)
      if (d.kind === 'current') toast('The TV app is up to date')
    } catch (e) {
      toast('Could not check for updates: ' + errorText(e))
    }
    setBusy(false)
  }

  const reset = async () => {
    try {
      await s.clear()
      window.location.reload()
    } catch (e) {
      toast('Could not reset: ' + errorText(e))
    }
  }

  return (
    <section class="panel">
      <h2 class="panel-title">TV app</h2>
      <div class="setting">
        <div class="setting-label">
          <div class="setting-name">Version</div>
          <div class="setting-hint no-liga">{describeShell(s)}</div>
        </div>
        <div class="setting-control">
          <Button class="btn-sm" icon="download" first={props.first} onClick={check} disabled={busy || !server}>
            {busy ? 'Checking…' : 'Check for updates'}
          </Button>
          {s.source === 'cached' ? <Button class="btn-sm" onClick={reset}>Use bundled version</Button> : null}
        </div>
      </div>
      {!server ? <div class="list-empty">Updates come from the Terminal server; you are connected to the media server directly.</div> : null}
    </section>
  )
}
