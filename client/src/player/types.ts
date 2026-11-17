export type PlayerState = 'loading' | 'playing' | 'paused' | 'buffering' | 'ended' | 'error'

export interface PlayerEvents {
  onState(state: PlayerState, message?: string): void
  onTime(positionMs: number): void
}

export interface PlayerSource {
  url: string
  hls: boolean
  startMs: number
}

/** One video surface. Html5Player runs everywhere, AvPlayPlayer only on Samsung TVs. */
export interface Player {
  /** The <video> element, when there is one (styled subtitles are drawn over it). */
  readonly video: HTMLVideoElement | null
  load(source: PlayerSource): void
  play(): void
  pause(): void
  seek(positionMs: number): void
  position(): number
  /** 0 while unknown. */
  duration(): number
  /**
   * Switches to the n-th audio track of the file without reloading. Returns false when
   * the player cannot do that, in which case the stream has to be requested again.
   */
  selectAudio(ordinal: number): boolean
  destroy(): void
}
