// Player on a plain <video> element. HLS goes through hls.js in browsers that cannot play
// it themselves; Safari and Tizen play HLS natively.

import { CODEC_ERROR, isCodecErrorDetails } from './types'
import type { Player, PlayerEvents, PlayerSource } from './types'

declare const __TIZEN__: boolean

/* eslint-disable @typescript-eslint/no-explicit-any */

export class Html5Player implements Player {
  readonly video: HTMLVideoElement
  private events: PlayerEvents
  private hls: any = null
  private dead = false
  private recovered = false

  constructor(container: HTMLElement, events: PlayerEvents) {
    this.events = events
    const v = document.createElement('video')
    v.className = 'video-surface'
    v.setAttribute('playsinline', '')
    v.preload = 'auto'
    container.appendChild(v)
    this.video = v

    v.addEventListener('playing', () => { if (!this.dead) events.onState('playing') })
    v.addEventListener('pause', () => { if (!this.dead && !v.ended) events.onState('paused') })
    v.addEventListener('waiting', () => events.onState('buffering'))
    v.addEventListener('seeking', () => events.onState('buffering'))
    v.addEventListener('seeked', () => { if (!this.dead) events.onState(v.paused ? 'paused' : 'playing') })
    v.addEventListener('ended', () => { if (!this.dead) events.onState('ended') })
    v.addEventListener('timeupdate', () => events.onTime(this.position()))
    v.addEventListener('error', () => {
      if (this.dead || this.hls) return
      events.onState('error', 'This device could not play the video')
    })
  }

  load(source: PlayerSource): void {
    const v = this.video
    const startSec = source.startMs / 1000
    const nativeHls = v.canPlayType('application/vnd.apple.mpegurl') !== ''
    this.events.onState('loading')
    if (this.hls) {
      this.hls.destroy()
      this.hls = null
    }

    if (source.hls && !nativeHls && !__TIZEN__) {
      import('hls.js').then((mod) => {
        if (this.dead) return
        const Hls: any = mod.default
        if (!Hls.isSupported()) {
          this.events.onState('error', 'This browser cannot play streamed video')
          return
        }
        const hls = new Hls({ startPosition: startSec > 0 ? startSec : -1, maxBufferLength: 30 })
        this.hls = hls
        hls.on(Hls.Events.ERROR, (_e: unknown, data: any) => {
          if (!data.fatal || this.dead) return
          // A codec the browser cannot decode: recovering would only go silent (endless spinner).
          if (isCodecErrorDetails(String(data.details))) {
            this.events.onState('error', CODEC_ERROR)
            return
          }
          if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !this.recovered) {
            this.recovered = true
            hls.recoverMediaError()
            return
          }
          this.events.onState('error', 'The stream stopped: ' + data.details)
        })
        hls.loadSource(source.url)
        hls.attachMedia(v)
        this.start()
      }, () => this.events.onState('error', 'Could not load the stream player'))
      return
    }

    if (startSec > 0) {
      const onMeta = () => {
        v.removeEventListener('loadedmetadata', onMeta)
        try { v.currentTime = startSec } catch (e) { /* starts from the beginning */ }
      }
      v.addEventListener('loadedmetadata', onMeta)
    }
    v.src = source.url
    this.start()
  }

  private start(): void {
    const p = this.video.play()
    // Browsers may refuse to start playback without a click; the viewer then presses play.
    if (p && p.catch) p.catch(() => { if (!this.dead) this.events.onState('paused') })
  }

  play(): void {
    this.start()
  }

  pause(): void {
    this.video.pause()
  }

  seek(positionMs: number): void {
    try { this.video.currentTime = Math.max(0, positionMs / 1000) } catch (e) { /* not seekable yet */ }
  }

  position(): number {
    return Math.round((this.video.currentTime || 0) * 1000)
  }

  duration(): number {
    const d = this.video.duration
    return d && isFinite(d) ? Math.round(d * 1000) : 0
  }

  selectAudio(): boolean {
    return false
  }

  destroy(): void {
    this.dead = true
    if (this.hls) {
      this.hls.destroy()
      this.hls = null
    }
    const v = this.video
    try {
      v.pause()
      v.removeAttribute('src')
      v.load()
    } catch (e) {
      // already gone
    }
    if (v.parentNode) v.parentNode.removeChild(v)
  }
}
