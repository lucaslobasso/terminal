// The video player: picks the stream and tracks, drives AVPlay or <video>, draws text
// subtitles, the on-screen controls and smart skip (with marking of intros and credits).
//
// The position changes several times a second, so it never goes through component state.
// Everything that callbacks need lives in one mutable object (`m`); the seek bar and time
// labels are written straight to the DOM, and state is set only for discrete changes
// (controls shown, skip button, visible subtitle lines, menus). Functions in this file read
// `m`, never state variables, so long-lived callbacks cannot see stale values.

import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import type { AudioTrack, Chapter, DeviceCaps, MediaItem, PlaybackPlan, PlaybackRequest, PlaybackState, Segment, SegmentKind, SubtitleTrack } from '../../api/types'
import { AvPlayPlayer } from '../../player/avplay'
import { Html5Player } from '../../player/html5'
import { activeSkip, creditsTemplate, isUsableMark, resolveSkip } from '../../player/skip'
import type { Range, ResolvedRange, ResolvedSkip, SkipData } from '../../player/skip'
import { barSegments, chapterAt, chapterName, nextChapterStart, prevChapterStart, usableChapters } from '../../player/chapters'
import { clampTarget, SEEK_STEP_MS, SettleGate, stepTarget } from '../../player/seek-queue'
import { startStyledSubs } from '../../player/styled-subs'
import type { StyledSubs } from '../../player/styled-subs'
import { cuesAt, parseAssPlain, parseTrackEvents } from '../../player/subtitles'
import type { Cue } from '../../player/subtitles'
import { effectivePrefs, isSignsTrack, languageCode, languageLabel, pickAudio, pickSubtitle, startAudio } from '../../player/tracks'
import { tmdbIdOf } from '../../api/letterboxd'
import type { TrackChoice } from '../../player/tracks'
import { flushRemoteLog, rlog } from '../transit/src/shell/remote-log'
import { CODEC_ERROR } from '../../player/types'
import type { Player, PlayerState } from '../../player/types'
import { withoutHevc } from '../../api/profile'
import * as fs from '../../fullscreen'
import { hasAvPlay, isTizen, setMediaSession, setMediaTitle, setScreenSaver } from '../../platform'
import type { Action } from '../../platform'
import { loadTrackChoice, saveTrackChoice } from '../../store'
import { ScreenFrame, useApp, useKeys } from '../app'
import { focusEl, focusKey, focused, popScope, pushScope } from '../focus'
import { Icon } from '../transit/src/Icon'
import type { IconName } from '../transit/src/Icon'
import '../player.css'

const HIDE_MS = 4000
/** AVPlay: the seek is sent this long after the last ±10 s press (seeking is slow on TVs). */
const SEEK_COMMIT_MS = 350
/** Rewind/fast-forward presses closer together than this count as holding the key. */
const REPEAT_GAP_MS = 600
const PROGRESS_MS = 10000
const COUNTDOWN_S = 10
const TOAST_MS = 3000
/** After this long without the subtitle file, "Loading subtitles…" shows where they will be. */
const SUBS_SLOW_MS = 1500
/** Library preferences are nice to have; playback does not wait longer than this for them. */
const EXTRAS_TIMEOUT_MS = 4000
/** The original-language lookup must not hold up the start of playback for long. */
const ORIGINAL_TIMEOUT_MS = 1500
/** A credits range ending this close to the end of the file leads straight into the next episode. */
const CREDITS_TO_END_MS = 5000

type Osd = 'hidden' | 'compact' | 'full'
type Menu = 'audio' | 'subs' | 'markscope' | 'chapters'
/** The chapter name and time stay above the thumb this long after the last seek. */
const SCRUB_LABEL_MS = 1500
type Active = { kind: SegmentKind; range: ResolvedRange }
interface Marking { kind: SegmentKind; startMs: number }

interface Mutable {
  dead: boolean
  item: MediaItem | null
  seriesKey: string
  /** The first plan, with the server's default tracks; requests are worked out against it. */
  basePlan: PlaybackPlan | null
  plan: PlaybackPlan | null
  player: Player | null
  kind: 'avplay' | 'html5'
  fellBack: boolean
  /** Device caps for this player; drops HEVC after the browser failed to decode it. */
  caps: DeviceCaps
  codecFellBack: boolean
  /** The current player instance has reached 'playing' at least once. */
  started: boolean
  /** reportStart was sent for the current plan. */
  reported: boolean
  startMs: number
  state: PlayerState
  error: string | null
  pos: number
  posAt: number
  dur: number
  wantAudio: number
  wantSub: number
  inPlaceFailed: boolean
  reloadSeq: number
  pendingSeek: number | null
  seekTimer: number
  seekCount: number
  seekAt: number
  seekDir: number
  /** Holds the shown time at a seek's target until the player reports a time near it. */
  settle: SettleGate
  /** The full controls came up from the mouse; arrow keys keep seeking until Up/Down/Enter. */
  osdByMouse: boolean
  /** When the last seek was asked for (the scrub label shows for a moment after it). */
  lastSeekAt: number
  chapters: Chapter[]
  osd: Osd
  hideTimer: number
  menu: Menu | null
  menuOpener: string
  cues: Cue[]
  shownCues: Cue[]
  skip: ResolvedSkip
  skipData: SkipData
  skipKey: string
  active: Active | null
  marking: Marking | null
  pendingMark: { kind: SegmentKind; range: Range } | null
  endedPending: boolean
  next: MediaItem | null
  navigated: boolean
  countdown: number | null
  countdownTimer: number
  countdownCancelled: boolean
  toastTimer: number
  barText: string
}

function newMutable(caps: DeviceCaps): Mutable {
  return {
    dead: false, item: null, seriesKey: '', basePlan: null, plan: null, player: null,
    kind: hasAvPlay() ? 'avplay' : 'html5', fellBack: false, caps, codecFellBack: false, started: false, reported: false,
    startMs: 0, state: 'loading', error: null, pos: 0, posAt: 0, dur: 0,
    wantAudio: -1, wantSub: -1, inPlaceFailed: false, reloadSeq: 0,
    pendingSeek: null, seekTimer: 0, seekCount: 0, seekAt: 0, seekDir: 0, settle: new SettleGate(), osdByMouse: false, lastSeekAt: 0, chapters: [],
    osd: 'hidden', hideTimer: 0, menu: null, menuOpener: '',
    cues: [], shownCues: [], skip: {}, skipData: { season: {}, item: {} }, skipKey: '', active: null,
    marking: null, pendingMark: null, endedPending: false,
    next: null, navigated: false, countdown: null, countdownTimer: 0, countdownCancelled: false,
    toastTimer: 0, barText: '',
  }
}

function fmt(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(s / 3600)
  const mm = Math.floor((s % 3600) / 60)
  const ss = s % 60
  const two = (n: number) => (n < 10 ? '0' : '') + n
  return h > 0 ? h + ':' + two(mm) + ':' + two(ss) : mm + ':' + two(ss)
}

/** Resolves to `fallback` when `p` fails or takes longer than `ms`. Never rejects. */
function within<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const t = window.setTimeout(() => resolve(fallback), ms)
    p.then((v) => { window.clearTimeout(t); resolve(v) }, () => { window.clearTimeout(t); resolve(fallback) })
  })
}

function messageOf(e: unknown, fallback: string): string {
  return e instanceof Error && e.message ? e.message : fallback
}

function findAudio(plan: PlaybackPlan, index: number): AudioTrack | undefined {
  return plan.audio.find((t) => t.index === index)
}

function findSub(plan: PlaybackPlan, index: number): SubtitleTrack | undefined {
  return index < 0 ? undefined : plan.subtitles.find((t) => t.index === index)
}

function sameCues(a: Cue[], b: Cue[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

/** Short description of a subtitle track for the remote log (no ids, no URLs). */
function subDesc(t: SubtitleTrack): string {
  return '#' + t.index + ' ' + t.language + ' ' + t.codec + (t.isForced ? ' forced' : '') + ' "' + t.label + '"'
}

function trackLabel(language: string, label: string, fallback: string): string {
  if (label) return label
  const code = languageCode(language)
  return code ? languageLabel(code) : fallback
}

function kindLabel(kind: SegmentKind): string {
  return kind === 'intro' ? 'Intro' : 'Credits'
}

function episodeLine(item: MediaItem): string {
  const parts: string[] = []
  if (item.seasonNumber != null) parts.push('S' + item.seasonNumber)
  if (item.episodeNumber != null) parts.push('E' + item.episodeNumber)
  if (item.title) parts.push(item.title)
  return parts.join(' · ')
}

export function PlayerScreen(props: { active: boolean; id: string; restart: boolean }) {
  const { api, extras, caps, nav } = useApp()
  const m = useState(() => newMutable(caps))[0]

  const [item, setItem] = useState<MediaItem | null>(null)
  const [plan, setPlan] = useState<PlaybackPlan | null>(null)
  const [playerGen, setPlayerGen] = useState(0)
  const [pstate, setPstate] = useState<PlayerState>('loading')
  const [error, setError] = useState<string | null>(null)
  const [osd, setOsd] = useState<Osd>('hidden')
  const [menu, setMenu] = useState<Menu | null>(null)
  const [audioIdx, setAudioIdx] = useState(-1)
  const [subIdx, setSubIdx] = useState(-1)
  const [dur, setDur] = useState(0)
  const [segments, setSegments] = useState<Segment[]>([])
  const [skipData, setSkipData] = useState<SkipData>(m.skipData)
  const [active, setActive] = useState<Active | null>(null)
  const [cues, setCues] = useState<Cue[]>([])
  /** A subtitle file is on its way and taking a while (Jellyfin extracts embedded tracks first). */
  const [subsLoading, setSubsLoading] = useState(false)
  const [marking, setMarking] = useState<Marking | null>(null)
  const [next, setNext] = useState<MediaItem | null>(null)
  const [countdown, setCountdown] = useState<number | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [fullscreen, setFullscreen] = useState(false)

  const containerRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const seekRef = useRef<HTMLDivElement>(null)
  const elapsedRef = useRef<HTMLSpanElement>(null)
  const chapterRef = useRef<HTMLSpanElement>(null)
  const headRef = useRef<HTMLDivElement>(null)
  const labelRef = useRef<HTMLDivElement>(null)
  const labelNameRef = useRef<HTMLSpanElement>(null)
  const labelTimeRef = useRef<HTMLSpanElement>(null)
  const totalRef = useRef<HTMLSpanElement>(null)

  const skip = useMemo(() => resolveSkip({
    durationMs: dur,
    chapters: (item && item.chapters) || [],
    segments,
    data: skipData,
  }), [dur, item, segments, skipData])
  m.skip = skip
  const chapters = useMemo(() => usableChapters(item ? item.chapters : undefined, dur), [item, dur])
  m.chapters = chapters

  const fsSupported = fs.fullscreenSupported

  // ---- small helpers ---------------------------------------------------------------

  function showToast(text: string): void {
    if (m.dead) return
    setToast(text)
    window.clearTimeout(m.toastTimer)
    m.toastTimer = window.setTimeout(() => { if (!m.dead) setToast(null) }, TOAST_MS)
  }

  function setMarkingM(v: Marking | null): void {
    m.marking = v
    setMarking(v)
  }

  function setSkipDataM(v: SkipData): void {
    m.skipData = v
    setSkipData(v)
  }

  /** Best estimate of the playback position. AVPlay reports only about twice a second. */
  function currentPos(): number {
    const p = m.player
    if (p && p.video) return p.position()
    let pos = m.pos
    if (m.state === 'playing') pos += Math.min(Date.now() - m.posAt, 2000)
    return m.dur > 0 ? Math.min(pos, m.dur) : pos
  }

  function playbackState(): PlaybackState {
    return { positionMs: Math.round(currentPos()), paused: m.state !== 'playing' }
  }

  function reportProgress(): void {
    if (m.plan && m.reported && !m.dead) api.reportProgress(m.plan, playbackState())
  }

  function updateDuration(): void {
    const d = (m.player && m.player.duration()) || (m.plan && m.plan.durationMs) || (m.item && m.item.durationMs) || 0
    if (Math.abs(d - m.dur) > 1000) {
      m.dur = d
      setDur(d)
    }
  }

  // ---- seek bar (direct DOM writes) ------------------------------------------------

  function drawBar(): void {
    if (m.osd === 'hidden' || m.dead) return
    const pending = m.pendingSeek !== null
    const pos = pending ? (m.pendingSeek as number) : currentPos()
    const f = m.dur > 0 ? Math.max(0, Math.min(1, pos / m.dur)) : 0
    const bar = seekRef.current
    if (bar) {
      // One fill per chapter segment (a single one without chapters), each scaled to how much
      // of its own segment has played.
      const fills = bar.querySelectorAll('.seek-fill')
      const segs = m.chapters
      for (let i = 0; i < fills.length; i++) {
        let sf = f
        if (segs.length && m.dur > 0) {
          const start = segs[i] ? segs[i].startMs : 0
          const end = segs[i + 1] ? segs[i + 1].startMs : m.dur
          sf = end > start ? Math.max(0, Math.min(1, (pos - start) / (end - start))) : 0
        }
        (fills[i] as HTMLElement).style.transform = 'scaleX(' + sf + ')'
      }
    }
    // The head (thumb + label) spans the bar and slides by its own width; the label inside
    // slides back by the same fraction, so it stays on screen at both ends.
    if (headRef.current) headRef.current.style.transform = 'translateX(' + (f * 100) + '%)'
    if (labelRef.current) labelRef.current.style.transform = 'translateX(' + (-f * 100) + '%)'
    // While seeking and shortly after (a focused bar shows it too, through CSS).
    const scrub = pending || Date.now() - m.lastSeekAt < SCRUB_LABEL_MS
    const ci = chapterAt(m.chapters, pos)
    const cname = ci >= 0 ? chapterName(m.chapters, ci) : ''
    const text = fmt(pos) + '|' + fmt(m.dur) + '|' + pending + '|' + scrub + '|' + cname
    if (text === m.barText) return
    m.barText = text
    if (bar) bar.className = 'seek' + (scrub ? ' is-scrub' : '') + (m.chapters.length ? ' has-chapters' : '')
    if (labelNameRef.current) labelNameRef.current.textContent = cname
    if (labelTimeRef.current) labelTimeRef.current.textContent = fmt(pos)
    if (elapsedRef.current) {
      elapsedRef.current.textContent = fmt(pos)
      elapsedRef.current.className = 'osd-time' + (pending ? ' is-pending' : '')
    }
    if (chapterRef.current) chapterRef.current.textContent = cname
    if (totalRef.current) totalRef.current.textContent = fmt(m.dur)
  }

  // ---- controls visibility ---------------------------------------------------------

  function armHide(): void {
    window.clearTimeout(m.hideTimer)
    if (m.osd === 'hidden') return
    m.hideTimer = window.setTimeout(() => {
      if (m.dead) return
      // Stay up while paused, in a menu or mid-seek; look again later.
      if (m.state === 'playing' && !m.menu && m.pendingSeek === null) hideOsd()
      else armHide()
    }, HIDE_MS)
  }

  function showOsd(mode: Osd, moveFocus: boolean): void {
    if (m.error) return
    const prev = m.osd
    const nextMode = mode === 'compact' && prev === 'full' ? 'full' : mode
    m.osd = nextMode
    setOsd(nextMode)
    if (nextMode === 'full' && prev !== 'full' && moveFocus && !m.menu) {
      // While a mark is open the viewer will want its button next, not Play.
      focusKey(m.marking ? 'mark-' + m.marking.kind : 'play')
    }
    armHide()
    drawBar()
  }

  function hideOsd(): void {
    window.clearTimeout(m.hideTimer)
    m.osdByMouse = false
    m.osd = 'hidden'
    setOsd('hidden')
  }

  // ---- player lifecycle ------------------------------------------------------------

  function destroyPlayer(): void {
    const p = m.player
    m.player = null
    if (p) {
      try { p.destroy() } catch (e) { /* already gone */ }
    }
  }

  function createPlayer(): void {
    const container = containerRef.current
    if (!container) return
    let self: Player | null = null
    // Events from a player that has since been replaced are ignored.
    const events = {
      onState: (s: PlayerState, msg?: string) => { if (self && self === m.player) onState(s, msg) },
      onTime: (ms: number) => { if (self && self === m.player) onTime(ms) },
    }
    self = m.kind === 'avplay' ? new AvPlayPlayer(container, events) : new Html5Player(container, events)
    m.player = self
    m.started = false
    setPlayerGen((g) => g + 1)
  }

  function loadPlan(p: PlaybackPlan, startMs: number): void {
    if (m.dead) return
    destroyPlayer()
    m.plan = p
    m.reported = false
    m.startMs = startMs
    m.pos = startMs
    m.posAt = Date.now()
    setPlan(p)
    createPlayer()
    rlog('player', 'load ' + m.kind + ' ' + p.method + (p.hls ? ' hls' : '') + ' at ' + Math.round(startMs / 1000) + 's, audio #'
      + p.audioIndex + ', ' + p.subtitles.length + ' subtitle tracks')
    if (m.player) m.player.load({ url: p.url, hls: p.hls, startMs })
    updateDuration()
  }

  function fail(message: string): void {
    if (m.dead) return
    m.error = message
    setError(message)
    hideOsd()
    destroyPlayer()
  }

  async function retryWithoutHevc(id: string): Promise<void> {
    const seq = ++m.reloadSeq
    try {
      const base = await api.playback(id, m.caps, {})
      if (m.dead || seq !== m.reloadSeq) return
      m.basePlan = base
      const req = requestFor(m.wantAudio, m.wantSub)
      const p = Object.keys(req).length ? await api.playback(id, m.caps, req) : base
      if (m.dead || seq !== m.reloadSeq) return
      loadPlan(p, m.startMs)
    } catch (e) {
      fail(messageOf(e, 'This video cannot be played'))
    }
  }

  function onState(s: PlayerState, msg?: string): void {
    if (m.dead) return
    if (s !== m.state || msg) {
      rlog('player', m.kind + ' ' + m.state + ' -> ' + s + ' at ' + Math.round(currentPos() / 1000) + 's' + (msg ? ': ' + msg : ''),
        s === 'error' ? 'error' : 'info')
    }
    if (s === 'error') {
      // Tizen's <video> also plays MKV and native HLS, so AVPlay gets one fallback before
      // the viewer sees an error, but only if it never got going.
      if (m.kind === 'avplay' && !m.started && !m.fellBack && m.plan) {
        m.fellBack = true
        m.kind = 'html5'
        loadPlan(m.plan, m.startMs)
        return
      }
      // The browser's HEVC support can turn out to be a lie: ask again for a transcode.
      if (msg === CODEC_ERROR && !m.started && !m.codecFellBack && m.item
        && (m.caps.videoCodecs.indexOf('hevc') >= 0 || m.caps.hlsVideoCodecs.indexOf('hevc') >= 0)) {
        m.codecFellBack = true
        m.caps = withoutHevc(m.caps)
        rlog('player', 'codec error, retrying without hevc')
        retryWithoutHevc(m.item.id)
        return
      }
      fail(msg || 'The video could not be played')
      return
    }
    const prev = m.state
    m.state = s
    setPstate(s)
    if (s === 'playing') {
      m.posAt = Date.now()
      if (!m.started) {
        m.started = true
        onFirstPlaying()
      } else if (prev === 'paused') {
        reportProgress()
      }
      armHide()
    } else if (s === 'paused' && prev !== 'paused') {
      reportProgress()
      showOsd('full', true)
    } else if (s === 'ended') {
      onEnded()
    }
  }

  function onTime(ms: number): void {
    if (m.dead) return
    if (m.settle.holding()) {
      const target = m.settle.target as number
      if (!m.settle.accept(ms, Date.now())) return
      if (Math.abs(ms - target) > 500) rlog('seek', 'landed at ' + ms + ' ms for ' + target + ' ms (' + (ms - target) + ' ms)')
    }
    m.pos = ms
    m.posAt = Date.now()
    tick()
  }

  function onFirstPlaying(): void {
    const p = m.plan
    if (!p) return
    if (!m.reported) {
      m.reported = true
      api.reportStart(p, playbackState())
    }
    // The stream plays the server's default audio; switch inside the file where the player
    // can, otherwise ask the server for a stream with the wanted track.
    if (m.wantAudio >= 0 && p.audioIndex !== m.wantAudio) {
      const t = findAudio(p, m.wantAudio)
      if (t && m.player && m.player.selectAudio(t.ordinal)) {
        m.plan = Object.assign({}, p, { audioIndex: m.wantAudio })
        setPlan(m.plan)
      } else {
        m.inPlaceFailed = true
        reload(m.wantAudio, m.wantSub)
      }
    }
  }

  /** What to ask the server for, given the wanted tracks. */
  function requestFor(audio: number, sub: number): PlaybackRequest {
    const base = m.basePlan
    const req: PlaybackRequest = {}
    if (!base) return req
    const st = findSub(base, sub)
    // Image subtitles (PGS etc.) can only be shown burned into the picture.
    const burn = !!st && !st.isText
    if (burn) {
      req.burnSubtitleIndex = sub
      req.forceRemux = true
    }
    if (audio >= 0 && audio !== base.audioIndex) {
      const inPlace = m.kind === 'avplay' && base.method === 'direct' && !burn && !m.inPlaceFailed
      if (!inPlace) {
        // A browser cannot switch audio inside a raw file, so the server remuxes with it.
        req.audioIndex = audio
        req.forceRemux = true
      }
    }
    return req
  }

  /** Asks for a new stream for the wanted tracks and carries on from the current position. */
  async function reload(prevAudio: number, prevSub: number): Promise<void> {
    const old = m.plan
    const item = m.item
    if (!old || !item) return
    const seq = ++m.reloadSeq
    const pos = m.pendingSeek !== null ? m.pendingSeek : currentPos()
    let p: PlaybackPlan
    try {
      p = await api.playback(item.id, m.caps, requestFor(m.wantAudio, m.wantSub))
    } catch (e) {
      if (m.dead || seq !== m.reloadSeq) return
      m.wantAudio = prevAudio
      m.wantSub = prevSub
      setAudioIdx(prevAudio)
      setSubIdx(prevSub)
      showToast('Could not switch the track')
      return
    }
    if (m.dead || seq !== m.reloadSeq) return
    window.clearTimeout(m.seekTimer)
    m.pendingSeek = null
    if (m.reported) api.reportStop(old, { positionMs: Math.round(pos), paused: m.state !== 'playing' })
    loadPlan(p, pos)
  }

  // ---- position tick ---------------------------------------------------------------

  function updateCues(): void {
    const vis = m.cues.length ? cuesAt(m.cues, currentPos()) : []
    if (!sameCues(vis, m.shownCues)) {
      m.shownCues = vis
      setCues(vis)
    }
  }

  function checkSkip(pos: number): void {
    const a = activeSkip(m.skip, pos)
    const key = a ? a.kind + ':' + a.range.startMs + ':' + a.range.endMs : ''
    if (key === m.skipKey) return
    m.skipKey = key
    m.active = a
    setActive(a)
  }

  function creditsLeadToNext(range: Range): boolean {
    return !!m.next && m.dur > 0 && range.endMs >= m.dur - CREDITS_TO_END_MS
  }

  function checkCountdown(pos: number): void {
    const c = m.skip.credits
    // No auto-advance while the viewer is marking: the mark would be lost.
    const zone = !!c && creditsLeadToNext(c) && pos >= c.startMs && !m.marking
    if (zone && m.countdown === null && !m.countdownCancelled && m.state === 'playing') startCountdown()
    else if (!zone && m.countdown !== null) stopCountdown()
  }

  function tick(): void {
    if (m.dead) return
    const pos = currentPos()
    updateDuration()
    updateCues()
    checkSkip(pos)
    checkCountdown(pos)
    drawBar()
  }

  // ---- transport -------------------------------------------------------------------

  function play(): void {
    if (m.player) m.player.play()
  }

  function pause(): void {
    if (m.player) m.player.pause()
  }

  function togglePlay(): void {
    if (m.state === 'playing' || m.state === 'buffering') pause()
    else if (m.state !== 'ended') play()
  }

  /** One absolute seek, sent now. Clicks on the bar, skip and chapters land here directly. */
  function seekTo(ms: number): void {
    const p = m.player
    if (!p) return
    window.clearTimeout(m.seekTimer)
    m.pendingSeek = null
    const t = clampTarget(ms, m.dur)
    rlog('seek', 'seek to ' + t + ' ms (' + m.kind + ', shown ' + Math.round(currentPos()) + ' ms, state ' + m.state + ')')
    p.seek(t)
    m.pos = t
    m.posAt = Date.now()
    m.settle.start(t, m.posAt)
    m.lastSeekAt = m.posAt
    window.setTimeout(drawBar, SCRUB_LABEL_MS + 50) // takes the label down when paused too
    reportProgress()
    tick()
  }

  /**
   * ±10 s (and rewind/fast-forward). Every press counts and adds to one pending target, from
   * the position the viewer sees, so five presses are exactly 50 s. The bar and time show the
   * target at once. On AVPlay a single absolute seek goes out once the presses stop; a <video>
   * seeks on every press (its currentTime takes the new value at once). Only rewind and
   * fast-forward grow their step while the key is held.
   */
  function seekBy(dir: number, baseStep: number): void {
    if (!m.player || m.error) return
    let step = baseStep
    if (baseStep > SEEK_STEP_MS) {
      const now = Date.now()
      m.seekCount = now - m.seekAt < REPEAT_GAP_MS && dir === m.seekDir ? m.seekCount + 1 : 0
      m.seekAt = now
      m.seekDir = dir
      step = Math.max(baseStep, m.seekCount >= 12 ? 60000 : m.seekCount >= 5 ? 30000 : 0)
    }
    const shown = currentPos()
    const target = stepTarget(m.pendingSeek, shown, dir * step, m.dur)
    rlog('seek', 'press ' + (dir > 0 ? '+' : '-') + step / 1000 + 's: ' + (m.pendingSeek !== null ? 'pending ' + m.pendingSeek : 'shown ' + Math.round(shown))
      + ' -> ' + target + ' ms')
    if (m.osd === 'hidden') showOsd('compact', false)
    else armHide()
    if (m.kind !== 'avplay') {
      seekTo(target)
      return
    }
    m.pendingSeek = target
    m.lastSeekAt = Date.now()
    drawBar()
    window.clearTimeout(m.seekTimer)
    m.seekTimer = window.setTimeout(() => {
      if (m.dead || m.pendingSeek === null) return
      seekTo(m.pendingSeek)
    }, SEEK_COMMIT_MS)
  }

  /** Channel up/down (Page Up/Down): to the next chapter, or the start of this/previous one. */
  function jumpChapter(dir: number): void {
    if (!m.player || m.error || !m.chapters.length) return
    const pos = m.pendingSeek !== null ? m.pendingSeek : currentPos()
    const t = dir > 0 ? nextChapterStart(m.chapters, pos) : prevChapterStart(m.chapters, pos)
    rlog('seek', 'chapter ' + (dir > 0 ? 'next' : 'previous') + ' from ' + Math.round(pos) + ' ms -> ' + (t === null ? 'none' : t + ' ms'))
    if (t === null) return
    if (m.osd === 'hidden') showOsd('compact', false)
    seekTo(t)
  }

  function chooseChapter(index: number): void {
    const c = m.chapters[index]
    closeMenu()
    if (!c) return
    seekTo(c.startMs)
    if (m.osd === 'full') focusKey('chapters')
  }

  function leave(): void {
    if (m.navigated) return
    m.navigated = true
    nav.back()
  }

  function goNext(): void {
    const n = m.next
    if (!n || m.navigated) return
    m.navigated = true
    stopCountdown()
    // replace() remounts this screen with a new key, so nothing has to be reset here.
    nav.replace({ name: 'player', id: n.id })
  }

  function onEnded(): void {
    if (m.marking && m.marking.kind === 'credits') {
      finishMark(m.dur || currentPos())
      // The viewer is being asked where to save it; leave once that is answered.
      if (m.menu === 'markscope') {
        m.endedPending = true
        return
      }
    }
    if (m.next) goNext()
    else leave()
  }

  // ---- smart skip ------------------------------------------------------------------

  function doSkip(): void {
    const a = m.active
    if (!a) return
    if (a.kind === 'credits' && creditsLeadToNext(a.range)) {
      goNext()
      return
    }
    seekTo(a.range.endMs)
    if (m.osd === 'full') focusKey('play')
  }

  function startCountdown(): void {
    m.countdown = COUNTDOWN_S
    setCountdown(COUNTDOWN_S)
    window.clearInterval(m.countdownTimer)
    m.countdownTimer = window.setInterval(() => {
      if (m.dead || m.countdown === null || m.state !== 'playing') return
      const n = m.countdown - 1
      if (n <= 0) {
        goNext()
        return
      }
      m.countdown = n
      setCountdown(n)
    }, 1000)
  }

  function stopCountdown(): void {
    window.clearInterval(m.countdownTimer)
    if (m.countdown === null) return
    m.countdown = null
    if (!m.dead) setCountdown(null)
  }

  function pressMark(kind: SegmentKind): void {
    const pos = currentPos()
    if (m.marking && m.marking.kind === kind) finishMark(pos)
    else setMarkingM({ kind, startMs: pos })
  }

  function finishMark(endMs: number): void {
    const mk = m.marking
    if (!mk) return
    setMarkingM(null)
    const range: Range = { startMs: Math.min(mk.startMs, endMs), endMs: Math.max(mk.startMs, endMs) }
    if (!isUsableMark(range)) {
      showToast('Too short to save, mark it again')
      return
    }
    const it = m.item
    if (!it) return
    if (it.kind === 'episode' && it.seasonId) {
      if (m.skipData.season[mk.kind]) {
        m.pendingMark = { kind: mk.kind, range }
        openMenu('markscope', 'mark-' + mk.kind)
        return
      }
      saveSeason(mk.kind, range)
    } else {
      saveItem(mk.kind, range)
    }
  }

  function saveSeason(kind: SegmentKind, range: Range): void {
    const it = m.item
    if (!it || !it.seasonId) return
    const season = Object.assign({}, m.skipData.season)
    let saving: Promise<void>
    if (kind === 'intro') {
      season.intro = range
      saving = extras.saveSeasonMark(it.seasonId, 'intro', range.startMs, range.endMs)
    } else {
      const t = creditsTemplate(range, m.dur)
      season.credits = t
      saving = extras.saveSeasonMark(it.seasonId, 'credits', t.startFromEndMs, t.endFromEndMs)
    }
    // This episode uses exactly what was marked, even where the server has its own range.
    const own = Object.assign({}, m.skipData.item)
    // A mark saved earlier for this episode alone would win over the new one next time.
    if (own[kind]) saving = saving.then(() => extras.saveItemMark(it.id, kind, range))
    own[kind] = range
    setSkipDataM({ season, item: own })
    saving.then(
      () => showToast(kindLabel(kind) + ' saved for this season'),
      () => showToast('Could not save the ' + kind + ' mark'),
    )
  }

  function saveItem(kind: SegmentKind, range: Range): void {
    const it = m.item
    if (!it) return
    const own = Object.assign({}, m.skipData.item)
    own[kind] = range
    setSkipDataM({ season: m.skipData.season, item: own })
    const where = it.kind === 'episode' ? 'this episode' : it.kind === 'movie' ? 'this movie' : 'this video'
    extras.saveItemMark(it.id, kind, range).then(
      () => showToast(kindLabel(kind) + ' saved for ' + where),
      () => showToast('Could not save the ' + kind + ' mark'),
    )
  }

  function chooseScope(season: boolean): void {
    const pm = m.pendingMark
    m.pendingMark = null
    closeMenu()
    if (pm) {
      if (season) saveSeason(pm.kind, pm.range)
      else saveItem(pm.kind, pm.range)
    }
  }

  // ---- menus and tracks ------------------------------------------------------------

  function openMenu(which: Menu, opener: string): void {
    m.menu = which
    m.menuOpener = opener
    setMenu(which)
    window.clearTimeout(m.hideTimer)
  }

  function closeMenu(): void {
    const was = m.menu
    m.menu = null
    setMenu(null)
    if (was === 'markscope') {
      m.pendingMark = null
      if (m.endedPending) {
        m.endedPending = false
        if (m.next) goNext()
        else leave()
        return
      }
    }
    armHide()
  }

  function rememberChoice(choice: TrackChoice): void {
    const key = m.seriesKey
    if (!key) return
    saveTrackChoice(key, Object.assign({}, loadTrackChoice(key) || {}, choice))
  }

  function chooseAudio(index: number): void {
    closeMenu()
    const p = m.plan
    if (!p || index === m.wantAudio) return
    const prev = m.wantAudio
    m.wantAudio = index
    setAudioIdx(index)
    const t = findAudio(p, index)
    if (t) rememberChoice({ audio: languageCode(t.language) })
    if (p.audioIndex === index) return
    if (t && m.kind === 'avplay' && p.method === 'direct' && !m.inPlaceFailed && m.started && m.player
      && m.player.selectAudio(t.ordinal)) {
      m.plan = Object.assign({}, p, { audioIndex: index })
      setPlan(m.plan)
      return
    }
    if (m.kind === 'avplay' && p.method === 'direct') m.inPlaceFailed = true
    reload(prev, m.wantSub)
  }

  function chooseSub(index: number): void {
    closeMenu()
    const p = m.plan
    if (!p || index === m.wantSub) return
    const prev = m.wantSub
    m.wantSub = index
    setSubIdx(index)
    const t = findSub(p, index)
    rememberChoice({ subtitles: t ? languageCode(t.language) : 'off', subtitlesFull: !!t && !isSignsTrack(t), subtitlesHi: !!t && !isSignsTrack(t) ? t.isHearingImpaired : undefined })
    rlog('subs', 'chosen ' + (t ? subDesc(t) : 'off') + ' (menu)')
    // Text tracks are drawn here; only burned-in ones need a different stream.
    const needBurn = !!t && !t.isText
    if (needBurn ? p.burnedSubtitleIndex !== index : p.burnedSubtitleIndex >= 0) reload(m.wantAudio, prev)
  }

  function toggleFullscreen(): void {
    // Browser: the Fullscreen API; Windows app: a message to the shell (src/fullscreen.ts).
    const r = fs.isActive() ? fs.exit() : fs.enter()
    r.then(undefined, () => undefined) // refused (no user gesture): nothing to do
  }

  // ---- keys ------------------------------------------------------------------------

  function onKey(a: Action): boolean {
    if (m.error) return false // "Go back" is focused; back pops the screen
    if (m.osd !== 'hidden') armHide()
    switch (a) {
      case 'playpause': togglePlay(); return true
      case 'play': play(); return true
      case 'pause': pause(); return true
      case 'stop': leave(); return true
      case 'rew': seekBy(-1, 30000); return true
      case 'ff': seekBy(1, 30000); return true
      case 'next': goNext(); return true
      case 'chup': if (!m.menu && m.chapters.length) { jumpChapter(1); return true } return false
      case 'chdown': if (!m.menu && m.chapters.length) { jumpChapter(-1); return true } return false
      default: break
    }
    if (a === 'back') {
      if (m.menu) { closeMenu(); return true }
      if (m.countdown !== null) {
        m.countdownCancelled = true
        stopCountdown()
        return true
      }
      if (m.marking) {
        setMarkingM(null)
        showToast('Marking cancelled')
        return true
      }
      if (m.osd !== 'hidden') { hideOsd(); return true }
      return false
    }
    if (m.menu) return false // move inside the menu; enter picks
    if (a === 'up' || a === 'down' || a === 'enter') m.osdByMouse = false
    if (m.osd !== 'full') {
      if (a === 'left' || a === 'right') {
        seekBy(a === 'left' ? -1 : 1, 10000)
        return true
      }
      if (a === 'enter') {
        if (m.countdown !== null) { goNext(); return true }
        if (m.active) { doSkip(); return true }
      }
      if (a === 'enter' || a === 'up' || a === 'down') {
        showOsd('full', true)
        return true
      }
      return false
    }
    // Full controls brought up by the mouse: the arrows keep seeking (as when the controls are
    // hidden) until Up, Down or Enter says the viewer wants to move between the buttons.
    if (m.osdByMouse && (a === 'left' || a === 'right')) {
      seekBy(a === 'left' ? -1 : 1, SEEK_STEP_MS)
      return true
    }
    // Full controls: the seek bar takes left/right itself when it has focus.
    if (seekRef.current && focused() === seekRef.current) {
      if (a === 'left' || a === 'right') {
        seekBy(a === 'left' ? -1 : 1, 10000)
        return true
      }
      if (a === 'enter') { togglePlay(); return true }
    }
    return false
  }

  useKeys(onKey, props.active)

  // ---- effects ---------------------------------------------------------------------

  // Start up: item, tracks, stream. Extras run alongside and never hold up playback.
  useEffect(() => {
    const run = async () => {
      let it: MediaItem
      try {
        it = await api.item(props.id)
      } catch (e) {
        fail(messageOf(e, 'Could not load this video'))
        return
      }
      if (m.dead) return
      m.item = it
      m.seriesKey = it.seriesId || it.id
      setItem(it)
      updateDuration()

      extras.skip(it.seasonId, it.id).then((d) => {
        // Keep anything marked in the meantime.
        if (!m.dead) setSkipDataM({
          season: Object.assign({}, d.season, m.skipData.season),
          item: Object.assign({}, d.item, m.skipData.item),
        })
      }, () => undefined)
      api.segments(it.id).then((s) => { if (!m.dead) setSegments(s) }, () => undefined)
      if (it.kind === 'episode') {
        api.episodeAfter(it).then((n) => {
          if (m.dead) return
          m.next = n
          setNext(n)
        }, () => undefined)
      }
      // The title's original language (TMDB, via the companion): the audio to start with when
      // the viewer has not picked one for this series. Episodes ask with the series' TMDB id.
      // Only asked when the file has a choice to make (Unmanic leaves one track once encoded).
      const originalOf = (): Promise<string | null> => within(
        (it.kind === 'episode' && it.seriesId ? api.item(it.seriesId) : Promise.resolve(it)).then((t) => {
          const id = tmdbIdOf(t.providerIds)
          return id ? extras.titleInfo(it.kind === 'episode' ? 'series' : 'movie', id).then((i) => i.originalLanguage) : null
        }),
        ORIGINAL_TIMEOUT_MS, null as string | null)
      const libPrefs = within(
        Promise.all([api.libraryOf(it.id), extras.libraryPrefs()]).then(([lib, all]) => (lib && all[lib]) || null),
        EXTRAS_TIMEOUT_MS, null)

      let base: PlaybackPlan
      try {
        base = await api.playback(it.id, m.caps, {})
      } catch (e) {
        fail(messageOf(e, 'This video cannot be played'))
        return
      }
      const lib = await libPrefs
      const saved = loadTrackChoice(m.seriesKey)
      const orig = base.audio.length > 1 && !(saved && saved.audio) ? await originalOf() : null
      if (m.dead) return

      const prefs = effectivePrefs(saved, lib, base.subtitles)
      const audio = pickAudio(base.audio, startAudio(saved, lib, orig), base.audioIndex)
      const at = findAudio(base, audio)
      const sub = pickSubtitle(base.subtitles, prefs.subtitles || '', at ? at.language : '', base.defaultSubtitleIndex,
        prefs.subtitlesFull, prefs.subtitlesHi !== false)
      const st0 = findSub(base, sub)
      rlog('subs', 'start: ' + base.subtitles.length + ' tracks, pref "' + (prefs.subtitles || '') + '"'
        + (prefs.subtitlesFull ? ' full' : '') + ' (' + (saved && saved.subtitles ? 'saved for ' + (m.item && m.item.seriesId ? 'series' : 'item')
        + (typeof saved.subtitlesFull === 'boolean' ? '' : ', old save') : lib && lib.subtitles ? 'library' : 'default English, CC first') + '), audio ' + (at ? at.language : '?') + ' (original ' + (orig || '?') + ')' + ', server default '
        + base.defaultSubtitleIndex + ' -> ' + (st0 ? subDesc(st0) : 'none'))
      m.basePlan = base
      m.wantAudio = audio
      m.wantSub = sub

      let p = base
      const req = requestFor(audio, sub)
      if (Object.keys(req).length) {
        try {
          p = await api.playback(it.id, m.caps, req)
        } catch (e) {
          // Play with the server's defaults rather than not at all.
          p = base
          m.wantAudio = base.audioIndex
          const st = findSub(base, sub)
          if (st && !st.isText) m.wantSub = -1
          showToast('Could not switch to the preferred tracks')
        }
        if (m.dead) return
      }
      setAudioIdx(m.wantAudio)
      setSubIdx(m.wantSub)

      const total = p.durationMs || it.durationMs || 0
      let start = props.restart ? 0 : it.positionMs || 0
      if (total > 0 && start >= total * 0.98) start = 0
      loadPlan(p, start)
    }
    run()

    const onVisibility = () => { if (document.hidden) pause() }
    document.addEventListener('visibilitychange', onVisibility)
    const onFs = () => { if (!m.dead) setFullscreen(fs.isActive()) }
    const offFs = fsSupported ? fs.onChange(onFs) : null
    // Media keys and the system overlay (browser, Windows app).
    setMediaSession({
      play: () => play(),
      pause: () => pause(),
      toggle: () => togglePlay(),
      next: () => goNext(),
      previous: () => { if (m.chapters.length && currentPos() > 5000) jumpChapter(-1); else seekTo(0) },
    })
    // AVPlay reports the time about twice a second; tick in between for tighter subtitles.
    const ticker = window.setInterval(() => { if (m.state === 'playing') tick() }, 100)
    const progress = window.setInterval(() => { if (m.state === 'playing') reportProgress() }, PROGRESS_MS)

    return () => {
      const pos = Math.round(m.pendingSeek !== null ? m.pendingSeek : currentPos())
      m.dead = true
      document.removeEventListener('visibilitychange', onVisibility)
      if (offFs) offFs()
      setMediaSession(null)
      window.clearInterval(ticker)
      window.clearInterval(progress)
      window.clearInterval(m.countdownTimer)
      window.clearTimeout(m.hideTimer)
      window.clearTimeout(m.seekTimer)
      window.clearTimeout(m.toastTimer)
      if (m.plan && m.reported) api.reportStop(m.plan, { positionMs: pos, paused: true })
      rlog('player', 'closed at ' + Math.round(pos / 1000) + 's')
      flushRemoteLog()
      destroyPlayer()
    }
  }, [])

  // While on screen: on AVPlay the page goes transparent so the TV's video layer shows (a
  // browser keeps the dark page behind its <video>), and the TV must not start its screen saver.
  useEffect(() => {
    if (!props.active) return
    const root = document.documentElement
    if (m.kind === 'avplay') root.classList.add('tv-video')
    setScreenSaver(false)
    return () => {
      root.classList.remove('tv-video')
      setScreenSaver(true)
      if (!m.dead) pause()
    }
  }, [props.active])

  // Title in the system media overlay.
  useEffect(() => {
    if (!item) return
    setMediaTitle(item.kind === 'episode' ? item.seriesTitle || item.title : item.title, item.kind === 'episode' ? episodeLine(item) : '')
  }, [item])

  // Subtitles: styled (JASSUB) for ASS in the browser, plain text drawn here otherwise.
  useEffect(() => {
    m.cues = []
    updateCues()
    setSubsLoading(false)
    const p = m.plan
    const track = p ? findSub(p, subIdx) : undefined
    if (!p || !track || !track.isText) return
    let cancelled = false
    let styled: StyledSubs | null = null
    let slowTimer = 0

    const plain = () => {
      const url = api.subtitleUrl(p, track, track.isAss ? 'ass' : 'json')
      const began = Date.now()
      rlog('subs', 'fetch ' + subDesc(track) + ' as ' + (track.isAss ? 'ass' : 'json') + ' (player ' + m.kind + ')')
      // The first request for an embedded track makes Jellyfin read the whole file to extract
      // it (seen: 20 s to over 2 min for one film), so say that something is coming.
      slowTimer = window.setTimeout(() => { if (!cancelled && !m.dead) setSubsLoading(true) }, SUBS_SLOW_MS)
      fetch(url)
        .then((r) => {
          rlog('subs', 'HTTP ' + r.status + ' after ' + (Date.now() - began) + ' ms' + (cancelled ? ' (track changed meanwhile)' : ''))
          if (!r.ok) throw new Error('HTTP ' + r.status)
          return track.isAss ? r.text().then(parseAssPlain) : r.json().then(parseTrackEvents)
        })
        .then((list) => {
          window.clearTimeout(slowTimer)
          if (cancelled || m.dead) return
          setSubsLoading(false)
          const first = list.length ? Math.round(list[0].startMs / 1000) + 's' : '-'
          rlog('subs', list.length + ' cues, first at ' + first + ', now at ' + Math.round(currentPos() / 1000) + 's',
            list.length ? 'info' : 'warn')
          m.cues = list
          updateCues()
          if (!list.length) showToast('This subtitle track is empty')
        }, (e) => {
          window.clearTimeout(slowTimer)
          rlog('subs', 'failed: ' + (e && e.message ? e.message : String(e)), 'error')
          if (cancelled || m.dead) return
          setSubsLoading(false)
          showToast('Subtitles could not be loaded')
        })
    }

    const video = m.player ? m.player.video : null
    if (!isTizen && track.isAss && video) {
      startStyledSubs(video, api.subtitleUrl(p, track, 'ass'), p.fontUrls).then((s) => {
        if (cancelled) {
          if (s) s.destroy()
          return
        }
        if (s) styled = s
        else plain()
      })
    } else {
      plain()
    }
    return () => {
      cancelled = true
      window.clearTimeout(slowTimer)
      if (styled) styled.destroy()
    }
  }, [plan, subIdx, playerGen])

  // A menu traps navigation; it opens on the current choice and gives focus back on close.
  useEffect(() => {
    const el = menuRef.current
    if (!menu || !el) return
    pushScope(el)
    focusEl((el.querySelector('[data-current]') || el.querySelector('[data-f]')) as HTMLElement | null)
    const opener = m.menuOpener
    return () => {
      popScope(el)
      if (!m.dead && opener) focusKey(opener)
    }
  }, [menu])

  useEffect(() => {
    checkSkip(currentPos())
    m.barText = '' // segments may have been re-rendered: write everything again
    drawBar()
  }, [skip, osd, chapters])

  useEffect(() => {
    if (error) focusKey('goback')
  }, [error])

  // ---- render ----------------------------------------------------------------------

  const pct = (ms: number) => (dur > 0 ? Math.max(0, Math.min(100, (ms / dur) * 100)) : 0)
  const zones: { kind: SegmentKind; r: ResolvedRange }[] = []
  if (skip.intro) zones.push({ kind: 'intro', r: skip.intro })
  if (skip.credits) zones.push({ kind: 'credits', r: skip.credits })
  const segs = barSegments(chapters, dur)

  const busy = !error && (pstate === 'loading' || pstate === 'buffering')
  const skipNext = !!active && active.kind === 'credits' && !!next && dur > 0 && active.range.endMs >= dur - CREDITS_TO_END_MS
  const skipLabel = !active ? '' : skipNext ? 'Next episode' : active.kind === 'intro' ? 'Skip intro' : 'Skip credits'
  const showSkip = !!active && !error && countdown === null && !menu
  const playing = pstate === 'playing' || pstate === 'buffering'
  const curSub = plan ? findSub(plan, subIdx) : undefined
  const topCues = cues.filter((c) => c.top)
  const bottomCues = cues.filter((c) => !c.top)

  const rootClass = 'player osd-' + osd + (busy ? ' is-busy' : '') + (menu === 'chapters' ? ' has-chapters' : '')

  // Round icon buttons. The label shows as a caption under the focused button (a remote has
  // no hover, so no tooltip), and always while `on` (an open mark waiting for its end).
  // With `text` the button is a pill that shows the label itself.
  const btn = (
    key: string, icon: IconName, label: string, onClick: () => void,
    opt?: { first?: boolean; big?: boolean; on?: boolean; text?: string; capEnd?: boolean },
  ) => {
    const o = opt || {}
    const cls = 'pbtn' + (o.text ? ' pbtn-pill' : '') + (o.big ? ' pbtn-big' : '') + (o.on ? ' is-on' : '')
      + (o.capEnd ? ' cap-end' : '')
    return (
      <div
        key={key}
        class={cls}
        role="button"
        aria-label={label}
        data-f
        data-fk={key}
        data-f-first={o.first ? true : undefined}
        tabIndex={-1}
        onClick={onClick}
      >
        <span class="pbtn-face">
          <Icon name={icon} />
          {o.text ? <span class="pbtn-text">{o.text}</span> : null}
        </span>
        {o.text ? null : <span class="pbtn-cap"><span class="pbtn-cap-text glass-pill">{label}</span></span>}
      </div>
    )
  }
  const markingIntro = !!marking && marking.kind === 'intro'
  const markingCredits = !!marking && marking.kind === 'credits'

  return (
    <ScreenFrame active={props.active} class={rootClass}>
      <div
        class="player-root"
        onMouseMove={() => {
          if (m.error) return
          if (m.osd !== 'full') m.osdByMouse = true
          showOsd('full', false)
        }}
      >
        <div class="player-video" ref={containerRef} />
        <div class="player-hit" onClick={() => { togglePlay(); showOsd('full', false) }} />

        {curSub && curSub.isText && (
          <div class="player-subs">
            {topCues.length > 0 && (
              <div class="subs-top">
                {topCues.map((c, i) => <div key={i} class="sub-cue">{c.text}</div>)}
              </div>
            )}
            {(bottomCues.length > 0 || subsLoading) && (
              <div class="subs-bottom">
                {bottomCues.map((c, i) => <div key={i} class="sub-cue">{c.text}</div>)}
                {subsLoading && bottomCues.length === 0 && <div class="sub-loading">Loading subtitles…</div>}
              </div>
            )}
          </div>
        )}

        <div class="osd">
          <div class="osd-top">
            {item && (
              <div class="osd-title">
                {item.kind === 'episode' ? item.seriesTitle || item.title : item.title}
                {plan && plan.method === 'transcode' && <span class="osd-badge">Transcoding</span>}
              </div>
            )}
            {item && item.kind === 'episode' && <div class="osd-subtitle">{episodeLine(item)}</div>}
          </div>

          <div class="osd-bottom">
            {/* The bottom scrim behind the seek bar and buttons. */}
            <div class="osd-panel" aria-hidden="true" />
            <div
              class="seek"
              ref={seekRef}
              data-f
              data-fk="seek"
              tabIndex={-1}
              onClick={(e) => {
                // Enter on the focused bar arrives as a synthetic click with no position.
                if (e.detail === 0 || !seekRef.current || m.dur <= 0) return
                const r = seekRef.current.getBoundingClientRect()
                seekTo(((e.clientX - r.left) / r.width) * m.dur)
              }}
            >
              <div class="seek-track">
                {segs.map((g, i) => (
                  <div key={i} class={'seek-seg' + (i === 0 ? ' is-first' : '') + (i === segs.length - 1 ? ' is-last' : '')}
                    style={{ left: g.left + '%', width: g.width + '%' }}>
                    <div class="seek-fill" />
                  </div>
                ))}
                {zones.map((z) => (
                  <div
                    key={z.kind}
                    class={'seek-zone seek-zone-' + z.kind}
                    style={{ left: pct(z.r.startMs) + '%', width: (pct(z.r.endMs) - pct(z.r.startMs)) + '%' }}
                  />
                ))}
                <div class="seek-head" ref={headRef}>
                  <div class="seek-label glass-pill" ref={labelRef}>
                    <span class="seek-label-name" ref={labelNameRef} />
                    <span class="seek-label-time" ref={labelTimeRef}>0:00</span>
                  </div>
                  <div class="seek-thumb" />
                </div>
              </div>
            </div>
            <div class="osd-times">
              <span class="osd-now">
                <span class="osd-time" ref={elapsedRef}>0:00</span>
                <span class="osd-chapter" ref={chapterRef} />
              </span>
              <span class="osd-time" ref={totalRef}>0:00</span>
            </div>

            <div class="osd-buttons">
              <div class="osd-group osd-group-start">
                {next && btn('next', 'skip-next', 'Next episode', goNext, { text: 'Next episode' })}
              </div>
              <div class="osd-group osd-group-center">
                {btn('back10', 'replay-10', 'Back 10 seconds', () => seekBy(-1, 10000))}
                {btn('play', playing ? 'pause' : 'play', playing ? 'Pause' : 'Play', togglePlay, { first: true, big: true })}
                {btn('fwd10', 'forward-10', 'Forward 10 seconds', () => seekBy(1, 10000))}
              </div>
              <div class="osd-group osd-group-end">
                {plan && plan.audio.length > 0 && btn('audio', 'audio-track', 'Audio', () => openMenu('audio', 'audio'))}
                {plan && plan.subtitles.length > 0 && btn('subs', 'subtitles', 'Subtitles', () => openMenu('subs', 'subs'))}
                {chapters.length > 0 && btn('chapters', 'chapters', 'Chapters', () => openMenu('chapters', 'chapters'))}
                {btn('mark-intro', 'flag', markingIntro ? 'Intro ends here' : 'Mark intro', () => pressMark('intro'),
                  { on: markingIntro })}
                {btn('mark-credits', 'flag-checkered', markingCredits ? 'Credits end here' : 'Mark credits', () => pressMark('credits'),
                  { on: markingCredits, capEnd: !fsSupported })}
                {fsSupported && btn('fullscreen', fullscreen ? 'fullscreen-exit' : 'fullscreen',
                  fullscreen ? 'Exit fullscreen' : 'Fullscreen', toggleFullscreen, { capEnd: true })}
              </div>
            </div>
          </div>
        </div>

        {showSkip && (
          <div class="skip-btn glass-pill" role="button" data-f data-fk="skip" tabIndex={-1} onClick={doSkip}>
            <Icon name={skipNext ? 'skip-next' : 'chevrons-right'} />
            <span class="skip-btn-text">{skipLabel}</span>
          </div>
        )}

        {countdown !== null && next && (
          <div class="next-card glass">
            <div class="next-card-title">Next episode in {countdown}</div>
            <div class="next-card-name">{episodeLine(next)}</div>
            <div class="pbtn pbtn-pill next-card-btn" role="button" data-f data-fk="next-now" tabIndex={-1} onClick={goNext}>
              <span class="pbtn-face"><Icon name="play" /><span class="pbtn-text">Play now</span></span>
            </div>
            <div class="next-card-hint">Back to cancel</div>
          </div>
        )}

        {marking && (
          <div class="mark-hint glass">
            <Icon name={marking.kind === 'intro' ? 'flag' : 'flag-checkered'} class="mark-hint-icon" />
            Marking {marking.kind === 'intro' ? 'the intro' : 'the credits'} from {fmt(marking.startMs)}.
            Press “{marking.kind === 'intro' ? 'Intro ends here' : 'Credits end here'}” where it ends. Back cancels.
          </div>
        )}

        {menu === 'chapters' && (
          <div class="player-chapters" ref={menuRef} role="menu">
            <div class="player-chapters-head">
              <Icon name="chapters" />Chapters
              <span class="player-chapters-count">{chapters.length}</span>
            </div>
            <div class="player-chapters-row" data-hscroll>
              {chapters.map((c, i) => (
                <ChapterCard key={i} index={i} chapter={c} name={chapterName(chapters, i)}
                  image={c.image ? api.imageUrl(c.image, 384) : ''}
                  current={i === chapterAt(chapters, m.pendingSeek !== null ? m.pendingSeek : currentPos())}
                  onClick={() => chooseChapter(i)} />
              ))}
            </div>
            <div class="player-chapters-hint">Enter plays from there · Back closes</div>
          </div>
        )}

        {menu && menu !== 'chapters' && plan && (
          <div class="sheet player-menu" ref={menuRef} role="menu">
            <div class="sheet-grab" />
            <div class="sheet-head player-menu-title">
              {menu === 'audio' && <div class="sheet-title"><Icon name="audio-track" />Audio</div>}
              {menu === 'subs' && <div class="sheet-title"><Icon name="subtitles" />Subtitles</div>}
              {menu === 'markscope' && <div class="sheet-title"><Icon name="flag" />Save the mark for</div>}
              {menu === 'markscope' && <div class="sheet-sub">This season already has a mark.</div>}
            </div>
            <div class="sheet-body player-menu-list" data-vscroll>
              {menu === 'audio' && plan.audio.map((t) => (
                <MenuItem key={t.index} current={t.index === audioIdx} onClick={() => chooseAudio(t.index)}
                  label={trackLabel(t.language, t.label, 'Track ' + (t.ordinal + 1))} />
              ))}
              {menu === 'subs' && (
                <MenuItem current={subIdx < 0} onClick={() => chooseSub(-1)} label="Off" />
              )}
              {menu === 'subs' && plan.subtitles.map((t, i) => (
                <MenuItem key={t.index} current={t.index === subIdx} onClick={() => chooseSub(t.index)}
                  label={trackLabel(t.language, t.label, 'Subtitle ' + (i + 1)) + (t.isForced ? ' (forced)' : '')} />
              ))}
              {menu === 'markscope' && <MenuItem current onClick={() => chooseScope(false)} label="This episode only" />}
              {menu === 'markscope' && <MenuItem current={false} onClick={() => chooseScope(true)} label="Whole season" />}
            </div>
          </div>
        )}

        {toast && <div class="toast player-toast" role="status"><span class="toast-body">{toast}</span></div>}

        {busy && <div class="player-spinner" />}

        {error && (
          <div class="player-error">
            <Icon name="error" class="player-error-icon" />
            <div class="player-error-title">Can’t play this video</div>
            <div class="player-error-msg">{error}</div>
            <div class="pbtn pbtn-pill" role="button" data-f data-fk="goback" tabIndex={-1} onClick={leave}>
              <span class="pbtn-face"><Icon name="chevron-left" /><span class="pbtn-text">Go back</span></span>
            </div>
          </div>
        )}
      </div>
    </ScreenFrame>
  )
}

function MenuItem(props: { label: string; current: boolean; onClick: () => void }) {
  return (
    <div
      class={'list-item player-menu-item' + (props.current ? ' is-current' : '')}
      role="menuitemradio"
      aria-checked={props.current ? 'true' : 'false'}
      data-f
      data-current={props.current ? true : undefined}
      tabIndex={-1}
      onClick={props.onClick}
    >
      <span class="list-lead player-menu-check">{props.current ? <Icon name="check" /> : null}</span>
      <span class="list-main"><span class="list-title no-liga">{props.label}</span></span>
    </div>
  )
}

function ChapterCard(props: { index: number; chapter: Chapter; name: string; image: string; current: boolean; onClick: () => void }) {
  return (
    <div
      class={'chapter-card' + (props.current ? ' is-current' : '')}
      role="menuitem"
      aria-label={props.name + ', ' + fmt(props.chapter.startMs)}
      data-f
      data-current={props.current ? true : undefined}
      tabIndex={-1}
      onClick={props.onClick}
    >
      <div class="chapter-card-art">
        {props.image
          ? <img class="chapter-card-img" src={props.image} alt="" />
          : <span class="chapter-card-num">{props.index + 1}</span>}
        <span class="chapter-card-time no-liga">{fmt(props.chapter.startMs)}</span>
        {props.current && <span class="chapter-card-now">Now</span>}
      </div>
      <div class="chapter-card-name">{props.name}</div>
    </div>
  )
}
