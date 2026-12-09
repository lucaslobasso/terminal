// A movie or a series: full-bleed artwork, facts, the action row and, for a series, its
// episodes; then cast and "More like this".

import { useEffect, useRef, useState } from 'preact/hooks'
import type { MediaItem, Page } from '../../api/types'
import type { TitleInfo, TranscodeInfo, TranscodeStatus } from '../../api/companion'
import { tvPlayability } from '../../api/playable'
import type { Playability } from '../../api/playable'
import { ENCODE_UNSUPPORTED, tvSummary } from '../tv-flag'
import { lookupKey, tmdbRefOf } from '../../api/title-lookup'
import { youtubeIdFromUrl } from '../../api/youtube'
import { rlog } from '../transit/src/shell/remote-log'
import { usePullRefresh } from '../transit/src/use-pull-refresh'
import { ScreenFrame, useApp, useKeys } from '../app'
import type { ActionsRequest } from '../app'
import { isInProgress, recapSeason } from '../actions'
import {
  Button, Card, CardContent, IMAGE_WIDTH, Message, PersonCard, Row, Spinner, VirtualGrid, endsAt, errorText, joinDot,
  remaining, runtime, useAsync, useReactivated,
} from '../components'
import { ensureFocus } from '../focus'
import { LetterboxdBlock } from '../letterboxd'
import { ratingChips } from '../ratings'
import { WhereToWatch } from '../where-to-watch'
import { tmdbIdOf } from '../../api/letterboxd'
import type { TrailerSource } from './Trailer'

interface DetailData {
  item: MediaItem
  seasons: MediaItem[]
  next: MediaItem | null
}

const NO_EPISODES: Page<MediaItem> = { items: [], total: 0 }
const CAST_MAX = 16

function seasonLabel(s: MediaItem): string {
  if (s.seasonNumber === 0) return 'Specials'
  return s.title || 'Season ' + s.seasonNumber
}

/** "S1 E3", for the play button. */
function shortCode(ep: MediaItem): string {
  const parts: string[] = []
  if (ep.seasonNumber != null) parts.push('S' + ep.seasonNumber)
  if (ep.episodeNumber != null) parts.push('E' + ep.episodeNumber)
  return parts.length ? parts.join(' ') : ep.title
}

/** The season picked by hand if it still exists, else the one holding the next episode. */
function currentSeason(d: DetailData, chosen: string): string {
  if (!d.seasons.length) return ''
  if (d.seasons.some((s) => s.id === chosen)) return chosen
  const next = d.next
  const match = next ? d.seasons.filter((s) => s.id === next.seasonId)[0] : undefined
  return (match || d.seasons[0]).id
}

/** Some episode beyond the very first has been reached, so the series counts as started. */
function seriesStarted(next: MediaItem | null): boolean {
  return !!next && (!!next.positionMs || (next.episodeNumber || 1) > 1 || (next.seasonNumber || 1) > 1)
}

const TC_POLL_MS = 5000

function transcodeLabel(status: TranscodeStatus, progress: number | null): string {
  return status === 'done' ? 'Transcoded'
    : status === 'transcoding' ? 'Transcoding' + (progress != null ? ' ' + Math.round(progress) + '%' : '')
    : status === 'queued' ? 'Queued for transcoding'
    : status === 'failed' ? 'Transcode failed'
    : 'Not transcoded yet'
}

/** The small marker on an episode card: nothing once it is transcoded. */
function transcodeMark(status: TranscodeStatus, progress: number | null): string {
  return status === 'done' ? ''
    : status === 'transcoding' ? 'Transcoding' + (progress != null ? ' ' + Math.round(progress) + '%' : '')
    : status === 'queued' ? 'Queued'
    : status === 'failed' ? 'Transcode failed'
    : 'Not transcoded'
}

function transcodeBusy(t: TranscodeInfo): boolean {
  if (t.status === 'transcoding' || t.status === 'queued') return true
  return t.episodes.some((e) => e.status === 'transcoding' || e.status === 'queued')
}

/** "Transcoded 12 / 20 episodes · 1 transcoding 42% · 3 queued". */
function transcodeSummary(t: TranscodeInfo): string {
  const run = t.episodes.filter((e) => e.status === 'transcoding')
  const queued = t.episodes.filter((e) => e.status === 'queued').length
  const failed = t.episodes.filter((e) => e.status === 'failed').length
  return joinDot([
    'Transcoded ' + t.done + ' / ' + t.total + (t.total === 1 ? ' episode' : ' episodes'),
    run.length ? run.length + ' transcoding' + (run.length === 1 && run[0].progress != null ? ' ' + Math.round(run[0].progress) + '%' : '') : '',
    queued ? queued + ' queued' : '',
    failed ? failed + ' failed' : '',
  ])
}

export function Detail(props: { active: boolean; id: string }) {
  const { api, extras, features, nav, toast, openActions } = useApp()
  const [chosenSeason, setSeasonId] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [busy, setBusy] = useState('')
  const [similar, setSimilar] = useState<MediaItem[]>([])
  const bgRef = useRef<HTMLDivElement>(null)
  const page = useRef<HTMLDivElement>(null)
  const [dim, setDim] = useState(false)
  const [tc, setTc] = useState<TranscodeInfo | null>(null)
  const [info, setInfo] = useState<TitleInfo | null>(null)
  // Episodes that the TVs cannot play as they are (judged against the Tizen caps, any device).
  const [tvBad, setTvBad] = useState<{ [id: string]: Playability }>({})

  const st = useAsync<DetailData>(async () => {
    let item = await api.item(props.id)
    // Episodes and seasons are shown as part of their series.
    if ((item.kind === 'episode' || item.kind === 'season') && item.seriesId) item = await api.item(item.seriesId)
    if (item.kind !== 'series') return { item, seasons: [], next: null }
    const both = await Promise.all([api.seasons(item.id), api.nextUp(item.id).catch(() => null)])
    return { item, seasons: both[0], next: both[1] }
  }, [props.id])
  const data = st.data
  const itemId = data ? data.item.id : ''

  const reload = (): Promise<void> => {
    setRefresh((n) => n + 1)
    return st.reload()
  }
  useReactivated(props.active, reload)
  usePullRefresh(page, reload, { enabled: props.active })

  useEffect(() => {
    if (data && props.active) ensureFocus()
  }, [data])

  useEffect(() => {
    if (!itemId) return
    let live = true
    api.similar(itemId, 16).then((list) => { if (live) setSimilar(list) }, () => undefined)
    return () => { live = false }
  }, [itemId])

  // TMDB / Letterboxd ratings and where it streams (Argentina), by the item's TMDB id.
  const itemRef = data ? tmdbRefOf(data.item) : null
  const infoKey = itemRef ? lookupKey(itemRef.kind, itemRef.tmdbId) : ''
  useEffect(() => {
    setInfo(null)
    if (!itemRef || !extras.shared) return
    let live = true
    extras.titleInfo(itemRef.kind, itemRef.tmdbId).then((i) => { if (live) setInfo(i) }, () => undefined)
    return () => { live = false }
  }, [infoKey])

  // Which episodes the TVs cannot play without re-encoding. Failures just hide the markers.
  const isSeriesItem = !!data && data.item.kind === 'series'
  useEffect(() => {
    setTvBad({})
    if (!isSeriesItem || !itemId) return
    let live = true
    api.seriesFiles(itemId).then((eps) => {
      if (!live) return
      const bad: { [id: string]: Playability } = {}
      for (const ep of eps) {
        const p = ep.video ? tvPlayability(ep.video) : null
        if (p && !p.ok) bad[ep.id] = p
      }
      setTvBad(bad)
    }, () => undefined)
    return () => { live = false }
  }, [itemId, isSeriesItem, refresh])

  // Transcode state (Unmanic): fetched once, then every 5 s while something is transcoding or queued
  // and the screen is active. Failures hide the status.
  const tcOn = features.transcode
  useEffect(() => {
    if (!tcOn || !itemId || !props.active) return
    let live = true
    let timer = 0
    const tick = () => {
      extras.transcodeStatus(itemId).then((t) => {
        if (!live) return
        setTc(t)
        if (transcodeBusy(t)) timer = window.setTimeout(tick, TC_POLL_MS)
      }, (e) => {
        if (!live) return
        setTc(null)
        rlog('detail', 'transcode status failed: ' + (e && (e as Error).message ? (e as Error).message : String(e)), 'warn')
      })
    }
    tick()
    return () => { live = false; window.clearTimeout(timer) }
  }, [tcOn, itemId, props.active, refresh])

  // The artwork dims once the page scrolls past the header, so rows stay readable over it.
  useEffect(() => {
    const host = bgRef.current && bgRef.current.parentElement
    if (!host) return
    const onScroll = (e: Event) => {
      const t = e.target as HTMLElement
      if (t && t.hasAttribute && t.hasAttribute('data-vscroll')) setDim(t.scrollTop > t.clientHeight * 0.35)
    }
    host.addEventListener('scroll', onScroll, true)
    return () => host.removeEventListener('scroll', onScroll, true)
  }, [!!data])

  const actionsFor = (): ActionsRequest | null => {
    if (!data) return null
    const it = data.item
    const series = it.kind === 'series'
    const seasonId = currentSeason(data, chosenSeason)
    return {
      item: it,
      inContinue: series ? seriesStarted(data.next) && !it.played : isInProgress(it),
      season: series ? data.seasons.filter((s) => s.id === seasonId)[0] || null : null,
      hasWatched: series ? seriesStarted(data.next) || !!it.played : undefined,
      onDone: (what) => {
        if (what === 'deleted' && (it.kind === 'movie' || it.kind === 'series')) nav.back()
        else reload()
      },
    }
  }

  // Tools / red key with the focus on a button: the actions of the movie or series itself.
  useKeys((a) => {
    if (a !== 'menu') return false
    const req = actionsFor()
    if (req) openActions(req)
    return true
  }, props.active)

  // Back on screen for touch and mouse (a remote has its Back key; hidden on the TV).
  const backButton = <Button class="btn-icon detail-back" icon="chevron-left" label="Back" onClick={nav.back} />

  if (!data) {
    return (
      <ScreenFrame active={props.active} class="ui detail" bleed>
        <div class="page" data-vscroll="">
          {backButton}
          <div class="page-pad">
            {st.error ? (
              <Message error title="Can’t open this title" text={st.error.message} onRetry={st.reload} first>
                <Button icon="chevron-left" onClick={nav.back}>Go back</Button>
              </Message>
            ) : <Spinner />}
          </div>
        </div>
      </ScreenFrame>
    )
  }

  const item = data.item
  const next = data.next
  const seasonId = currentSeason(data, chosenSeason)
  const isSeries = item.kind === 'series'
  const play = (id: string, restart?: boolean) => nav.push({ name: 'player', id, restart })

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

  const toggleWatched = () => withBusy('watched', async () => {
    await api.setPlayed(item.id, !item.played)
    toast(item.played ? 'Marked as unwatched' : 'Marked as watched')
    reload()
  })

  const openTrailer = () => withBusy('trailer', async () => {
    const sources: TrailerSource[] = []
    if (item.localTrailerCount) {
      const local = await api.localTrailers(item.id).catch(() => [] as MediaItem[])
      for (const t of local) sources.push({ kind: 'local', itemId: t.id, name: t.title || 'Trailer' })
    }
    if (features.trailers) {
      let remote: { name: string; youtubeId: string }[]
      try {
        remote = (await extras.trailers(item.id)).remote
      } catch (e) {
        // The server could not list them; the links Jellyfin knows still work.
        remote = []
        for (const r of item.remoteTrailers || []) {
          const id = youtubeIdFromUrl(r.url)
          if (id) remote.push({ name: r.name, youtubeId: id })
        }
      }
      for (const r of remote) sources.push({ kind: 'youtube', youtubeId: r.youtubeId, name: r.name || 'Trailer' })
    }
    if (!sources.length) toast('No trailer found for ' + item.title)
    else nav.push({ name: 'trailer', title: item.title, sources })
  })

  const recapNum = isSeries && features.recaps
    ? recapSeason(next, data.seasons.map((s) => s.seasonNumber).filter((n): n is number => n != null))
    : null

  const openRecap = () => withBusy('recap', async () => {
    if (recapNum == null) return
    const list = await extras.recaps(item.id, recapNum)
    if (!list.length) {
      toast('No recap found for season ' + recapNum)
      return
    }
    nav.push({
      name: 'trailer',
      title: item.title + ' · Season ' + recapNum + ' recap',
      sources: list.map((r) => ({ kind: 'youtube' as const, youtubeId: r.youtubeId, name: r.title, note: r.channel })),
    })
  })

  // ---- action row ----
  const buttons = []
  if (isSeries) {
    if (next) {
      buttons.push(
        <Button key="play" primary first icon="play" onClick={() => play(next.id)}>
          {(next.positionMs ? 'Resume ' : 'Play ') + shortCode(next)}
        </Button>,
      )
      if (next.positionMs) buttons.push(<Button key="restart" icon="restart" onClick={() => play(next.id, true)}>Start over</Button>)
    }
  } else if (item.positionMs) {
    buttons.push(
      <Button key="play" primary first icon="play" onClick={() => play(item.id)}>Resume</Button>,
      <Button key="restart" icon="restart" onClick={() => play(item.id, true)}>Start over</Button>,
    )
  } else {
    buttons.push(<Button key="play" primary first icon="play" onClick={() => play(item.id)}>Play</Button>)
  }
  const hasTrailer = !!item.localTrailerCount || (features.trailers && !!item.remoteTrailers && item.remoteTrailers.length > 0)
  if (hasTrailer) {
    buttons.push(<Button key="trailer" class="btn-secondary" icon="film" onClick={openTrailer} disabled={busy === 'trailer'}>Trailer</Button>)
  }
  if (recapNum != null) {
    buttons.push(<Button key="recap" icon="history" onClick={openRecap} disabled={busy === 'recap'}>Recap S{recapNum}</Button>)
  }
  buttons.push(
    <Button key="watched" icon={item.played ? 'undo' : 'check'} first={!buttons.length} onClick={toggleWatched} disabled={busy === 'watched'}>
      {item.played ? 'Unwatched' : 'Watched'}
    </Button>,
    <Button key="more" class="btn-icon" icon="more-horizontal" label="More actions" fk="more" onClick={() => {
      const req = actionsFor()
      if (req) openActions(req)
    }} />,
  )

  // ---- facts ----
  const chips: { text: string; cls?: string }[] = []
  if (item.year) chips.push({ text: String(item.year) })
  if (!isSeries && item.durationMs) chips.push({ text: runtime(item.durationMs) })
  if (isSeries && data.seasons.length) {
    const regular = data.seasons.filter((s) => s.seasonNumber !== 0).length || data.seasons.length
    chips.push({ text: regular + (regular === 1 ? ' season' : ' seasons') })
  }
  // The media server's own rating only when the companion has no TMDB one.
  if (item.rating && !(info && info.tmdbRating)) chips.push({ text: '★ ' + item.rating.toFixed(1), cls: 'chip-accent' })
  for (const c of ratingChips(info ? info.tmdbRating : null, info ? info.letterboxdRating : null)) chips.push(c)
  if (!isSeries && item.durationMs) chips.push({ text: item.positionMs ? remaining(item) : endsAt(item) })
  for (const g of (item.genres || []).slice(0, 3)) chips.push({ text: g, cls: 'chip-outline' })

  const tcLine = tc && isSeries ? transcodeSummary(tc) : ''
  const tcByEpisode: { [id: string]: { status: TranscodeStatus; progress: number | null } } = {}
  if (tc) for (const e of tc.episodes) tcByEpisode[e.id] = e
  if (tc && !isSeries) {
    chips.push({ text: transcodeLabel(tc.status, tc.progress), cls: tc.status === 'done' ? 'chip-accent' : 'chip-outline' })
  }

  const tvMovie = !isSeries && item.video ? tvPlayability(item.video) : null
  if (tvMovie && !tvMovie.ok) {
    chips.push({ text: ENCODE_UNSUPPORTED + (tvMovie.reason ? ' · ' + tvMovie.reason : ''), cls: 'chip-outline' })
  }
  const tvLine = isSeries ? tvSummary(Object.keys(tvBad).map((k) => tvBad[k])) : ''

  const people = item.people || []
  const directors = people.filter((p) => p.kind === 'director').map((p) => p.name)
  const cast = people.filter((p) => p.kind === 'actor')
  const credits = joinDot([
    directors.length ? (directors.length > 1 ? 'Directors: ' : 'Director: ') + directors.slice(0, 2).join(', ') : '',
    cast.length ? 'Starring: ' + cast.slice(0, 3).map((p) => p.name).join(', ') : '',
  ])

  const seasonNow = data.seasons.filter((s) => s.id === seasonId)[0]

  const header = (
    <div class="detail-head">
      {backButton}
      <div class="detail-info" data-keep="">
        {item.logo
          ? <img class="logo-img" src={api.imageUrl(item.logo, IMAGE_WIDTH.logo)} alt={item.title} />
          : <h1 class="detail-title">{item.title}</h1>}
        {item.tagline ? <p class="tagline">{item.tagline}</p> : null}
        {chips.length ? (
          <div class="chips">
            {chips.map((c, i) => <span key={i} class={'chip' + (c.cls ? ' ' + c.cls : '')}>{c.text}</span>)}
          </div>
        ) : null}
        {tcLine ? <p class="credits-line">{tcLine}</p> : null}
        {tvLine ? <p class="credits-line">{tvLine}</p> : null}
        {item.overview ? <p class="overview detail-overview">{item.overview}</p> : null}
        {credits ? <p class="credits-line">{credits}</p> : null}
        {info ? <WhereToWatch providers={info.providers} streamingOn={info.streamingOn} /> : null}
        <div class="actions">{buttons}</div>
        {isSeries ? null : <LetterboxdBlock tmdbId={tmdbIdOf(item.providerIds)} />}
      </div>
      {isSeries ? (
        <div>
          <h2 class="section-title">
            {data.seasons.length > 1 ? 'Episodes' : seasonNow ? seasonLabel(seasonNow) : 'Episodes'}
          </h2>
          {data.seasons.length > 1 ? (
            <div class="seasons" data-hscroll="">
              {data.seasons.map((s) => (
                <Button
                  key={s.id}
                  class={'btn-sm btn-chip' + (s.id === seasonId ? ' is-current' : '')}
                  onClick={() => setSeasonId(s.id)}
                >
                  {seasonLabel(s)}
                </Button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )

  const rows = (
    <div class={isSeries ? '' : 'detail-rows'}>
      {cast.length ? (
        <Row title="Cast">
          {cast.slice(0, CAST_MAX).map((p) => <PersonCard key={p.id} name={p.name} role={p.role} image={p.image} />)}
        </Row>
      ) : null}
      {similar.length ? (
        <Row title="More like this">
          {similar.map((it) => (
            <Card key={it.id} item={it} variant="poster" onSelect={nav.open} onMenu={(m) => openActions({ item: m })} />
          ))}
        </Row>
      ) : null}
    </div>
  )

  const backdrop = (
    <div class={'backdrop' + (dim ? ' is-dim' : '')} ref={bgRef}>
      {item.backdrop ? <img class="fade-in" src={api.imageUrl(item.backdrop, IMAGE_WIDTH.backdrop)} alt="" /> : null}
      <div class="scrim-left" />
      <div class="scrim-bottom" />
    </div>
  )

  return (
    <ScreenFrame active={props.active} class="ui detail" bleed>
      {backdrop}
      {isSeries ? (
        <VirtualGrid
          fetchPage={(start, limit) => (seasonId
            ? api.episodes(item.id, seasonId, start, limit)
            : Promise.resolve(NO_EPISODES))}
          variant="thumb"
          renderItem={(ep: MediaItem) => (
            <CardContent
              item={ep}
              variant="thumb"
              title={(ep.episodeNumber != null ? ep.episodeNumber + '. ' : '') + ep.title}
              subtitle={joinDot([
                remaining(ep) || (ep.durationMs ? runtime(ep.durationMs) : ''),
                tcByEpisode[ep.id] ? transcodeMark(tcByEpisode[ep.id].status, tcByEpisode[ep.id].progress) : '',
                tvBad[ep.id] ? ENCODE_UNSUPPORTED : '',
              ])}
            />
          )}
          onSelect={nav.open}
          onMenu={(ep) => openActions({ item: ep, inContinue: isInProgress(ep), onDone: reload })}
          resetKey={item.id + '|' + seasonId}
          refresh={refresh}
          onPullRefresh={reload}
          active={props.active}
          header={header}
          footer={rows}
          emptyText={seasonId ? 'No episodes in this season.' : 'This series has no episodes yet.'}
        />
      ) : (
        <div class="page" data-vscroll="" ref={page}>
          {header}
          {rows}
        </div>
      )}
    </ScreenFrame>
  )
}
