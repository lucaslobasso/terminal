import { describe, expect, it } from 'vitest'
import {
  activeSkip, chapterKind, creditsTemplate, fitToChapters, isUsableMark, resolveSkip,
} from './skip'
import type { SkipData, SkipInput } from './skip'

const MIN = 60000
const DURATION = 24 * MIN

const NO_DATA: SkipData = { season: {}, item: {} }

function input(over: Partial<SkipInput>): SkipInput {
  return { durationMs: DURATION, chapters: [], segments: [], data: NO_DATA, ...over }
}

describe('chapterKind', () => {
  it('recognises intro names', () => {
    for (const name of ['OP', 'op', 'OP1', 'OP 2', 'NCOP', 'Opening', 'Opening Credits', 'Intro', 'Introduction', ' Intro ', 'オープニング']) {
      expect(chapterKind(name), name).toBe('intro')
    }
  })

  it('recognises credits names', () => {
    for (const name of ['ED', 'ED2', 'NCED', 'Ending', 'Credits', 'End Credits', 'Closing Credits', 'Outro', 'エンディング', 'クレジット']) {
      expect(chapterKind(name), name).toBe('credits')
    }
  })

  it('rejects names that merely contain the letters', () => {
    for (const name of ['Episode', 'Part A', 'Part B', 'Edward', 'Preview', 'Opera', 'Next Episode Preview', '']) {
      expect(chapterKind(name), name).toBeNull()
    }
  })
})

describe('resolveSkip priority', () => {
  const chapters = [
    { startMs: 0, name: 'Prologue' },
    { startMs: 60000, name: 'Opening' },
    { startMs: 150000, name: 'Part A' },
  ]
  const segments = [{ kind: 'intro' as const, startMs: 50000, endMs: 140000 }]
  const data: SkipData = { season: { intro: { startMs: 70000, endMs: 160000 } }, item: {} }

  it('prefers the mark made for this item', () => {
    const r = resolveSkip(input({
      chapters, segments,
      data: { season: data.season, item: { intro: { startMs: 10000, endMs: 40000 } } },
    }))
    expect(r.intro).toEqual({ startMs: 10000, endMs: 40000, source: 'item' })
  })

  it('then server segments', () => {
    const r = resolveSkip(input({ chapters, segments, data }))
    expect(r.intro).toEqual({ startMs: 50000, endMs: 140000, source: 'server' })
  })

  it('then named chapters', () => {
    const r = resolveSkip(input({ chapters, data }))
    expect(r.intro).toEqual({ startMs: 60000, endMs: 150000, source: 'chapters' })
  })

  it('then the season template', () => {
    const r = resolveSkip(input({ data }))
    expect(r.intro).toEqual({ startMs: 70000, endMs: 160000, source: 'season' })
  })

  it('returns nothing when no source knows', () => {
    expect(resolveSkip(input({}))).toEqual({})
  })

  it('a named credits chapter at the end runs to the end of the episode', () => {
    const r = resolveSkip(input({ chapters: [{ startMs: 0, name: 'Episode' }, { startMs: 22 * MIN, name: 'Credits' }] }))
    expect(r.credits).toEqual({ startMs: 22 * MIN, endMs: DURATION, source: 'chapters' })
  })

  it('skips an invalid (too short) higher source and uses the next one', () => {
    const r = resolveSkip(input({
      segments,
      data: { season: {}, item: { intro: { startMs: 10000, endMs: 12000 } } },
    }))
    expect(r.intro?.source).toBe('server')
  })
})

describe('credits template', () => {
  const data: SkipData = { season: { credits: { startFromEndMs: 2 * MIN, endFromEndMs: 0 } }, item: {} }

  it('is measured from the end of each episode', () => {
    const short = resolveSkip(input({ durationMs: 22 * MIN, data }))
    const long = resolveSkip(input({ durationMs: 25 * MIN, data }))
    expect(short.credits).toEqual({ startMs: 20 * MIN, endMs: 22 * MIN, source: 'season' })
    expect(long.credits).toEqual({ startMs: 23 * MIN, endMs: 25 * MIN, source: 'season' })
  })

  it('is not applied when the duration is unknown', () => {
    expect(resolveSkip(input({ durationMs: 0, data })).credits).toBeUndefined()
  })

  it('creditsTemplate converts a mark into offsets from the end', () => {
    expect(creditsTemplate({ startMs: 22 * MIN, endMs: 23 * MIN }, DURATION)).toEqual({
      startFromEndMs: 2 * MIN,
      endFromEndMs: 1 * MIN,
    })
    expect(creditsTemplate({ startMs: 25 * MIN, endMs: 26 * MIN }, DURATION)).toEqual({
      startFromEndMs: 0,
      endFromEndMs: 0,
    })
  })
})

describe('validity and clamping', () => {
  it('rejects ranges shorter than 3 seconds', () => {
    const r = resolveSkip(input({ data: { season: {}, item: { intro: { startMs: 1000, endMs: 3999 } } } }))
    expect(r.intro).toBeUndefined()
    const ok = resolveSkip(input({ data: { season: {}, item: { intro: { startMs: 1000, endMs: 4000 } } } }))
    expect(ok.intro).toBeDefined()
  })

  it('clamps to the episode duration and to zero', () => {
    const r = resolveSkip(input({
      data: { season: {}, item: { credits: { startMs: 23 * MIN, endMs: 30 * MIN }, intro: { startMs: -5000, endMs: 60000 } } },
    }))
    expect(r.credits).toEqual({ startMs: 23 * MIN, endMs: DURATION, source: 'item' })
    expect(r.intro).toEqual({ startMs: 0, endMs: 60000, source: 'item' })
  })

  it('rejects a range that is too short only after clamping', () => {
    const r = resolveSkip(input({ data: { season: {}, item: { credits: { startMs: DURATION - 1000, endMs: DURATION + 60000 } } } }))
    expect(r.credits).toBeUndefined()
  })

  it('isUsableMark', () => {
    expect(isUsableMark({ startMs: 0, endMs: 2999 })).toBe(false)
    expect(isUsableMark({ startMs: 0, endMs: 3000 })).toBe(true)
  })
})

describe('fitToChapters', () => {
  const want = { startMs: 90000, endMs: 180000 } // 90 s intro

  it('finds an intro that moved, through a chapter pair of matching length', () => {
    // Longer cold open: the intro now starts at 2:30.
    const chapters = [
      { startMs: 0, name: 'a' },
      { startMs: 150000, name: 'b' },
      { startMs: 240000, name: 'c' },
      { startMs: 1300000, name: 'd' },
    ]
    expect(fitToChapters(want, chapters, DURATION, true)).toEqual({ startMs: 150000, endMs: 240000 })
  })

  it('tolerates a length difference of up to 3 seconds', () => {
    const chapters = [{ startMs: 0, name: 'a' }, { startMs: 150000, name: 'b' }, { startMs: 242500, name: 'c' }]
    expect(fitToChapters(want, chapters, DURATION, true)).toEqual({ startMs: 150000, endMs: 242500 })
  })

  it('picks the candidate nearest to the template start', () => {
    const chapters = [
      { startMs: 0, name: 'a' },
      { startMs: 100000, name: 'b' },
      { startMs: 190000, name: 'c' },
      { startMs: 400000, name: 'd' },
      { startMs: 490000, name: 'e' },
    ]
    expect(fitToChapters(want, chapters, DURATION, true)).toEqual({ startMs: 100000, endMs: 190000 })
  })

  it('looks in the first half for an intro and the second half for credits', () => {
    const lateChapters = [
      { startMs: 0, name: 'a' },
      { startMs: 800000, name: 'b' },
      { startMs: 890000, name: 'c' },
    ]
    // The only matching pair is in the second half: ignored for an intro, raw template returned.
    expect(fitToChapters(want, lateChapters, DURATION, true)).toEqual(want)
    // ...but taken for credits.
    expect(fitToChapters(want, lateChapters, DURATION, false)).toEqual({ startMs: 800000, endMs: 890000 })
  })

  it('prefers the pair nearest the template among second-half candidates', () => {
    const credits = { startMs: 1350000, endMs: 1440000 }
    const chapters = [
      { startMs: 0, name: 'a' },
      { startMs: 700000, name: 'b' },
      { startMs: 1260000, name: 'c' },
      { startMs: 1350000, name: 'd' },
    ]
    expect(fitToChapters(credits, chapters, DURATION, false)).toEqual({ startMs: 1350000, endMs: 1440000 })
  })

  it('falls back to snapping each edge to a chapter within 5 seconds', () => {
    const chapters = [
      { startMs: 0, name: 'a' },
      { startMs: 86000, name: 'b' },
      { startMs: 184000, name: 'c' },
    ]
    expect(fitToChapters(want, chapters, DURATION, true)).toEqual({ startMs: 86000, endMs: 184000 })
  })

  it('does not snap to edges farther than 5 seconds', () => {
    const chapters = [{ startMs: 0, name: 'a' }, { startMs: 84000, name: 'b' }, { startMs: 400000, name: 'c' }]
    expect(fitToChapters(want, chapters, DURATION, true)).toEqual(want)
  })

  it('returns the raw template when there are no chapters', () => {
    expect(fitToChapters(want, [], DURATION, true)).toEqual(want)
    expect(fitToChapters(want, [], 0, true)).toEqual(want)
  })

  it('is used by resolveSkip for the season template', () => {
    const chapters = [{ startMs: 0, name: 'a' }, { startMs: 150000, name: 'b' }, { startMs: 240000, name: 'c' }]
    const r = resolveSkip(input({ chapters, data: { season: { intro: want }, item: {} } }))
    expect(r.intro).toEqual({ startMs: 150000, endMs: 240000, source: 'season' })
  })
})

describe('activeSkip', () => {
  const skip = {
    intro: { startMs: 10000, endMs: 90000, source: 'item' as const },
    credits: { startMs: 22 * MIN, endMs: DURATION, source: 'item' as const },
  }

  it('is offered inside the range', () => {
    expect(activeSkip(skip, 10000)?.kind).toBe('intro')
    expect(activeSkip(skip, 50000)?.range).toBe(skip.intro)
    expect(activeSkip(skip, 22 * MIN + 1)?.kind).toBe('credits')
  })

  it('is not offered before the range or at its end', () => {
    expect(activeSkip(skip, 9999)).toBeNull()
    expect(activeSkip(skip, 95000)).toBeNull()
  })

  it('is not offered in the last second of the range', () => {
    expect(activeSkip(skip, 88999)?.kind).toBe('intro')
    expect(activeSkip(skip, 89000)).toBeNull()
    expect(activeSkip(skip, DURATION - 1000)).toBeNull()
  })

  it('returns null when there is nothing resolved', () => {
    expect(activeSkip({}, 5000)).toBeNull()
  })
})
