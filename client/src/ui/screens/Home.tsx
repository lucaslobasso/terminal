// Start screen: a billboard for what to watch next, then Continue Watching and what is new in
// each library.

import { useEffect, useRef, useState } from 'preact/hooks'
import type { MediaItem } from '../../api/types'
import { ScreenFrame, useApp } from '../app'
import type { ActionsRequest } from '../app'
import {
  Button, Card, IMAGE_WIDTH, Message, Row, Spinner, episodeParts, joinDot, remaining, runtime, useAsync,
  useReactivated,
} from '../components'
import { ensureFocus, focusFirst, focused } from '../focus'
import { shown, useAdd, useOpenDiscover } from '../discover'
import type { DiscoverItem } from '../../api/companion'
import { useDismissed } from '../dismissed'
import { BecauseRows, useBecause } from '../recommend'

const ROTATE_MS = 10000
const MAX_HERO = 5

interface HeroPick {
  /** What Play starts: the Continue Watching entry itself, or a movie or series. */
  item: MediaItem
  eyebrow: string
}

/** The item a billboard entry describes: the series of an episode, else the item. */
function baseId(it: MediaItem): string {
  return it.kind === 'episode' && it.seriesId ? it.seriesId : it.id
}

function heroPicks(cw: MediaItem[], latest: { library: { title: string }; items: MediaItem[] }[]): HeroPick[] {
  const out: HeroPick[] = []
  const seen: { [id: string]: boolean } = {}
  const add = (item: MediaItem, eyebrow: string) => {
    const id = baseId(item)
    if (seen[id] || out.length >= MAX_HERO) return
    seen[id] = true
    out.push({ item, eyebrow })
  }
  for (const it of cw.slice(0, 2)) add(it, 'Continue watching')
  for (const l of latest) if (l.items.length) add(l.items[0], 'New in ' + l.library.title)
  return out
}

function Hero(props: { picks: HeroPick[]; active: boolean }) {
  const { api, nav } = useApp()
  const [index, setIndex] = useState(0)
  const [details, setDetails] = useState<{ [id: string]: MediaItem }>({})
  const root = useRef<HTMLDivElement>(null)
  // Mouse over the billboard pauses the rotation; a manual change restarts its timer (`turn`).
  const [hover, setHover] = useState(false)
  const [turn, setTurn] = useState(0)
  const swipe = useRef<{ x: number; y: number } | null>(null)
  const pick = props.picks[index % props.picks.length]
  const id = baseId(pick.item)
  const full = details[id]

  // The list entries lack the logo and tagline; the full item has them.
  useEffect(() => {
    if (details[id]) return
    let live = true
    api.item(id).then((it) => { if (live) setDetails((d) => Object.assign({}, d, { [id]: it })) }, () => undefined)
    return () => { live = false }
  }, [id])

  // Cycles while the viewer is elsewhere on the page (never under their focus).
  useEffect(() => {
    if (props.picks.length < 2 || !props.active || hover) return
    const t = window.setInterval(() => {
      const f = focused()
      if (f && root.current && root.current.contains(f)) return
      setIndex((i) => (i + 1) % props.picks.length)
    }, ROTATE_MS)
    return () => window.clearInterval(t)
  }, [props.picks.length, props.active, hover, turn])

  const n = props.picks.length
  const goTo = (i: number) => { setIndex(((i % n) + n) % n); setTurn((t) => t + 1) }
  const cur = index % n

  const it = pick.item
  const info = full || (it.kind === 'episode' ? null : it)
  const backdrop = (full && full.backdrop) || it.backdrop || it.thumb
  const logo = full && full.logo
  const title = it.kind === 'episode' ? it.seriesTitle || it.title : it.title
  const meta = it.kind === 'episode'
    ? joinDot([episodeParts(it).join(' '), it.title, remaining(it)])
    : joinDot([
      it.year ? String(it.year) : '',
      it.kind === 'movie' && it.durationMs ? remaining(it) || runtime(it.durationMs) : '',
      it.kind === 'series' && info && info.genres ? info.genres.slice(0, 2).join(', ') : '',
      it.rating ? '★ ' + it.rating.toFixed(1) : '',
      it.officialRating,
    ])
  const overview = (it.kind === 'episode' && it.overview) || (info && info.overview) || ''

  const play = async () => {
    if (it.kind === 'series') {
      const next = await api.nextUp(it.id).catch(() => null)
      if (next) nav.push({ name: 'player', id: next.id })
      else nav.push({ name: 'detail', id: it.id })
    } else {
      nav.push({ name: 'player', id: it.id })
    }
  }

  // The billboard itself is clickable (opens the title, as More info); buttons and dots keep
  // their own clicks. Touch: a horizontal swipe changes the slide.
  const openInfo = (e: MouseEvent) => {
    const t = e.target as HTMLElement
    if (t.closest('button, a, .hero-dot')) return
    nav.push({ name: 'detail', id })
  }
  const onTouchStart = (e: TouchEvent) => {
    const p = e.touches[0]
    swipe.current = p ? { x: p.clientX, y: p.clientY } : null
  }
  const onTouchEnd = (e: TouchEvent) => {
    const s = swipe.current
    const p = e.changedTouches[0]
    swipe.current = null
    if (!s || !p || n < 2) return
    const dx = p.clientX - s.x
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(p.clientY - s.y) * 1.5) {
      e.preventDefault() // no click after a swipe
      goTo(cur + (dx < 0 ? 1 : -1))
    }
  }

  return (
    <section
      class="hero is-clickable" ref={root} onClick={openInfo}
      onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
      onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}
    >
      <div class="hero-art">
        {backdrop ? <img key={id} class="fade-in" src={api.imageUrl(backdrop, IMAGE_WIDTH.backdrop)} alt="" /> : null}
        <div class="scrim-left" />
        <div class="scrim-bottom" />
      </div>
      <div class="hero-body" data-keep="" key={'b' + id}>
        <div class="eyebrow">{pick.eyebrow}</div>
        {logo
          ? <img class="logo-img" src={api.imageUrl(logo, IMAGE_WIDTH.logo)} alt={title} />
          : <h1 class="hero-title">{title}</h1>}
        {meta ? <div class="meta-line">{meta}</div> : null}
        {overview ? <p class="overview">{overview}</p> : <div class="overview-gap" />}
        <div class="actions">
          <Button primary first icon="play" onClick={play}>{it.positionMs ? 'Resume' : 'Play'}</Button>
          <Button class="btn-secondary" onClick={() => nav.push({ name: 'detail', id })}>More info</Button>
          {props.picks.length > 1 ? (
            <div class="hero-dots">
              {props.picks.map((p, i) => (
                <button
                  key={baseId(p.item)} type="button" tabIndex={-1}
                  class={'hero-dot' + (i === cur ? ' is-current' : '')}
                  aria-label={'Show ' + (p.item.kind === 'episode' ? p.item.seriesTitle || p.item.title : p.item.title)}
                  aria-current={i === cur ? 'true' : undefined}
                  onClick={(e) => { e.stopPropagation(); goTo(i) }}
                />
              ))}
            </div>
          ) : null}
        </div>
      </div>
    </section>
  )
}

export function Home(props: { active: boolean }) {
  const { api, extras, features, nav, setLibraries, openActions, openDiscoverMenu } = useApp()
  // Hidden Continue Watching entries come from the companion; without it (or on error) none.
  const home = useAsync(() => extras.hidden().catch(() => []).then((h) => api.home(h)), [])
  const data = home.data
  const focusedOnce = useRef(false)
  // "Because you watched" rows, asked for once the home rows are in.
  const because = useBecause(!!data)
  const add = useAdd('home')
  const openDiscover = useOpenDiscover()
  const dismissed = useDismissed()
  const selectDiscover = (item: DiscoverItem) => openDiscover(shown(item, add.stateOf(item), add.progressOf(item)))
  const discoverMenu = (item: DiscoverItem) => openDiscoverMenu({
    item, state: add.stateOf(item), onAdd: () => add.add(item), onCancel: () => add.cancel(item), onOpen: () => selectDiscover(item),
    onChoose: () => openDiscover(shown(item, add.stateOf(item), add.progressOf(item)), true),
    onDismiss: features.trending && features.isAdmin ? (reason) => { dismissed.dismiss(item, reason) } : undefined,
  })

  // Progress changes after playback, so refresh on the way back (keeping what is shown).
  useReactivated(props.active, home.reload)

  useEffect(() => {
    if (!data) return
    setLibraries(data.libraries)
    if (!props.active) return
    if (!focusedOnce.current) {
      focusedOnce.current = true
      focusFirst()
    } else {
      ensureFocus()
    }
  }, [data])

  const menu = (inContinue: boolean) => (item: MediaItem) => {
    const req: ActionsRequest = { item, inContinue, onDone: () => home.reload() }
    openActions(req)
  }

  let content
  if (!data) {
    content = (
      <div class="page-pad">
        {home.error
          ? <Message error title="Can’t reach the server" text={home.error.message} onRetry={home.reload} first />
          : <Spinner />}
      </div>
    )
  } else if (!data.libraries.length) {
    content = (
      <div class="page-pad">
        <Message title="No libraries yet" text="This server has no movie or TV libraries yet." onRetry={home.reload} first />
      </div>
    )
  } else {
    const picks = heroPicks(data.continueWatching, data.latest)
    content = (
      <div>
        {picks.length ? <Hero picks={picks} active={props.active} /> : <div class="hero-none" />}
        {data.continueWatching.length ? (
          <Row title="Continue watching" lead>
            {data.continueWatching.map((it) => (
              <Card key={it.id} item={it} variant="thumb" first={!picks.length} onSelect={nav.open} onMenu={menu(true)} />
            ))}
          </Row>
        ) : null}
        {because.length ? (
          <BecauseRows
            rows={because} stateOf={add.stateOf} progressOf={add.progressOf} onSelect={selectDiscover} onMenu={discoverMenu}
          />
        ) : null}
        {data.latest.map((l) => (
          <Row key={l.library.id} title={'New in ' + l.library.title}>
            {l.items.map((it) => (
              <Card key={it.id} item={it} variant="poster" onSelect={nav.open} onMenu={menu(false)} />
            ))}
          </Row>
        ))}
        {!data.continueWatching.length && !data.latest.length
          ? <Message title="Nothing here yet" text="Add some movies or shows to your server." />
          : null}
      </div>
    )
  }

  return (
    <ScreenFrame active={props.active} class="ui home" bleed>
      <div class="page" data-vscroll="">
        {content}
      </div>
    </ScreenFrame>
  )
}
