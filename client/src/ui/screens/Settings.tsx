// Settings: the profile (who is signed in, switch user / sign out; it left the nav), playback
// defaults (per-library languages, trailer quality), library cleanup (auto-remove of watched
// media, done by the Terminal server), adding, streaming services, and the TV / Windows app panels.

import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import type { ComponentChildren } from 'preact'
import { DEFAULT_SETTINGS } from '../../api/companion'
import type { ArrOptionSet, ExtrasSettings, PendingRemoval, RemovalLogEntry, RequestOptions, SeriesMonitor, StreamingService } from '../../api/companion'
import type { UserSummary } from '../../api/types'
import { LANGUAGES, NO_PREFS, languageLabel } from '../../player/tracks'
import type { TrackPrefs } from '../../player/tracks'
import { ScreenFrame, VERSION, useApp } from '../app'
import { Button, Message, Spinner, errorText, initial } from '../components'
import { ensureFocus } from '../focus'
import { isTizen, isWindowsApp } from '../../platform'
import { TvAppPanel } from '../update'
import { AccountPanel, UsersPanel } from '../auth-ui'
import { DismissedPanel } from '../dismissed'
import { LetterboxdPanel } from '../letterboxd-settings'
import { createAuthClient } from '../transit/src/auth/auth'
import { transitDeviceKey } from '../../auth'

const LANG_CODES = LANGUAGES.map((l) => l.code)
const AUDIO_OPTIONS = [''].concat(LANG_CODES)
const SUBTITLE_OPTIONS = ['', 'off'].concat(LANG_CODES)
const MIN_DAYS = 1
const MAX_DAYS = 60
const SAVE_DELAY_MS = 600
const SEASON_MODES: { id: SeriesMonitor; label: string }[] = [
  { id: 'all', label: 'All' }, { id: 'first', label: 'First' }, { id: 'latest', label: 'Latest' },
]

function optionLabel(code: string, auto = 'Auto'): string {
  if (!code) return auto
  if (code === 'off') return 'Off'
  return languageLabel(code)
}

function nextOf(list: string[], current: string): string {
  const i = list.indexOf(current)
  return list[(i + 1) % list.length]
}

function shortDate(iso: string): string {
  const d = new Date(iso)
  if (isNaN(d.getTime())) return ''
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  return months[d.getMonth()] + ' ' + d.getDate()
}

function Setting(props: { name: string; hint?: string; children: ComponentChildren }) {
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

/** The signed-in Jellyfin user: picture (else the initial), name, and Switch user / sign out. */
function ProfilePanel() {
  const { api, extras, signOut } = useApp()
  const [broken, setBroken] = useState(false)
  const image = api.userImageUrl
  return (
    <section class="panel">
      <h2 class="panel-title">Profile</h2>
      <div class="setting setting-profile">
        <div class="setting-label setting-user">
          <span class="avatar" aria-hidden="true">
            {initial(api.userName)}
            {image && !broken ? <img class="avatar-img" src={image} alt="" onError={() => setBroken(true)} /> : null}
          </span>
          <div class="setting-user-text">
            <div class="setting-name">{api.userName}</div>
            <div class="setting-hint">{'Terminal ' + VERSION + (extras.shared ? ' · with the Terminal server' : ' · media server only')}</div>
          </div>
        </div>
        <div class="setting-control">
          <Button class="btn-sm" icon="log-out" first onClick={signOut}>Switch user / sign out</Button>
        </div>
      </div>
    </section>
  )
}

export function SettingsScreen(props: { active: boolean }) {
  const { api, extras, features, libraries, toast, companionUrl } = useApp()
  // The PIN gate's account and users panels talk to the companion (the page's origin on the web).
  const auth = useMemo(() => (extras.shared ? createAuthClient(companionUrl, transitDeviceKey()) : null), [extras, companionUrl])
  const [prefs, setPrefs] = useState<{ [id: string]: TrackPrefs }>({})
  const [settings, setSettings] = useState<ExtrasSettings>(DEFAULT_SETTINGS)
  // Playback and cleanup settings come from the server; until they are in, or when they
  // failed, those panels show a spinner or an error with Retry instead of defaults.
  const [status, setStatus] = useState<'loading' | 'ok' | 'error'>('loading')
  const [loadError, setLoadError] = useState('')
  const loaded = status !== 'loading'
  const [users, setUsers] = useState<UserSummary[]>([])
  const [pending, setPending] = useState<PendingRemoval[] | null>(null)
  const [log, setLog] = useState<RemovalLogEntry[] | null>(null)
  const saveTimer = useRef(0)
  const unsaved = useRef<Partial<ExtrasSettings>>({})
  const admin = features.isAdmin
  const adding = extras.shared && features.request && admin
  const [options, setOptions] = useState<RequestOptions | null>(null)
  const [optionsError, setOptionsError] = useState('')
  const cleanup = extras.shared && features.autoRemove && admin
  // Which Argentina streaming services the admin has: titles on them are flagged on cards.
  const streaming = extras.shared && admin && (features.request || features.trending)
  const [services, setServices] = useState<StreamingService[] | null>(null)
  const [servicesError, setServicesError] = useState('')

  const load = () => {
    setStatus('loading')
    Promise.all([extras.libraryPrefs(), extras.settings()]).then(
      (r) => {
        setPrefs(r[0])
        setSettings(r[1])
        setStatus('ok')
      },
      (e) => {
        setLoadError(errorText(e))
        setStatus('error')
      },
    )
  }
  useEffect(load, [])

  useEffect(() => {
    if (!cleanup) return
    api.users().then(setUsers, () => setUsers([{ id: api.userId, name: api.userName }]))
    extras.pendingRemovals().then(setPending, () => setPending([]))
    extras.removalLog().then(setLog, () => setLog([]))
  }, [cleanup])

  useEffect(() => {
    if (!adding) return
    extras.requestOptions().then(setOptions, (e) => setOptionsError(errorText(e)))
  }, [adding])

  useEffect(() => {
    if (!streaming) return
    extras.streamingServices().then(setServices, (e) => setServicesError(errorText(e)))
  }, [streaming])

  useEffect(() => {
    if (props.active) ensureFocus()
  }, [props.active, loaded, services])

  useEffect(() => () => window.clearTimeout(saveTimer.current), [])

  const savePrefs = (libraryId: string, next: TrackPrefs) => {
    const before = prefs
    setPrefs(Object.assign({}, prefs, { [libraryId]: next }))
    extras.saveLibraryPrefs(libraryId, next).catch((e) => {
      setPrefs(before)
      toast('Could not save: ' + errorText(e))
    })
  }

  /** Optimistic; changes in quick succession (the days stepper) go out as one request. */
  const change = (partial: Partial<ExtrasSettings>, delay?: number) => {
    const before = settings
    setSettings(Object.assign({}, settings, partial))
    unsaved.current = Object.assign({}, unsaved.current, partial)
    window.clearTimeout(saveTimer.current)
    saveTimer.current = window.setTimeout(() => {
      const body = unsaved.current
      unsaved.current = {}
      extras.saveSettings(body).then(
        () => {
          if (body.autoRemoveEnabled !== undefined || body.autoRemoveDays !== undefined || body.ownerUserId !== undefined) {
            extras.pendingRemovals().then(setPending, () => undefined)
          }
        },
        (e) => {
          setSettings(before)
          toast('Could not save: ' + errorText(e))
        },
      )
    }, delay || 0)
  }

  const addGroup = (
    label: string, set: ArrOptionSet | null, profileId: number | null, root: string | null,
    saveProfile: (id: number) => void, saveRoot: (path: string) => void,
  ) => set ? (
    <div>
      <Setting name={label + ' quality'} hint="Quality profile used when adding.">
        {set.profiles.map((p) => (
          <Button key={p.id} class={'btn-sm btn-chip' + (profileId === p.id ? ' is-current' : '')} onClick={() => saveProfile(p.id)}>{p.name}</Button>
        ))}
      </Setting>
      <Setting name={label + ' folder'} hint="Where new titles are stored.">
        {set.roots.map((r) => (
          <Button key={r.path} class={'btn-sm btn-chip no-liga' + (root === r.path ? ' is-current' : '')} onClick={() => saveRoot(r.path)}>{r.path}</Button>
        ))}
      </Setting>
    </div>
  ) : null

  const days = settings.autoRemoveDays
  const setDays = (d: number) => change({ autoRemoveDays: Math.max(MIN_DAYS, Math.min(MAX_DAYS, d)) }, SAVE_DELAY_MS)

  return (
    <ScreenFrame active={props.active} class="ui">
      <div class="page" data-vscroll="">
        <div class="settings">
          <h1 class="page-title">Settings</h1>

          <ProfilePanel />
          {auth ? <AccountPanel client={auth} /> : null}
          {auth && !isTizen ? <UsersPanel client={auth} jellyfin /> : null}

          {status === 'loading' ? <Spinner /> : null}
          {status === 'error' ? (
            <section class="panel">
              <Message error title="Can’t load settings" text={loadError} onRetry={load} first />
            </section>
          ) : null}

          {status === 'ok' ? <section class="panel">
            <h2 class="panel-title">Playback</h2>
            <p class="panel-text">
              Default audio and subtitle languages for each library. Picking a track in the player still wins for that show.
            </p>
            {libraries.map((l) => {
              const p = prefs[l.id] || NO_PREFS
              return (
                <Setting key={l.id} name={l.title}>
                  <Button class="btn-sm" onClick={() => savePrefs(l.id, { audio: nextOf(AUDIO_OPTIONS, p.audio), subtitles: p.subtitles })}>
                    Audio: {optionLabel(p.audio)}
                  </Button>
                  <Button class="btn-sm" onClick={() => savePrefs(l.id, { audio: p.audio, subtitles: nextOf(SUBTITLE_OPTIONS, p.subtitles) })}>
                    Subtitles: {optionLabel(p.subtitles, 'Default (English, CC first)')}
                  </Button>
                </Setting>
              )
            })}
            {!libraries.length ? <div class="list-empty">No libraries loaded yet.</div> : null}
            {features.trailers ? (
              <Setting
                name="Trailer and recap quality"
                hint={admin ? '4K is VP9 and only for browsers that play it; TVs use 1080p at most (H.264 + AAC). If a quality fails it steps down. Data saver starts faster and can be skipped through.' : 'Only an administrator can change this.'}
              >
                {(['2160', '1080', '720', 'low'] as const).map((q) => (
                  <Button
                    key={q}
                    class={'btn-sm btn-chip' + (settings.trailerQuality === q ? ' is-current' : '')}
                    disabled={!admin}
                    onClick={() => change({ trailerQuality: q })}
                  >
                    {q === '2160' ? '4K' : q === '1080' ? '1080p' : q === '720' ? '720p' : 'Data saver'}
                  </Button>
                ))}
              </Setting>
            ) : null}
          </section> : null}

          {status === 'ok' ? <section class="panel">
            <h2 class="panel-title">Library cleanup</h2>
            <p class="panel-text">
              Removes movies and episodes some days after they were watched. Off until you turn it on.
              Removal deletes files through Radarr/Sonarr and stops them from downloading again.
            </p>
            {!extras.shared ? (
              <div class="list-empty">Cleanup, deleting and trailers need the Terminal server. You are connected to the media server directly.</div>
            ) : !features.autoRemove ? (
              <div class="list-empty">The Terminal server has no Radarr/Sonarr connection (or no media server key) set up, so this is unavailable.</div>
            ) : !admin ? (
              <div class="list-empty">Only an administrator can change cleanup.</div>
            ) : (
              <div>
                <Setting
                  name="Auto-remove watched media"
                  hint={settings.autoRemoveEnabled ? 'Watched items are removed after the delay below.' : 'Nothing is removed.'}
                >
                  <Button
                    class={'btn-sm' + (settings.autoRemoveEnabled ? ' is-on' : '')}
                    onClick={() => change({ autoRemoveEnabled: !settings.autoRemoveEnabled })}
                  >
                    <span class={'toggle' + (settings.autoRemoveEnabled ? ' is-on' : '')}><span /></span>
                    {settings.autoRemoveEnabled ? 'On' : 'Off'}
                  </Button>
                </Setting>
                <Setting name="Remove after" hint="Days after the item was watched.">
                  <Button class="btn-sm btn-icon" icon="minus" label="Fewer days" disabled={days <= MIN_DAYS} onClick={() => setDays(days - 1)} />
                  <span class="stepper-value">{days} {days === 1 ? 'day' : 'days'}</span>
                  <Button class="btn-sm btn-icon" icon="plus" label="More days" disabled={days >= MAX_DAYS} onClick={() => setDays(days + 1)} />
                </Setting>
                <Setting name="Whose watching counts" hint="Items count as watched when this profile has watched them.">
                  {users.map((u) => (
                    <Button
                      key={u.id}
                      class={'btn-sm btn-chip' + (settings.ownerUserId === u.id ? ' is-current' : '')}
                      onClick={() => change({ ownerUserId: u.id })}
                    >
                      {u.id === api.userId ? u.name + ' (me)' : u.name}
                    </Button>
                  ))}
                </Setting>

                <h3 class="section-title">Coming up</h3>
                <div class="list">
                  {pending === null ? <div class="list-empty">Loading…</div> : null}
                  {pending && !pending.length ? <div class="list-empty">Nothing is due for removal.</div> : null}
                  {(pending || []).map((r) => (
                    <div key={r.itemId} class="list-item">
                      <span class="list-main">
                        {r.title}
                        {r.kept ? <span class="badge badge-success">Kept</span> : null}
                      </span>
                      <span class="list-side">{r.kept ? 'skipped' : 'removes ' + shortDate(r.removeAt)}</span>
                    </div>
                  ))}
                </div>
                <h3 class="section-title">Recently removed</h3>
                <div class="list">
                  {log === null ? <div class="list-empty">Loading…</div> : null}
                  {log && !log.length ? <div class="list-empty">Nothing removed yet.</div> : null}
                  {(log || []).slice(0, 20).map((r) => (
                    <div key={r.itemId + r.removedAt} class="list-item">
                      <span class="list-main">
                        {r.title}
                        <span class="badge">{r.reason === 'auto' ? 'Auto' : 'By ' + r.by}</span>
                      </span>
                      <span class="list-side">{shortDate(r.removedAt)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section> : null}

          {status === 'ok' && adding ? <section class="panel">
            <h2 class="panel-title">Adding</h2>
            <p class="panel-text">
              Pressing a title in Search adds it to Radarr or Sonarr straight away, with these choices.
            </p>
            {!options && !optionsError ? <Spinner /> : null}
            {optionsError ? <div class="list-empty">Can't load the options: {optionsError}</div> : null}
            {options ? (
              <div>
                {addGroup('Movie', options.movie, settings.movieProfileId != null ? settings.movieProfileId : options.defaults.movieProfileId,
                  settings.movieRootFolder || options.defaults.movieRootFolder,
                  (id) => change({ movieProfileId: id }), (path) => change({ movieRootFolder: path }))}
                {addGroup('Series', options.series, settings.seriesProfileId != null ? settings.seriesProfileId : options.defaults.seriesProfileId,
                  settings.seriesRootFolder || options.defaults.seriesRootFolder,
                  (id) => change({ seriesProfileId: id }), (path) => change({ seriesRootFolder: path }))}
                {options.series ? (
                  <Setting name="Seasons" hint="Which seasons a one-press add of a show monitors. Choose seasons… on a show picks them one time.">
                    {SEASON_MODES.map((m) => (
                      <Button key={m.id} class={'btn-sm btn-chip' + (settings.seriesMonitor === m.id ? ' is-current' : '')} onClick={() => change({ seriesMonitor: m.id })}>{m.label}</Button>
                    ))}
                  </Setting>
                ) : null}
                {!options.movie && !options.series ? <div class="list-empty">Neither Radarr nor Sonarr is set up.</div> : null}
              </div>
            ) : null}
          </section> : null}

          {status === 'ok' && streaming ? <section class="panel">
            <h2 class="panel-title">Streaming services</h2>
            <p class="panel-text">Titles on these are flagged and left out of the Letterboxd auto-download list.</p>
            {!services && !servicesError ? <Spinner /> : null}
            {servicesError ? <div class="list-empty">Can't load the services: {servicesError}</div> : null}
            {services ? (
              <div class="svc-list">
                {services.map((s) => {
                  const on = settings.streamingServices.indexOf(s.id) >= 0
                  return (
                    <Button
                      key={s.id}
                      class={'btn-sm btn-chip svc-chip' + (on ? ' is-current' : '')}
                      onClick={() => change({
                        streamingServices: on ? settings.streamingServices.filter((x) => x !== s.id) : settings.streamingServices.concat([s.id]),
                      }, 400)}
                    >
                      {s.logoUrl ? <img class="provider-logo" src={s.logoUrl} alt="" /> : null}
                      {s.name}
                    </Button>
                  )
                })}
                {!services.length ? <div class="list-empty">No services came back from TMDB.</div> : null}
              </div>
            ) : null}
          </section> : null}

          {status === 'ok' ? <DismissedPanel /> : null}

          <LetterboxdPanel />

          {isWindowsApp ? (
            <section class="panel">
              <h2 class="panel-title">Windows app</h2>
              <p class="panel-text">
                This window only shows the Terminal server at <span class="no-liga">{window.location.origin}</span>; nothing runs on this PC.
                To point it at another server, set <span class="no-liga">"server"</span> in <span class="no-liga">%LOCALAPPDATA%\Terminal\terminal.json</span> and restart. F11 toggles fullscreen.
              </p>
            </section>
          ) : null}

          <TvAppPanel noServerText="Updates come from the Terminal server; you are connected to the media server directly." />

        </div>
      </div>
    </ScreenFrame>
  )
}
