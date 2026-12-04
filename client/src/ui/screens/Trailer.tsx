// Trailers and recaps: a deliberately small player (not PlayerScreen) that steps through a
// list of candidates. Trailers stored with the media stream from the media server like any
// item; YouTube ones come through the companion's proxy (Extras.ytStreamUrl), stepping down one
// quality when a stream fails. Before the player gets a YouTube URL, checkStream asks for its
// first bytes: yt-resolver builds the complete MP4 first, and a video with no H.264 + AAC version
// comes back as a message instead of a player that hangs. The TV never asks for the VP9 tier.
//
// Keys: Enter / Play / Pause toggle playback, Left / Right skip 10 s (only when the stream can
// seek), Up / Down or previous / next switch candidates, Back or Stop leave.

import { useEffect, useRef, useState } from 'preact/hooks'
import { checkStream, lowerQuality, playableQuality, type TrailerQuality } from '../../api/youtube'
import { AvPlayPlayer } from '../../player/avplay'
import { Html5Player } from '../../player/html5'
import type { Player, PlayerState } from '../../player/types'
import { hasAvPlay, isTizen, setScreenSaver } from '../../platform'
import type { Action } from '../../platform'
import { ScreenFrame, useApp, useKeys } from '../app'
import { Button, errorText } from '../components'
import { focusFirst } from '../focus'
import { Icon } from '../transit/src/Icon'
import type { IconName } from '../transit/src/Icon'
import '../player.css'

export type TrailerSource =
  | { kind: 'local'; itemId: string; name: string }
  | { kind: 'youtube'; youtubeId: string; name: string; note?: string }

const OVERLAY_MS = 3000
const SKIP_MS = 10000
/** A video that has not moved this long after it was handed to the player counts as failed. */
const STALL_MS = 20000

export function TrailerScreen(props: { active: boolean; title: string; sources: TrailerSource[] }) {
  const { api, extras, caps, nav } = useApp()
  const container = useRef<HTMLDivElement>(null)
  const player = useRef<Player | null>(null)
  const dead = useRef(false)
  const preferred = useRef<TrailerQuality>('1080')
  const [index, setIndex] = useState(0)
  const [quality, setQuality] = useState<TrailerQuality>('1080')
  const [state, setState] = useState<PlayerState>('loading')
  const [error, setError] = useState('')
  // A lower quality cannot help (no playable version at all): no "Try lower quality" button.
  const [fatal, setFatal] = useState(false)
  const stallTimer = useRef(0)
  const [overlay, setOverlay] = useState(true)
  const overlayTimer = useRef(0)
  // Read by player callbacks, which outlive renders.
  const cur = useRef({ index: 0, quality: '1080' as TrailerQuality, retried: false })

  const source = props.sources[index]
  const avplay = hasAvPlay()

  const showOverlay = () => {
    setOverlay(true)
    window.clearTimeout(overlayTimer.current)
    overlayTimer.current = window.setTimeout(() => { if (!dead.current) setOverlay(false) }, OVERLAY_MS)
  }

  const destroy = () => {
    window.clearTimeout(stallTimer.current)
    const p = player.current
    player.current = null
    if (p) {
      try { p.destroy() } catch (e) { /* already gone */ }
    }
  }

  const load = async (i: number, q: TrailerQuality) => {
    destroy()
    const s = props.sources[i]
    const el = container.current
    if (!s || !el || dead.current) return
    cur.current = { index: i, quality: q, retried: cur.current.index === i ? cur.current.retried : false }
    setError('')
    setFatal(false)
    setState('loading')
    showOverlay()
    let self: Player | null = null
    const events = {
      onState: (st: PlayerState, msg?: string) => { if (self && self === player.current) onState(st, msg) },
      onTime: (ms: number) => { if (ms > 0 && self && self === player.current) window.clearTimeout(stallTimer.current) },
    }
    // Played nothing for STALL_MS (e.g. the first frame shows, then nothing): treat it as a failure.
    const watch = () => {
      window.clearTimeout(stallTimer.current)
      stallTimer.current = window.setTimeout(() => {
        const p = player.current
        if (self && self === p && !dead.current && p.position() <= 0) onState('error', 'The video did not start.')
      }, STALL_MS)
    }
    self = avplay ? new AvPlayPlayer(el, events) : new Html5Player(el, events)
    player.current = self
    try {
      if (s.kind === 'local') {
        const plan = await api.playback(s.itemId, caps, {})
        if (self !== player.current) return
        self.load({ url: plan.url, hls: plan.hls, startMs: 0 })
        watch()
      } else {
        const url = extras.ytStreamUrl(s.youtubeId, q)
        const check = await checkStream(url)
        if (self !== player.current || dead.current) return
        if (!check.ok) {
          if (check.fatal) { fail(check.message); setFatal(true) } else onState('error', check.message)
          return
        }
        self.load({ url, hls: false, startMs: 0 })
        watch()
      }
    } catch (e) {
      if (self === player.current) fail(errorText(e))
    }
  }

  const fail = (msg: string) => {
    destroy()
    setState('error')
    setError(msg)
  }

  const onState = (st: PlayerState, msg?: string) => {
    if (dead.current) return
    const c = cur.current
    const s = props.sources[c.index]
    if (st === 'error' || st === 'ended') window.clearTimeout(stallTimer.current)
    if (st === 'error') {
      // The HD streams are live remuxes; step down a tier (the low one is a plain file and fails least).
      const lower = lowerQuality(c.quality)
      if (s && s.kind === 'youtube' && lower) {
        c.retried = true
        setQuality(lower)
        load(c.index, lower)
        return
      }
      fail(msg || 'The video could not be played')
      return
    }
    if (st === 'ended') {
      if (c.index + 1 < props.sources.length) go(c.index + 1)
      else nav.back()
      return
    }
    setState(st)
    if (st === 'paused') showOverlay()
  }

  const go = (i: number) => {
    if (i < 0 || i >= props.sources.length) return
    cur.current.retried = false
    setIndex(i)
    setQuality(preferred.current)
    load(i, preferred.current)
  }

  // Start with the quality chosen in Settings (1080 when unknown).
  useEffect(() => {
    let started = false
    const start = (q: TrailerQuality) => {
      if (started || dead.current) return
      started = true
      const p = playableQuality(q, isTizen)
      preferred.current = p
      setQuality(p)
      load(0, p)
    }
    extras.settings().then((s) => start(s.trailerQuality), () => start('1080'))
    const t = window.setTimeout(() => start('1080'), 3000)
    return () => {
      window.clearTimeout(t)
      dead.current = true
      window.clearTimeout(overlayTimer.current)
      destroy()
    }
  }, [])

  // While on screen: the TV's video layer must show through and the screen saver stay off.
  useEffect(() => {
    if (!props.active) return
    const root = document.documentElement
    if (avplay) root.classList.add('tv-video')
    setScreenSaver(false)
    return () => {
      root.classList.remove('tv-video')
      setScreenSaver(true)
      const p = player.current
      if (p) p.pause()
    }
  }, [props.active])

  useEffect(() => {
    if (error) focusFirst()
  }, [error])

  const seekable = (): boolean => {
    const p = player.current
    if (!p || p.duration() <= 0) return false
    const v = p.video
    return !v || (v.seekable.length > 0 && v.seekable.end(v.seekable.length - 1) > 1)
  }

  const toggle = () => {
    const p = player.current
    if (!p) return
    if (state === 'paused') p.play()
    else p.pause()
  }

  useKeys((a: Action) => {
    if (a === 'back') return false // the app pops the screen
    showOverlay()
    if (error) return false // the buttons of the error panel take the keys
    const p = player.current
    switch (a) {
      case 'enter':
      case 'playpause': toggle(); return true
      case 'play': if (p) p.play(); return true
      case 'pause': if (p) p.pause(); return true
      case 'stop': nav.back(); return true
      case 'left':
      case 'right':
      case 'rew':
      case 'ff':
        if (p && seekable()) p.seek(p.position() + (a === 'left' || a === 'rew' ? -SKIP_MS : SKIP_MS))
        return true
      case 'up':
      case 'prev': go(index - 1); return true
      case 'down':
      case 'next': go(index + 1); return true
      default: return false
    }
  }, props.active)

  const busy = !error && (state === 'loading' || state === 'buffering')
  const many = props.sources.length > 1
  const name = source ? source.name : ''
  const note = source && source.kind === 'youtube' ? source.note : ''

  return (
    <ScreenFrame active={props.active} class={'player trailer' + (overlay || state === 'paused' || error ? ' show-ui' : '')}>
      <div class="player-root" onMouseMove={showOverlay}>
        <div class="player-video" ref={container} />
        <div class="player-hit" onClick={() => { toggle(); showOverlay() }} />
        <div class="trailer-top">
          <div class="osd-title">{props.title}</div>
          <div class="osd-subtitle">
            {name}
            {note ? ' · ' + note : ''}
            {many ? <span class="trailer-count">{index + 1} / {props.sources.length}</span> : null}
          </div>
        </div>
        <div class="trailer-bottom">
          {state === 'paused' ? <span class="trailer-state">Paused</span> : null}
          <span class="trailer-hint">
            {many ? <KeyHint keys={['arrow-up', 'arrow-down']} label="Previous / next" /> : null}
            <KeyHint keys={['arrow-left', 'arrow-right']} label="Skip 10 s" />
            <KeyHint keys={[]} word="Back" label="Exit" />
          </span>
        </div>
        {busy ? <div class="player-spinner" /> : null}
        {error ? (
          <div class="player-error">
            <Icon name="error" class="player-error-icon" />
            <div class="player-error-title">Can’t play this video</div>
            <div class="player-error-msg">{error}</div>
            {source && source.kind === 'youtube' && !fatal && lowerQuality(quality)
              ? <Button first icon="chevron-down" onClick={() => { const l = lowerQuality(quality)!; cur.current.retried = true; setQuality(l); load(index, l) }}>Try lower quality</Button>
              : null}
            {index + 1 < props.sources.length ? <Button icon="skip-next" onClick={() => go(index + 1)}>Next video</Button> : null}
            <Button first={!(source && source.kind === 'youtube' && !fatal && lowerQuality(quality))} icon="chevron-left" onClick={() => nav.back()}>
              Go back
            </Button>
          </div>
        ) : null}
      </div>
    </ScreenFrame>
  )
}

/** Remote keys drawn as small key caps (arrows as icons), then what they do. */
function KeyHint(props: { keys: IconName[]; word?: string; label: string }) {
  return (
    <span class="key-hint">
      {props.keys.map((k) => <span key={k} class="key-cap"><Icon name={k} /></span>)}
      {props.word ? <span class="key-cap key-cap-word">{props.word}</span> : null}
      <span class="key-hint-label">{props.label}</span>
    </span>
  )
}
