import { describe, expect, it } from 'vitest'
import { barSegments, chapterAt, chapterName, nextChapterStart, prevChapterStart, usableChapters } from './chapters'

const DUR = 1_440_000 // 24 min
// Heavenly Delusion S01E01 as Jellyfin reports it (the first chapter starts at 33 ms).
const raw = [
  { startMs: 33, name: 'Intro' },
  { startMs: 120_060, name: 'Part A' },
  { startMs: 573_970, name: 'Part B' },
  { startMs: 1_340_990, name: 'ED' },
]

describe('usableChapters', () => {
  it('sorts, drops chapters outside the file and starts the first at 0', () => {
    const list = usableChapters([raw[2], raw[0], { startMs: DUR + 5, name: 'x' }, raw[1], raw[3]], DUR)
    expect(list.map((c) => c.name)).toEqual(['Intro', 'Part A', 'Part B', 'ED'])
    expect(list[0].startMs).toBe(0)
  })

  it('needs at least two chapters', () => {
    expect(usableChapters([raw[0]], DUR)).toEqual([])
    expect(usableChapters(undefined, DUR)).toEqual([])
  })

  it('merges chapters less than a second apart', () => {
    expect(usableChapters([{ startMs: 0, name: 'a' }, { startMs: 400, name: 'b' }, { startMs: 60000, name: 'c' }], DUR)
      .map((c) => c.name)).toEqual(['a', 'c'])
  })
})

describe('chapterAt / chapterName', () => {
  const list = usableChapters(raw, DUR)
  it('finds the chapter playing', () => {
    expect(chapterAt(list, 0)).toBe(0)
    expect(chapterAt(list, 120_059)).toBe(0)
    expect(chapterAt(list, 120_060)).toBe(1)
    expect(chapterAt(list, DUR)).toBe(3)
    expect(chapterAt([], 5)).toBe(-1)
  })

  it('names unnamed chapters by number', () => {
    expect(chapterName([{ startMs: 0, name: ' ' }, { startMs: 1, name: 'B' }], 0)).toBe('Chapter 1')
    expect(chapterName(list, 1)).toBe('Part A')
    expect(chapterName(list, 9)).toBe('')
  })
})

describe('barSegments', () => {
  it('one segment per chapter, covering the bar', () => {
    const segs = barSegments(usableChapters(raw, DUR), DUR)
    expect(segs.length).toBe(4)
    expect(segs[0].left).toBe(0)
    const last = segs[3]
    expect(last.left + last.width).toBeCloseTo(100, 6)
    expect(segs[1].left).toBeCloseTo((120_060 / DUR) * 100, 6)
  })

  it('the whole bar without chapters', () => {
    expect(barSegments([], DUR)).toEqual([{ left: 0, width: 100 }])
  })
})

describe('next / previous chapter', () => {
  const list = usableChapters(raw, DUR)
  it('next goes to the following start, none in the last', () => {
    expect(nextChapterStart(list, 50_000)).toBe(120_060)
    expect(nextChapterStart(list, 1_400_000)).toBe(null)
  })

  it('previous restarts the chapter when well into it, else goes one back', () => {
    expect(prevChapterStart(list, 300_000)).toBe(120_060)
    expect(prevChapterStart(list, 121_000)).toBe(0)
    expect(prevChapterStart(list, 1000)).toBe(null)
  })
})
