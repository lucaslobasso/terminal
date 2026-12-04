import { describe, expect, it } from 'vitest'
import { EnterGate, LongPress } from './longpress'
import type { Timers } from './longpress'

/** Manual clock: advance() runs the timers that are due. */
function fakeTimers() {
  let now = 0
  let next = 1
  const pending: { id: number; at: number; fn: () => void }[] = []
  const timers: Timers = {
    set: (fn, ms) => { pending.push({ id: next, at: now + ms, fn }); return next++ },
    clear: (id) => { const i = pending.findIndex((p) => p.id === id); if (i >= 0) pending.splice(i, 1) },
  }
  const advance = (ms: number) => {
    now += ms
    for (const p of pending.slice()) {
      if (p.at <= now) {
        pending.splice(pending.indexOf(p), 1)
        p.fn()
      }
    }
  }
  return { timers, advance }
}

function setup() {
  const t = fakeTimers()
  const log: string[] = []
  const lp = new LongPress(() => log.push('short'), () => log.push('long'), 600, t.timers)
  return { lp, log, advance: t.advance }
}

describe('LongPress', () => {
  it('acts as a short press on a quick release', () => {
    const { lp, log, advance } = setup()
    lp.keyDown(false)
    advance(200)
    lp.keyUp()
    advance(1000)
    expect(log).toEqual(['short'])
  })
  it('fires once as a long press and swallows the release', () => {
    const { lp, log, advance } = setup()
    lp.keyDown(false)
    advance(300)
    lp.keyDown(true) // auto-repeat while held
    advance(400)
    lp.keyDown(true)
    lp.keyUp()
    expect(log).toEqual(['long'])
  })
  it('ignores a release without a press and a cancelled press', () => {
    const { lp, log, advance } = setup()
    lp.keyUp()
    lp.keyDown(false)
    lp.cancel()
    advance(1000)
    lp.keyUp()
    expect(log).toEqual([])
  })
  it('starts fresh for the next press', () => {
    const { lp, log, advance } = setup()
    lp.keyDown(false)
    advance(700)
    lp.keyUp()
    lp.keyDown(false)
    lp.keyUp()
    expect(log).toEqual(['long', 'short'])
  })
})

describe('EnterGate', () => {
  it('lets one press act once, however long it is held', () => {
    const g = new EnterGate()
    g.up() // a release was seen before
    expect(g.down(false)).toBe(true)
    // Repeats while held, with or without the repeat flag (Tizen often leaves it false).
    expect(g.down(false)).toBe(false)
    expect(g.down(true)).toBe(false)
    g.up()
    expect(g.down(false)).toBe(true)
  })

  it('never blocks a remote that sends no key release', () => {
    const g = new EnterGate()
    expect(g.down(false)).toBe(true)
    expect(g.down(false)).toBe(true)
    expect(g.down(true)).toBe(false)
  })

  it('reset forgets a press whose release was lost', () => {
    const g = new EnterGate()
    g.up()
    expect(g.down(false)).toBe(true)
    g.reset()
    expect(g.down(false)).toBe(true)
  })
})
