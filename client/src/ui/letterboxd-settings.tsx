// Settings > Letterboxd (administrators): the username and auto-download list, the daily sync,
// Sync now with progress, importing your export, what was logged, films that did not match, and
// the Radarr list address. Hidden when the server has no Letterboxd.

import { useEffect, useRef, useState } from 'preact/hooks'
import { CompanionError } from '../api/companion'
import type { LetterboxdStatus, SyncResult } from '../api/letterboxd'
import {
  DEFAULT_LIST, autoRemoveWarning, dateText, feedDisplayUrl, ratingText, resultSummary, scrapePercent, scrapeText, starString, timeText,
} from '../api/letterboxd'
import { isTizen } from '../platform'
import { useApp } from './app'
import { Button, Spinner, TextField, errorText } from './components'

const POLL_MS = 2000
const SUGGESTED_USER = 'havsham'

function Row(props: { name: string; hint?: string; children: preact.ComponentChildren }) {
  return (
    <div class="setting">
      <div class="setting-label">
        <div class="setting-name">{props.name}</div>
        {props.hint ? <div class="setting-hint">{props.hint}</div> : null}
      </div>
      <div class="setting-control">{props.children}</div>
    </div>
  )
}

export function LetterboxdPanel() {
  const { extras, features, toast } = useApp()
  const [status, setStatus] = useState<LetterboxdStatus | null>(null)
  const [hidden, setHidden] = useState(false)
  const [failed, setFailed] = useState('')
  const [user, setUser] = useState('')
  const [list, setList] = useState(DEFAULT_LIST)
  const seeded = useRef(false)
  const [busy, setBusy] = useState('')
  const [result, setResult] = useState<SyncResult | null>(null)
  const [showUnmatched, setShowUnmatched] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const on = extras.shared && features.isAdmin && features.letterboxd

  const load = () => extras.letterboxdStatus().then(
    (s) => {
      setStatus(s)
      setFailed('')
      // The fields start from the saved values (the suggested user when none is set); later polls keep what is typed.
      if (!seeded.current) {
        seeded.current = true
        setUser(s.settings.letterboxdUser || SUGGESTED_USER)
        setList(s.settings.letterboxdList || DEFAULT_LIST)
      }
    },
    (e) => {
      if (e instanceof CompanionError && (e.status === 403 || e.status === 404)) setHidden(true)
      else setFailed(errorText(e))
    },
  )
  useEffect(() => { if (on) load() }, [on])

  // While a sync or the scrape runs, look again every 2 s.
  const running = !!status && (status.running || status.scrape.running)
  useEffect(() => {
    if (!on || !running) return
    const t = window.setInterval(() => { load() }, POLL_MS)
    return () => window.clearInterval(t)
  }, [on, running])

  if (!on || hidden) return null

  const saved = status ? status.settings : null
  const dirty = !!saved && (user.trim() !== saved.letterboxdUser || list.trim() !== saved.letterboxdList)

  const save = (partial: { letterboxdUser?: string; letterboxdEnabled?: boolean; letterboxdList?: string }) =>
    extras.letterboxdSettings(partial).then(
      (s) => { setStatus((cur) => (cur ? Object.assign({}, cur, { settings: s }) : cur)); return true },
      (e) => { toast('Could not save: ' + errorText(e)); return false },
    )

  const saveFields = () => {
    if (busy) return
    const partial: { letterboxdUser?: string; letterboxdList?: string } = {}
    if (saved && user.trim() !== saved.letterboxdUser) partial.letterboxdUser = user.trim()
    if (saved && list.trim() !== saved.letterboxdList) partial.letterboxdList = list.trim() || DEFAULT_LIST
    setBusy('save')
    save(partial).then((ok) => {
      setBusy('')
      if (ok) {
        toast('Saved')
        load()
      }
    })
  }

  const toggleDaily = () => {
    if (!saved) return
    save({ letterboxdEnabled: !saved.letterboxdEnabled })
  }

  const finish = (r: SyncResult) => {
    setResult(r)
    setBusy('')
    load()
  }
  const fail = (e: unknown) => {
    setBusy('')
    toast(errorText(e))
    load()
  }

  const syncNow = () => {
    if (busy) return
    setBusy('sync')
    extras.letterboxdSync().then(finish, fail)
  }

  const pickFile = () => {
    if (!busy && file.current) file.current.click()
  }
  const upload = (e: Event) => {
    const input = e.currentTarget as HTMLInputElement
    const f = input.files && input.files[0]
    input.value = ''
    if (!f || busy) return
    setBusy('import')
    extras.letterboxdImport(f).then(finish, fail)
  }

  const clearUnmatched = () => {
    extras.letterboxdClearUnmatched().then(
      () => { setShowUnmatched(false); load() },
      (e) => toast(errorText(e)),
    )
  }

  const shownResult = result || (status ? status.lastResult : null)
  const warning = shownResult ? autoRemoveWarning(shownResult.autoRemoveWouldDelete) : ''
  const feed = status ? feedDisplayUrl(status.feedUrl) : ''
  const scrape = status ? status.scrape : null
  const pct = scrape ? scrapePercent(scrape) : null

  return (
    <section class="panel">
      <h2 class="panel-title">Letterboxd</h2>
      <p class="panel-text">
        Logs your Letterboxd diary here: films you watched are marked played, their ratings and reviews show on the movie page,
        and your watchlist becomes the Watchlist page. Films on your auto-download list are fed to Radarr.
      </p>
      {!status && !failed ? <Spinner /> : null}
      {failed ? (
        <div class="list-empty">
          {'Can’t load Letterboxd: ' + failed}
          <div><Button class="btn-sm" icon="restart" onClick={() => { setFailed(''); load() }}>Retry</Button></div>
        </div>
      ) : null}
      {status && saved ? (
        <div>
          {!status.available ? <div class="list-empty">The Terminal server has no media server key set up, so Letterboxd sync is unavailable.</div> : null}
          <Row name="Username" hint={dirty && !saved.letterboxdUser ? 'Suggested; not saved yet.' : 'Your Letterboxd profile name.'}>
            <TextField value={user} onInput={setUser} onSubmit={saveFields} placeholder="letterboxd username" />
          </Row>
          <Row name="Auto-download list" hint="The slug of the list whose films Radarr should download.">
            <TextField value={list} onInput={setList} onSubmit={saveFields} placeholder={DEFAULT_LIST} />
            <Button class="btn-sm" primary icon="check" disabled={!dirty || busy === 'save'} onClick={saveFields}>Save</Button>
          </Row>
          <Row name="Daily sync" hint={saved.letterboxdEnabled ? 'Reads your diary and lists once a day.' : 'Nothing runs by itself.'}>
            <Button class={'btn-sm' + (saved.letterboxdEnabled ? ' is-on' : '')} onClick={toggleDaily}>
              <span class={'toggle' + (saved.letterboxdEnabled ? ' is-on' : '')}><span /></span>
              {saved.letterboxdEnabled ? 'On' : 'Off'}
            </Button>
          </Row>
          <Row
            name="Sync now"
            hint={status.lastSync
              ? 'Last: ' + timeText(status.lastSync.at) + ' (' + (status.lastSync.source === 'export' ? 'export' : 'RSS') + ')'
                + (status.lastSync.error ? ', failed: ' + status.lastSync.error : '')
              : 'Not synced yet.'}
          >
            <Button class="btn-sm" primary icon="restart" disabled={!!busy || running || !status.available || !saved.letterboxdUser} onClick={syncNow}>
              {busy === 'sync' ? 'Syncing…' : 'Sync now'}
            </Button>
            {!isTizen ? (
              <Button class="btn-sm" icon="plus" disabled={!!busy || running || !status.available} onClick={pickFile}>
                {busy === 'import' ? 'Importing…' : 'Import Letterboxd export'}
              </Button>
            ) : null}
          </Row>
          {!isTizen ? <input ref={file} class="lb-file" type="file" accept=".zip,application/zip" tabIndex={-1} onChange={upload} /> : null}
          {busy === 'import' ? (
            <div class="list-empty">Importing your export. This can take a few minutes; keep this page open.<Spinner /></div>
          ) : null}
          {scrape && scrape.running ? (
            <div class="dl-panel" data-keep="">
              <div class="dl-title">{scrapeText(scrape)}</div>
              {pct != null ? <div class="progress progress-lg"><div class="progress-fill" style={{ width: pct + '%' }} /></div> : null}
            </div>
          ) : null}
          {scrape && !scrape.running && scrape.error ? <div class="list-empty">{'Reading your lists failed: ' + scrape.error}</div> : null}
          {shownResult ? (
            <div>
              <p class="panel-text">{resultSummary(shownResult)}</p>
              {shownResult.errors.map((e, i) => <p key={i} class="panel-text">{e}</p>)}
            </div>
          ) : null}
          {warning && shownResult && shownResult.autoRemoveWouldDelete ? (
            <div class="lb-warn" role="alert">
              <div class="lb-warn-title">{warning}</div>
              <div class="list">
                {shownResult.autoRemoveWouldDelete.items.map((r) => (
                  <div key={r.itemId} class="list-item">
                    <span class="list-main">{r.title}{r.kept ? <span class="badge badge-success">Kept</span> : null}</span>
                    <span class="list-side">{r.kept ? 'skipped' : 'removes ' + timeText(r.removeAt).split(',')[0]}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          <h3 class="section-title">What is logged</h3>
          <div class="chips">
            <span class="chip">{status.entries + ' logged'}</span>
            <span class="chip chip-outline">{status.fromRss + ' from RSS'}</span>
            <span class="chip chip-outline">{status.fromExport + ' from export'}</span>
            <span class="chip chip-accent">{status.marked + ' marked played'}</span>
            <span class="chip chip-outline">{status.watchlist + ' on watchlist'}</span>
            <span class="chip chip-outline">{status.list + ' on auto-download list'}</span>
          </div>

          {status.unmatched.length ? (
            <div>
              <h3 class="section-title">Not matched</h3>
              <div class="state-actions">
                <Button class="btn-sm" icon={showUnmatched ? 'chevron-up' : 'chevron-down'} onClick={() => setShowUnmatched(!showUnmatched)}>
                  {(showUnmatched ? 'Hide ' : 'Show ') + status.unmatched.length + ' films'}
                </Button>
                <Button class="btn-sm btn-danger" icon="close" onClick={clearUnmatched}>Clear</Button>
              </div>
              {showUnmatched ? (
                <div class="list">
                  {status.unmatched.slice(0, 200).map((u, i) => (
                    <div key={i} class="list-item">
                      <span class="list-main">
                        <span class="list-title">{u.name + (u.year ? ' (' + u.year + ')' : '')}</span>
                        <span class="list-sub">{[u.reason, dateText(u.watchedDate), starString(u.rating) ? starString(u.rating) + ' ' + ratingText(u.rating) : ''].filter((x) => !!x).join(' · ')}</span>
                      </span>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          {feed ? (
            <div>
              <h3 class="section-title">Radarr list</h3>
              <p class="panel-text">
                Radarr &gt; Settings &gt; Import Lists &gt; Custom list URL. The address holds a secret token, so keep it private.
              </p>
              <div class="lb-feed no-liga">{feed}</div>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}
