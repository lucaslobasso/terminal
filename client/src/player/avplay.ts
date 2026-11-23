// Player on Samsung's AVPlay, the TV's native media pipeline. It plays MKV, HEVC and HDR
// directly, and draws the picture on a layer behind the web page, so the page has to be
// transparent wherever the video should show through.

import { rlog } from '../ui/transit/src/shell/remote-log'
import { SeekSender } from './seek-queue'
import type { Player, PlayerEvents, PlayerSource } from './types'

/* eslint-disable @typescript-eslint/no-explicit-any */

/** How long a seekTo may go unanswered before the next one is allowed. */
const SEEK_ANSWER_MS = 8000

function avplay(): any {
  return (window as any).webapis.avplay
}

export class AvPlayPlayer implements Player {
  readonly video = null
  private events: PlayerEvents
  private surface: HTMLElement
  private positionMs = 0
  private dead = false
  /** play() has run: AVPlay accepts seekTo only in PLAYING or PAUSED. */
  private ready = false
  /** A seek asked for before that, sent once playback starts. */
  private earlySeek: number | null = null
  /** One absolute seekTo at a time; the newest target waits for the answer. */
  private seeks = new SeekSender((t) => this.sendSeek(t))
  private seekRetried = false
  private retryTimer = 0

  constructor(container: HTMLElement, events: PlayerEvents) {
    this.events = events
    const o = document.createElement('object')
    o.setAttribute('type', 'application/avplayer')
    o.className = 'video-surface'
    container.appendChild(o)
    this.surface = o
  }

  load(source: PlayerSource): void {
    const av = avplay()
    this.events.onState('loading')
    try {
      try { av.close() } catch (e) { /* nothing was open */ }
      av.open(source.url)
      // The app is laid out on a 1920x1080 canvas whatever the panel resolution is.
      av.setDisplayRect(0, 0, 1920, 1080)
      try { av.setDisplayMethod('PLAYER_DISPLAY_MODE_LETTER_BOX') } catch (e) { /* keeps the default */ }
      av.setListener({
        onbufferingstart: () => { if (!this.dead) this.events.onState('buffering') },
        onbufferingcomplete: () => { if (!this.dead) this.events.onState(this.isPaused() ? 'paused' : 'playing') },
        oncurrentplaytime: (ms: number) => {
          // While a seek runs AVPlay can still report the old position; the target stands.
          if (this.dead || this.seeks.inFlight !== null) return
          this.positionMs = ms
          this.events.onTime(ms)
        },
        onstreamcompleted: () => { if (!this.dead) this.events.onState('ended') },
        onerror: (type: string) => {
          rlog('avplay', 'onerror ' + type, 'error')
          if (!this.dead) this.events.onState('error', 'The TV could not play the video (' + type + ')')
        },
        onevent: (type: string, data: string) => { rlog('avplay', 'event ' + type + ' ' + (data || '')) },
      })
      av.prepareAsync(() => {
        if (this.dead) return
        const begin = () => {
          try {
            av.play()
            this.ready = true
            this.events.onState('playing')
            if (this.earlySeek !== null) {
              const t = this.earlySeek
              this.earlySeek = null
              this.seek(t)
            }
          } catch (e) {
            rlog('avplay', 'play() threw ' + String(e), 'error')
            this.events.onState('error', 'The TV could not start the video')
          }
        }
        if (source.startMs > 0) {
          this.positionMs = source.startMs
          av.seekTo(source.startMs, begin, begin)
        } else {
          begin()
        }
      }, (e: any) => {
        rlog('avplay', 'prepareAsync failed ' + (e && e.name ? e.name : String(e)), 'error')
        if (!this.dead) this.events.onState('error', 'The TV could not open the video' + (e && e.name ? ' (' + e.name + ')' : ''))
      })
    } catch (e) {
      rlog('avplay', 'open failed ' + String(e), 'error')
      this.events.onState('error', 'The TV could not open the video')
    }
  }

  private isPaused(): boolean {
    try { return avplay().getState() === 'PAUSED' } catch (e) { return false }
  }

  play(): void {
    try {
      avplay().play()
      this.events.onState('playing')
    } catch (e) { /* not ready yet */ }
  }

  pause(): void {
    try {
      avplay().pause()
      this.events.onState('paused')
    } catch (e) { /* not ready yet */ }
  }

  seek(positionMs: number): void {
    const target = Math.max(0, Math.round(positionMs))
    if (this.dead) return
    window.clearTimeout(this.retryTimer) // a newer target replaces a pending retry
    this.positionMs = target
    if (!this.ready) {
      rlog('seek', 'avplay not playing yet, holding ' + target + ' ms')
      this.earlySeek = target
      return
    }
    // Always an absolute seekTo (never jumpForward/jumpBackward, which are relative to a
    // position AVPlay may not have reached yet and get dropped while a seek runs).
    if (this.seeks.request(target) === 'queued') rlog('seek', 'avplay busy, queued ' + target + ' ms')
  }

  private sendSeek(target: number): void {
    const av = avplay()
    const began = Date.now()
    let answered = false
    const finish = (ok: boolean, why: string) => {
      if (answered) return
      answered = true
      window.clearTimeout(watchdog)
      let now = -1
      try { now = av.getCurrentTime() } catch (e) { /* unknown */ }
      rlog('seek', 'avplay seekTo ' + target + ' ' + (ok ? 'ok' : 'failed' + (why ? ' (' + why + ')' : '')) + ' after '
        + (Date.now() - began) + ' ms, state ' + this.stateName() + ', now at ' + now + ' ms', ok ? 'info' : 'warn')
      if (this.dead) return
      // One retry for a failed seek nothing newer has replaced (e.g. sent while buffering).
      if (!ok && !this.seekRetried && this.seeks.queued === null) {
        this.seekRetried = true
        this.seeks.inFlight = null
        this.retryTimer = window.setTimeout(() => { if (!this.dead && this.seeks.inFlight === null) this.seeks.request(target) }, 300)
        return
      }
      this.seekRetried = false
      if (ok && this.seeks.queued === null) this.positionMs = target
      this.seeks.done()
    }
    // Some firmware may never answer; do not let one lost callback block every later seek.
    const watchdog = window.setTimeout(() => finish(false, 'no answer in ' + SEEK_ANSWER_MS + ' ms'), SEEK_ANSWER_MS)
    try {
      rlog('seek', 'avplay seekTo ' + target + ' ms (state ' + this.stateName() + ')')
      av.seekTo(target, () => finish(true, ''), (e: any) => finish(false, e && e.name ? e.name : String(e)))
    } catch (e) {
      finish(false, 'threw ' + String(e))
    }
  }

  private stateName(): string {
    try { return String(avplay().getState()) } catch (e) { return '?' }
  }

  position(): number {
    return this.positionMs
  }

  duration(): number {
    try { return avplay().getDuration() || 0 } catch (e) { return 0 }
  }

  selectAudio(ordinal: number): boolean {
    try {
      const tracks: any[] = avplay().getTotalTrackInfo().filter((t: any) => t.type === 'AUDIO')
      if (!tracks[ordinal]) return false
      avplay().setSelectTrack('AUDIO', tracks[ordinal].index)
      return true
    } catch (e) {
      return false
    }
  }

  destroy(): void {
    this.dead = true
    window.clearTimeout(this.retryTimer)
    try { avplay().stop() } catch (e) { /* was not playing */ }
    try { avplay().close() } catch (e) { /* was not open */ }
    if (this.surface.parentNode) this.surface.parentNode.removeChild(this.surface)
  }
}
