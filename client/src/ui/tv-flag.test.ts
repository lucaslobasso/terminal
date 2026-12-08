import { describe, expect, it } from 'vitest'
import { tvSummary } from './tv-flag'

describe('tvSummary', () => {
  it('is empty when every episode plays on the TVs', () => {
    expect(tvSummary([])).toBe('')
  })

  it('counts the episodes and lists each reason once', () => {
    const dv = { ok: false, issue: 'range' as const, reason: 'Dolby Vision only' }
    expect(tvSummary([dv])).toBe('Encode unsupported: 1 episode (Dolby Vision only)')
    expect(tvSummary([dv, dv, { ok: false, issue: 'codec' as const, reason: 'AV1' }]))
      .toBe('Encode unsupported: 3 episodes (Dolby Vision only, AV1)')
  })
})
