import { describe, expect, it } from 'vitest'
import { filterHidden } from './hidden'
import type { MediaItem } from './types'

function mi(id: string, extra: Partial<MediaItem> = {}): MediaItem {
  return Object.assign({ id, kind: 'movie' as const, title: id }, extra)
}

describe('filterHidden', () => {
  it('returns everything when nothing is hidden', () => {
    const list = [mi('a'), mi('b')]
    expect(filterHidden(list, [])).toBe(list)
  })

  it('hides by item id', () => {
    const out = filterHidden([mi('a'), mi('b')], [{ itemId: 'a', hiddenAt: '2026-01-02T00:00:00Z' }])
    expect(out.map((i) => i.id)).toEqual(['b'])
  })

  it('hides an episode when its series is hidden', () => {
    const ep = mi('e1', { kind: 'episode', seriesId: 's1', lastPlayedAt: '2026-01-01T00:00:00Z' })
    expect(filterHidden([ep], [{ itemId: 's1', hiddenAt: '2026-01-02T00:00:00Z' }])).toEqual([])
  })

  it('shows the entry again when played after it was hidden', () => {
    const ep = mi('e1', { kind: 'episode', seriesId: 's1', lastPlayedAt: '2026-01-03T00:00:00Z' })
    expect(filterHidden([ep], [{ itemId: 's1', hiddenAt: '2026-01-02T00:00:00Z' }])).toEqual([ep])
    const m = mi('m', { lastPlayedAt: '2026-01-03T00:00:00Z' })
    expect(filterHidden([m], [{ itemId: 'm', hiddenAt: '2026-01-02T00:00:00Z' }])).toHaveLength(1)
  })

  it('keeps hiding when played exactly at, or never played since', () => {
    const at = '2026-01-02T00:00:00Z'
    expect(filterHidden([mi('m', { lastPlayedAt: at })], [{ itemId: 'm', hiddenAt: at }])).toEqual([])
    expect(filterHidden([mi('m')], [{ itemId: 'm', hiddenAt: at }])).toEqual([])
  })

  it('needs a later play for every matching mark', () => {
    const ep = mi('e1', { kind: 'episode', seriesId: 's1', lastPlayedAt: '2026-01-03T00:00:00Z' })
    const out = filterHidden([ep], [
      { itemId: 'e1', hiddenAt: '2026-01-02T00:00:00Z' },
      { itemId: 's1', hiddenAt: '2026-01-04T00:00:00Z' },
    ])
    expect(out).toEqual([])
  })
})
