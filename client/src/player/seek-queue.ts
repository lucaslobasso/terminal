// Pure seek logic shared by both players: how ±10 s presses add up to one target, how seeks
// are sent one at a time, and how the shown time is held at the target until the player
// reports a position near it. No timers and no DOM here, so all of it is unit-tested.

/** One press of left/right or the ±10 s buttons. */
export const SEEK_STEP_MS = 10000
/** A seek never goes closer to the end than this (seeking to the very end can stall players). */
export const END_MARGIN_MS = 1000
/** A reported time this close to the target means the seek has landed. */
export const SETTLE_NEAR_MS = 2000
/** After this long the player's time is believed whatever it says (keyframe snapping). */
export const SETTLE_MAX_MS = 4000

/** Keeps a target inside [0, duration - 1 s]. An unknown duration (0) only clamps at 0. */
export function clampTarget(ms: number, durationMs: number): number {
  const max = durationMs > 0 ? Math.max(0, durationMs - END_MARGIN_MS) : Infinity
  return Math.round(Math.max(0, Math.min(max, ms)))
}

/**
 * The target after one press: `delta` added to the pending target when there is one (presses
 * made before the last seek was sent all count), else to the position the viewer sees.
 */
export function stepTarget(pending: number | null, shown: number, delta: number, durationMs: number): number {
  const from = pending !== null ? pending : shown
  return clampTarget(from + delta, durationMs)
}

/**
 * Sends one seek at a time. A target asked for while one is in flight waits, and a newer one
 * replaces it, so only the latest is sent once the player answers.
 */
export class SeekSender {
  inFlight: number | null = null
  queued: number | null = null
  private send: (target: number) => void

  constructor(send: (target: number) => void) {
    this.send = send
  }

  /** 'sent' when the seek went out now, 'queued' when it waits for the one in flight. */
  request(target: number): 'sent' | 'queued' {
    if (this.inFlight !== null) {
      this.queued = target
      return 'queued'
    }
    this.inFlight = target
    this.send(target)
    return 'sent'
  }

  /** The player answered the seek in flight. Returns the queued target it sent next, if any. */
  done(): number | null {
    this.inFlight = null
    if (this.queued === null) return null
    const next = this.queued
    this.queued = null
    this.request(next)
    return next
  }

  /** The newest target asked for and not yet answered, or null when idle. */
  latest(): number | null {
    return this.queued !== null ? this.queued : this.inFlight
  }

  reset(): void {
    this.inFlight = null
    this.queued = null
  }
}

/**
 * After a seek, players can report the old position for a moment (a time update that was
 * already on its way) or land on a keyframe a little before the target. The shown time stays
 * at the target until a report comes within SETTLE_NEAR_MS of it, or SETTLE_MAX_MS pass.
 */
export class SettleGate {
  target: number | null = null
  since = 0

  start(target: number, now: number): void {
    this.target = target
    this.since = now
  }

  /** True when `reported` should be shown. Ends the hold once a report is believed. */
  accept(reported: number, now: number): boolean {
    if (this.target === null) return true
    if (Math.abs(reported - this.target) <= SETTLE_NEAR_MS || now - this.since >= SETTLE_MAX_MS) {
      this.target = null
      return true
    }
    return false
  }

  holding(): boolean {
    return this.target !== null
  }

  clear(): void {
    this.target = null
  }
}
