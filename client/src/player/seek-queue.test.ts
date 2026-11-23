import { describe, expect, it } from 'vitest'
import { clampTarget, SeekSender, SETTLE_MAX_MS, SettleGate, stepTarget } from './seek-queue'

const MIN = 60000

describe('stepTarget', () => {
  it('adds exactly ±10 s to the shown position when nothing is pending', () => {
    expect(stepTarget(null, 125_400, 10000, 40 * MIN)).toBe(135_400)
    expect(stepTarget(null, 125_400, -10000, 40 * MIN)).toBe(115_400)
  })

  it('every press counts: presses add up on the pending target', () => {
    let pending: number | null = null
    const shown = 60_000 // the player still reports the old position while presses come in
    for (let i = 0; i < 5; i++) pending = stepTarget(pending, shown, 10000, 40 * MIN)
    expect(pending).toBe(110_000)
    pending = stepTarget(pending, shown, -10000, 40 * MIN)
    expect(pending).toBe(100_000)
  })

  it('clamps to [0, duration - 1 s]', () => {
    expect(stepTarget(null, 4000, -10000, 40 * MIN)).toBe(0)
    expect(stepTarget(null, 40 * MIN - 5000, 10000, 40 * MIN)).toBe(40 * MIN - 1000)
    expect(stepTarget(40 * MIN - 1000, 0, 10000, 40 * MIN)).toBe(40 * MIN - 1000)
  })

  it('with an unknown duration only clamps at 0', () => {
    expect(stepTarget(null, 5000, 10000, 0)).toBe(15000)
    expect(clampTarget(-3, 0)).toBe(0)
  })

  it('rounds to whole milliseconds', () => {
    expect(stepTarget(null, 1000.6, 10000, 0)).toBe(11001)
  })
})

describe('SeekSender', () => {
  it('sends at once when idle', () => {
    const sent: number[] = []
    const q = new SeekSender((t) => sent.push(t))
    expect(q.request(5000)).toBe('sent')
    expect(sent).toEqual([5000])
    expect(q.inFlight).toBe(5000)
  })

  it('while a seek is in flight, keeps only the newest target and sends it after the answer', () => {
    const sent: number[] = []
    const q = new SeekSender((t) => sent.push(t))
    q.request(10000)
    expect(q.request(20000)).toBe('queued')
    expect(q.request(30000)).toBe('queued')
    expect(q.latest()).toBe(30000)
    expect(sent).toEqual([10000])
    expect(q.done()).toBe(30000)
    expect(sent).toEqual([10000, 30000])
    expect(q.done()).toBe(null)
    expect(q.inFlight).toBe(null)
    expect(q.latest()).toBe(null)
  })

  it('a send that answers synchronously does not wedge the queue', () => {
    const sent: number[] = []
    let q: SeekSender
    q = new SeekSender((t) => { sent.push(t); q.done() })
    q.request(1000)
    q.request(2000)
    expect(sent).toEqual([1000, 2000])
    expect(q.inFlight).toBe(null)
  })

  it('reset forgets everything', () => {
    const q = new SeekSender(() => undefined)
    q.request(1)
    q.request(2)
    q.reset()
    expect(q.latest()).toBe(null)
  })
})

describe('SettleGate', () => {
  it('accepts everything when not holding', () => {
    const g = new SettleGate()
    expect(g.accept(123, 0)).toBe(true)
  })

  it('holds back a stale report of the old position, then accepts one near the target', () => {
    const g = new SettleGate()
    g.start(70_000, 1000)
    expect(g.accept(60_200, 1100)).toBe(false) // the update that was already on its way
    expect(g.holding()).toBe(true)
    expect(g.accept(68_400, 1500)).toBe(true) // keyframe 1.6 s before the target: landed
    expect(g.holding()).toBe(false)
    expect(g.accept(60_000, 1600)).toBe(true)
  })

  it('gives up holding after SETTLE_MAX_MS (a far keyframe is the truth)', () => {
    const g = new SettleGate()
    g.start(70_000, 0)
    expect(g.accept(64_000, SETTLE_MAX_MS - 1)).toBe(false)
    expect(g.accept(64_000, SETTLE_MAX_MS)).toBe(true)
  })
})
