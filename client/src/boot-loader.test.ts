// The TV boot loader (shells/tizen/boot.js) is plain ES5 for Chromium 63. This loads it the way
// a CommonJS module would and tests its pure boot decision.
import text from '../shells/tizen/boot.js?raw'
import { describe, expect, it } from 'vitest'

interface Rec { version: string; built: number; shellMin?: number }
interface Choice {
  source: 'cached' | 'bundled'
  slot: string | null
  record: Rec | null
  state: { trial: string | null; bad: string[] }
  rolledBack: string | null
}
interface Core {
  SHELL_VERSION: number
  chooseBoot(input: { shell: number; bundled: Rec; current?: Rec | null; previous?: Rec | null; state?: unknown }): Choice
}

const mod: { exports: Core | null } = { exports: null }
new Function('module', text)(mod)
const core = mod.exports as Core

const bundled = { version: 'bun', built: 100 }
const cur = { version: 'v2', built: 300, shellMin: 1 }
const prev = { version: 'v1', built: 200, shellMin: 1 }
const base = { shell: 1, bundled, current: cur, previous: prev, state: null }

describe('boot.js chooseBoot', () => {
  it('exposes a shell version', () => {
    expect(core.SHELL_VERSION).toBeGreaterThanOrEqual(1)
  })
  it('starts the bundled UI with an empty cache', () => {
    const c = core.chooseBoot({ shell: 1, bundled, current: null, previous: null, state: null })
    expect(c.source).toBe('bundled')
    expect(c.state).toEqual({ trial: null, bad: [] })
  })
  it('starts the current cached UI and puts it on trial', () => {
    const c = core.chooseBoot(base)
    expect(c.source).toBe('cached')
    expect(c.slot).toBe('current')
    expect(c.state.trial).toBe('v2')
  })
  it('rolls back to previous when the last start of current never got ready', () => {
    const c = core.chooseBoot({ ...base, state: { trial: 'v2', bad: [] } })
    expect(c.rolledBack).toBe('v2')
    expect(c.slot).toBe('previous')
    expect(c.state.bad).toEqual(['v2'])
    expect(c.state.trial).toBe('v1')
  })
  it('falls back to bundled when both cached UIs failed', () => {
    const c = core.chooseBoot({ ...base, state: { trial: 'v1', bad: ['v2'] } })
    expect(c.source).toBe('bundled')
    expect(c.state.bad).toEqual(['v2', 'v1'])
    expect(c.state.trial).toBeNull()
  })
  it('never starts a cached UI older than or equal to the bundled one', () => {
    expect(core.chooseBoot({ ...base, bundled: { version: 'new', built: 400 } }).source).toBe('bundled')
    expect(core.chooseBoot({ ...base, bundled: { version: 'v2', built: 300 } }).source).toBe('bundled')
  })
  it('skips a cached UI that needs a newer shell', () => {
    expect(core.chooseBoot({ ...base, current: { ...cur, shellMin: 99 } }).slot).toBe('previous')
  })
  it('tolerates junk state', () => {
    expect(core.chooseBoot({ ...base, state: 'x' }).slot).toBe('current')
    expect(core.chooseBoot({ ...base, state: { bad: 5 } }).slot).toBe('current')
  })
  it('caps the bad list', () => {
    const bad = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']
    const c = core.chooseBoot({ ...base, state: { trial: 'v2', bad } })
    expect(c.state.bad.length).toBe(8)
    expect(c.state.bad[7]).toBe('v2')
  })
})
