// A movie or show that may not be in the library: artwork, facts, synopsis, trailer and recaps,
// cast, and (for an admin) Add / Cancel download with live progress. Laid out like the
// library's Detail page and sharing its styles.

import { useEffect, useRef, useState } from 'preact/hooks'
import type { DiscoverDetail, DiscoverItem, DiscoverState, Progress, SeasonChoice, SeriesMonitor } from '../../api/companion'
import { ScreenFrame, useApp } from '../app'
import { Button, Row, errorText, initial, runtime } from '../components'
import { shown, useAdd } from '../discover'
import { bytesText, discoverKey, etaText, progressMessage } from '../discover-state'
import { useDismissed } from '../dismissed'
import { ensureFocus } from '../focus'
import { SeasonSheet } from '../season-picker'
import { providerLabel } from '../providers'
import { LetterboxdBlock } from '../letterboxd'

const POLL_MS = 5000
const ARM_MS = 3000

function CastCard(props: { name: string; role: string | null; photoUrl: string | null }) {
  const [bad, setBad] = useState(false)
  const initials = props.name.split(' ').filter((p) => !!p).slice(0, 2).map(initial).join('')
  return (
    <div class="card card-person" data-f="" tabIndex={-1}>
      <div class="card-box">
        {props.photoUrl && !bad
          ? <img class="card-img" src={props.photoUrl} alt="" onError={() => setBad(true)} />
          : <div class="card-fallback">{initials}</div>}
      </div>
      <div class="card-meta">
        <div class="card-title">{props.name}</div>
        <div class="card-sub">{props.role || ''}</div>
      </div>
    </div>
  )
}

function ProgressPanel(props: { progress: Progress }) {
  const p = props.progress
  const bits: string[] = []
  if (p.percent != null) bits.push(Math.round(p.percent) + '%')
  const eta = etaText(p.etaSeconds)
  if (eta) bits.push(eta)
  const left = bytesText(p.leftBytes)
  if (left) bits.push(left + ' left')
  if (p.episodes) bits.push(p.episodes + (p.episodes === 1 ? ' episode' : ' episodes'))
  return (
    <div class="dl-panel" data-keep="">
      <div class="dl-title">{progressMessage(p)}</div>
      {p.percent != null
        ? <div class={'progress progress-lg' + (p.status === 'failed' ? ' progress-danger' : '')}><div class="progress-fill" style={{ width: Math.max(0, Math.min(100, p.percent)) + '%' }} /></div>
        : null}
      {bits.length ? <div class="dl-sub no-liga">{bits.join(' · ')}</div> : null}
    </div>
  )
}

export function DiscoverDetail(props: { active: boolean; item: DiscoverItem; pickSeasons?: boolean }) {
  const { api, extras, features, nav, toast } = useApp()
  const [detail, setDetail] = useState<DiscoverDetail | null>(null)
  const [failed, setFailed] = useState('')
  const [busy, setBusy] = useState('')
  const [armed, setArmed] = useState(false)
  const armTimer = useRef(0)
  const bgRef = useRef<HTMLDivElement>(null)
  const [dim, setDim] = useState(false)
  const [picker, setPicker] = useState(false)
  const [monitor, setMonitor] = useState<SeriesMonitor>('all')
  const autoPick = useRef(!!props.pickSeasons)

  const base: DiscoverItem = detail || props.item
  const live = detail && detail.state === 'downloading' ? [detail] : []
  const add = useAdd(discoverKey(props.item), live)
  const state: DiscoverState = detail && detail.state === 'available' ? 'available' : add.stateOf(base)
  const progress = add.progressOf(base)
  const isSeries = base.kind === 'series'
  const dismissed = useDismissed()
  const canDismiss = features.trending && features.isAdmin && base.tmdbId != null && state !== 'available'
  const isHidden = canDismiss && dismissed.hidden(base)

  const load = () => extras.discoverDetail(props.item).then(
    (d) => { setDetail(d); setFailed('') },
    (e) => { setFailed(errorText(e)) },
  )
  useEffect(() => {
    let live = true
    extras.discoverDetail(props.item).then(
      (d) => { if (live) setDetail(d) },
      (e) => { if (live) setFailed(errorText(e)) },
    )
    return () => { live = false }
  }, [])
  useEffect(() => () => window.clearTimeout(armTimer.current), [])

  useEffect(() => {
    if (props.active) ensureFocus()
  }, [!!detail, state, isHidden])

  // Progress moves on the server; ask again every 5 s while this page is in view.
  useEffect(() => {
    if (!props.active || state !== 'downloading') return
    let alive = true
    let timer = 0
    const tick = () => {
      timer = window.setTimeout(() => {
        extras.discoverDetail(props.item).then(
          (d) => { if (alive) setDetail(d) },
          () => undefined,
        ).then(() => { if (alive) tick() })
      }, POLL_MS)
    }
    tick()
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [props.active, state === 'downloading'])

  // The artwork dims once the page scrolls past the header, as on the library page.
  useEffect(() => {
    const host = bgRef.current && bgRef.current.parentElement
    if (!host) return
    const onScroll = (e: Event) => {
      const t = e.target as HTMLElement
      if (t && t.hasAttribute && t.hasAttribute('data-vscroll')) setDim(t.scrollTop > t.clientHeight * 0.35)
    }
    host.addEventListener('scroll', onScroll, true)
    return () => host.removeEventListener('scroll', onScroll, true)
  }, [])

  const withBusy = async (what: string, fn: () => Promise<void>) => {
    if (busy) return
    setBusy(what)
    try {
      await fn()
    } catch (e) {
      toast(errorText(e))
    }
    setBusy('')
  }

  const openLibrary = () => withBusy('open', async () => {
    const m = await api.findByProviderIds(base.kind, { tmdb: base.tmdbId, tvdb: base.tvdbId }, base.title)
    if (m) nav.push({ name: 'detail', id: m.id })
    else toast('Not in the library yet: the media server has not scanned it')
  })

  const trailers = detail ? detail.trailers : []
  const openTrailer = () => {
    if (!trailers.length) return
    nav.push({
      name: 'trailer',
      title: base.title,
      sources: trailers.map((t) => ({ kind: 'youtube' as const, youtubeId: t.youtubeId, name: t.name || 'Trailer' })),
    })
  }

  const season = detail && detail.seasonCount ? detail.seasonCount : undefined
  const openRecaps = () => withBusy('recaps', async () => {
    const list = await extras.discoverRecaps(base, season)
    if (!list.length) {
      toast('No recap found for ' + base.title)
      return
    }
    nav.push({
      name: 'trailer',
      title: base.title + (season ? ' · Season ' + season + ' recap' : ' recap'),
      sources: list.map((r) => ({ kind: 'youtube' as const, youtubeId: r.youtubeId, name: r.title, note: r.channel })),
    })
  })

  const cancelDownload = () => {
    if (!armed) {
      setArmed(true)
      window.clearTimeout(armTimer.current)
      armTimer.current = window.setTimeout(() => setArmed(false), ARM_MS)
      return
    }
    window.clearTimeout(armTimer.current)
    setArmed(false)
    add.cancel(shown(base, state, progress), () => { load() })
  }

  const openPicker = () => {
    extras.settings().then((s) => setMonitor(s.seriesMonitor), () => undefined).then(() => setPicker(true))
  }
  const addWith = (choice: SeasonChoice) => add.add(base, () => { load() }, choice)

  // Opened from "Choose seasons…": the sheet comes up once the seasons are known.
  useEffect(() => {
    if (!detail || !autoPick.current) return
    autoPick.current = false
    if (state === 'none' && isSeries) openPicker()
  }, [!!detail])

  const backButton = <Button class="btn-icon detail-back" icon="chevron-left" label="Back" onClick={nav.back} />

  // ---- action row ----
  const buttons = []
  if (state === 'none') {
    buttons.push(<Button key="add" primary first icon="plus" onClick={() => (isSeries ? openPicker() : add.add(base, () => { load() }))}>Add</Button>)
  } else if (state === 'downloading') {
    buttons.push(
      <Button key="cancel" first class={armed ? 'btn-danger' : ''} icon="close" onClick={cancelDownload}>
        {armed ? 'Press again to cancel' : 'Cancel download'}
      </Button>,
    )
  } else {
    buttons.push(<Button key="open" primary first icon="play" onClick={openLibrary} disabled={busy === 'open'}>Open in library</Button>)
  }
  if (features.trailers && trailers.length) {
    buttons.push(<Button key="trailer" class="btn-secondary" icon="film" onClick={openTrailer}>Trailer</Button>)
  }
  if (isSeries && features.recaps) {
    buttons.push(<Button key="recaps" icon="history" onClick={openRecaps} disabled={busy === 'recaps'}>Recaps</Button>)
  }

  if (isHidden) {
    buttons.push(
      <Button key="restore" class="btn-ghost" icon="undo" onClick={() => {
        if (base.tmdbId != null) dismissed.restore(base.kind, base.tmdbId).then((ok) => { if (ok) toast('Restored ' + base.title) })
      }}>Hidden · Restore</Button>,
    )
  } else if (canDismiss) {
    const hide = (reason: 'watched' | 'not_interested') => () => {
      dismissed.dismiss(base, reason)
      nav.back()
    }
    buttons.push(<Button key="watched" class="btn-ghost" icon="check-circle" onClick={hide('watched')}>Watched</Button>)
    buttons.push(<Button key="not-interested" class="btn-ghost" icon="eye-off" onClick={hide('not_interested')}>Not interested</Button>)
  }

  // ---- facts ----
  const chips: { text: string; cls?: string }[] = []
  if (base.year) chips.push({ text: String(base.year) })
  if (detail) {
    if (!isSeries && detail.runtimeMinutes) chips.push({ text: runtime(detail.runtimeMinutes * 60000) })
    if (isSeries && detail.seasonCount) chips.push({ text: detail.seasonCount + (detail.seasonCount === 1 ? ' season' : ' seasons') })
    if (detail.rating) chips.push({ text: '★ ' + detail.rating.toFixed(1), cls: 'chip-accent' })
    if (detail.certification) chips.push({ text: detail.certification, cls: 'chip-outline' })
    for (const g of detail.genres.slice(0, 3)) chips.push({ text: g, cls: 'chip-outline' })
    const maker = isSeries ? detail.network : detail.studio
    if (maker) chips.push({ text: maker, cls: 'chip-outline' })
  }
  if (base.anime) chips.push({ text: 'Anime', cls: 'chip-outline' })
  const statusLine = detail ? [detail.status, detail.releaseDate].filter((x) => !!x).join(' · ') : ''

  const backdrop = (
    <div class={'backdrop' + (dim ? ' is-dim' : '')} ref={bgRef}>
      {detail && detail.backdropUrl
        ? <img class="fade-in" src={detail.backdropUrl} alt="" />
        : base.posterUrl ? <img class="fade-in" src={base.posterUrl} alt="" /> : null}
      <div class="scrim-left" />
      <div class="scrim-bottom" />
    </div>
  )

  const cast = detail ? detail.cast : []
  const providers = (detail && detail.providers) || []
  return (
    <ScreenFrame active={props.active} class="ui detail" bleed>
      {picker ? <SeasonSheet item={base} seasons={detail ? detail.seasons : []} initial={monitor} onChoose={addWith} onClose={() => setPicker(false)} /> : null}
      {backdrop}
      <div class="page" data-vscroll="">
        <div class="detail-head">
          {backButton}
          <div class="detail-info" data-keep="">
            <h1 class="detail-title">{base.title}</h1>
            {chips.length ? (
              <div class="chips">
                {chips.map((c, i) => <span key={i} class={'chip' + (c.cls ? ' ' + c.cls : '')}>{c.text}</span>)}
              </div>
            ) : null}
            {statusLine ? <p class="credits-line dl-status">{statusLine}</p> : null}
            {base.overview ? <p class="overview detail-overview">{base.overview}</p> : null}
            {failed && !detail ? <p class="credits-line">{'Details unavailable: ' + failed}</p> : null}
            {providers.length ? (
              <div class="where" data-keep="">
                <div class="where-title">Where to watch in Argentina</div>
                <div class="where-list">
                  {providers.map((p) => (
                    <span key={p.name + p.kind} class="chip chip-outline where-chip">
                      {p.logoUrl ? <img class="provider-logo" src={p.logoUrl} alt="" /> : null}
                      {providerLabel(p)}
                    </span>
                  ))}
                </div>
                <div class="where-credit">Streaming data from JustWatch</div>
              </div>
            ) : null}
            {state === 'downloading' && progress ? <ProgressPanel progress={progress} /> : null}
            <div class="actions">{buttons}</div>
            {isSeries ? null : <LetterboxdBlock tmdbId={base.tmdbId} />}
          </div>
        </div>
        {cast.length ? (
          <div class="detail-rows">
            <Row title="Cast">
              {cast.slice(0, 16).map((c, i) => <CastCard key={i} name={c.name} role={c.character} photoUrl={c.photoUrl} />)}
            </Row>
          </div>
        ) : null}
      </div>
    </ScreenFrame>
  )
}
