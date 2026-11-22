// Player on Samsung's AVPlay, the TV's native media pipeline. It plays MKV, HEVC and HDR
// directly, and draws the picture on a layer behind the web page, so the page has to be
// transparent wherever the video should show through.

import { rlog } from '../api/remote-log'
import type { Player, PlayerEvents, PlayerSource } from './types'

/* eslint-disable @typescript-eslint/no-explicit-any */

function avplay(): any {
  return (window as any).webapis.avplay
}

export class AvPlayPlayer implements Player {
  readonly video = null
  private events: PlayerEvents
  private surface: HTMLElement
  private positionMs = 0
  private dead = false
  private seeking = false
  private queuedSeek: number | null = null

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
          if (this.dead || this.seeking) return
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
            this.events.onState('playing')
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
    // AVPlay rejects a seek while another one is running, so keep only the latest target.
    if (this.seeking) {
      this.queuedSeek = target
      return
    }
    this.seeking = true
    this.positionMs = target
    const done = () => {
      this.seeking = false
      if (this.dead) return
      if (this.queuedSeek !== null) {
        const next = this.queuedSeek
        this.queuedSeek = null
        this.seek(next)
      }
    }
    try {
      avplay().seekTo(target, done, done)
    } catch (e) {
      done()
    }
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
    try { avplay().stop() } catch (e) { /* was not playing */ }
    try { avplay().close() } catch (e) { /* was not open */ }
    if (this.surface.parentNode) this.surface.parentNode.removeChild(this.surface)
  }
}
