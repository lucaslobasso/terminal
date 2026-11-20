// Tells a short press of Enter from a long one. A short press acts on key release; holding
// the key for LONG_PRESS_MS acts once as a long press, and the release that follows does
// nothing. Key repeats while held are ignored. Timers are injected so tests can drive them.

export const LONG_PRESS_MS = 600

export interface Timers {
  set(fn: () => void, ms: number): number
  clear(id: number): void
}

const windowTimers: Timers = {
  set: (fn, ms) => window.setTimeout(fn, ms),
  clear: (id) => window.clearTimeout(id),
}

export class LongPress {
  private timer = 0
  private down = false
  private fired = false
  private onShort: () => void
  private onLong: () => void
  private ms: number
  private timers: Timers

  constructor(onShort: () => void, onLong: () => void, ms: number = LONG_PRESS_MS, timers: Timers = windowTimers) {
    this.onShort = onShort
    this.onLong = onLong
    this.ms = ms
    this.timers = timers
  }

  /** True while a press is being timed. */
  get pending(): boolean {
    return this.down
  }

  keyDown(repeat: boolean): void {
    if (this.down || repeat) return
    this.down = true
    this.fired = false
    this.timer = this.timers.set(() => {
      this.timer = 0
      if (!this.down) return
      this.fired = true
      this.onLong()
    }, this.ms)
  }

  keyUp(): void {
    if (!this.down) return
    this.down = false
    if (this.timer) this.timers.clear(this.timer)
    this.timer = 0
    if (!this.fired) this.onShort()
  }

  /** Forgets the press without acting (focus moved, screen changed). */
  cancel(): void {
    this.down = false
    if (this.timer) this.timers.clear(this.timer)
    this.timer = 0
  }
}
