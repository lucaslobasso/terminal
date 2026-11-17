// A movie or a series: artwork, facts, play buttons and, for a series, its episodes.

import { useEffect, useState } from 'preact/hooks'
import type { MediaItem, Page } from '../../api/types'
import { ScreenFrame, useApp } from '../app'
import {
  Button, CardContent, IMAGE_WIDTH, Message, Spinner, VirtualGrid, clock, joinDot, runtime, useAsync,
  useReactivated,
} from '../components'
import { ensureFocus } from '../focus'

interface DetailData {
  item: MediaItem
  seasons: MediaItem[]
  next: MediaItem | null
}

const NO_EPISODES: Page<MediaItem> = { items: [], total: 0 }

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

export function Detail(props: { active: boolean; id: string }) {
  const { api, nav } = useApp()
  const [chosenSeason, setSeasonId] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [marking, setMarking] = useState(false)
  const [actionError, setActionError] = useState('')

  const st = useAsync<DetailData>(async () => {
    let item = await api.item(props.id)
    // Episodes and seasons are shown as part of their series.
    if ((item.kind === 'episode' || item.kind === 'season') && item.seriesId) item = await api.item(item.seriesId)
    if (item.kind !== 'series') return { item, seasons: [], next: null }
    const both = await Promise.all([api.seasons(item.id), api.nextUp(item.id).catch(() => null)])
    return { item, seasons: both[0], next: both[1] }
  }, [props.id])
  const data = st.data

  useReactivated(props.active, () => {
    st.reload()
    setRefresh((n) => n + 1)
  })

  useEffect(() => {
    if (data && props.active) ensureFocus()
  }, [data])

  const toggleWatched = async () => {
    if (!data || marking) return
    setMarking(true)
    setActionError('')
    try {
      await api.setPlayed(data.item.id, !data.item.played)
      st.reload()
      setRefresh((n) => n + 1)
    } catch (e) {
      setActionError(e instanceof Error ? e.message : String(e))
    }
    setMarking(false)
  }

  if (!data) {
    return (
      <ScreenFrame active={props.active} class="ui">
        <div class="page" data-vscroll="">
          {st.error ? <Message text={st.error.message} onRetry={st.reload} first /> : <Spinner />}
        </div>
      </ScreenFrame>
    )
  }

  const item = data.item
  const seasonId = currentSeason(data, chosenSeason)
  const isSeries = item.kind === 'series'
  const play = (id: string, restart?: boolean) => nav.push({ name: 'player', id, restart })

  const buttons = []
  if (isSeries) {
    const next = data.next
    if (next) {
      buttons.push(
        <Button key="play" primary first onClick={() => play(next.id)}>
          {(next.positionMs ? 'Resume ' : 'Play ') + shortCode(next)}
        </Button>,
      )
    }
  } else if (item.positionMs) {
    buttons.push(
      <Button key="play" primary first onClick={() => play(item.id)}>Resume from {clock(item.positionMs)}</Button>,
      <Button key="restart" onClick={() => play(item.id, true)}>Start over</Button>,
    )
  } else {
    buttons.push(<Button key="play" primary first onClick={() => play(item.id)}>Play</Button>)
  }
  buttons.push(
    <Button key="watched" first={!buttons.length} onClick={toggleWatched} disabled={marking}>
      {item.played ? 'Mark unwatched' : 'Mark watched'}
    </Button>,
  )

  const meta = joinDot([
    item.year ? String(item.year) : '',
    !isSeries && item.durationMs ? runtime(item.durationMs) : '',
    item.rating ? '★ ' + item.rating.toFixed(1) : '',
    item.officialRating,
  ])

  const header = (
    <div class="detail-head">
      {item.poster
        ? <img class="detail-poster" src={api.imageUrl(item.poster, IMAGE_WIDTH.poster)} alt="" />
        : null}
      <div class="detail-info">
        <h1 class="detail-title">{item.title}</h1>
        {meta ? <div class="detail-meta">{meta}</div> : null}
        {item.genres && item.genres.length ? <div class="detail-genres">{item.genres.join(', ')}</div> : null}
        {item.overview ? <p class="detail-overview">{item.overview}</p> : null}
        <div class="toolbar">{buttons}</div>
        {actionError ? <p class="detail-error">{actionError}</p> : null}
        {isSeries && data.seasons.length > 1 ? (
          <div class="seasons" data-hscroll="">
            {data.seasons.map((s) => (
              <button
                type="button"
                key={s.id}
                class={'season' + (s.id === seasonId ? ' season-current' : '')}
                data-f=""
                tabIndex={-1}
                onClick={() => setSeasonId(s.id)}
              >
                {seasonLabel(s)}
              </button>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  )

  const backdrop = item.backdrop ? (
    <div class="detail-bg">
      <img src={api.imageUrl(item.backdrop, IMAGE_WIDTH.backdrop)} alt="" />
      <div class="detail-shade" />
    </div>
  ) : null

  return (
    <ScreenFrame active={props.active} class="ui detail">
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
              title={joinDot([ep.episodeNumber != null ? 'E' + ep.episodeNumber : '', ep.title])}
              subtitle={ep.durationMs ? runtime(ep.durationMs) : ''}
            />
          )}
          onSelect={nav.open}
          resetKey={item.id + '|' + seasonId}
          refresh={refresh}
          active={props.active}
          header={header}
          emptyText={seasonId ? 'No episodes in this season.' : 'This series has no episodes yet.'}
        />
      ) : (
        <div class="page" data-vscroll="">{header}</div>
      )}
    </ScreenFrame>
  )
}
