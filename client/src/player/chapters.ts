// Chapters on the seek bar ("sections", as on YouTube): which one a position falls in, the
// bar's segments, and the next/previous chapter to jump to. Pure, unit-tested.

import type { Chapter } from '../api/types'

/** Pressing "previous" further than this into a chapter goes to its start, not the one before. */
export const PREV_RESTART_MS = 3000

/** Chapters sorted by start, inside the file, the first one starting at 0. */
export function usableChapters(chapters: Chapter[] | undefined, durationMs: number): Chapter[] {
  if (!chapters || chapters.length < 2) return []
  const list = chapters
    .filter((c) => c.startMs >= 0 && (durationMs <= 0 || c.startMs < durationMs))
    .slice()
    .sort((a, b) => a.startMs - b.startMs)
  // Two chapters at (almost) the same point make an empty segment; keep the first.
  const out: Chapter[] = []
  for (const c of list) if (!out.length || c.startMs - out[out.length - 1].startMs >= 1000) out.push(c)
  if (out.length < 2) return []
  // A first chapter a few frames in (seen: 33 ms) still starts the file.
  if (out[0].startMs > 0) out[0] = Object.assign({}, out[0], { startMs: 0 })
  return out
}

/** Index of the chapter playing at `pos`, or -1 when there are none. */
export function chapterAt(chapters: Chapter[], pos: number): number {
  let idx = -1
  for (let i = 0; i < chapters.length; i++) {
    if (chapters[i].startMs <= pos) idx = i
    else break
  }
  return chapters.length ? Math.max(0, idx) : -1
}

/** The name to show for a chapter: its own, else "Chapter n". */
export function chapterName(chapters: Chapter[], index: number): string {
  const c = chapters[index]
  if (!c) return ''
  return c.name && c.name.trim() ? c.name.trim() : 'Chapter ' + (index + 1)
}

export interface BarSegment {
  /** Percent of the bar. */
  left: number
  width: number
}

/** The seek bar's segments, one per chapter (the whole bar when there are none). */
export function barSegments(chapters: Chapter[], durationMs: number): BarSegment[] {
  if (!chapters.length || durationMs <= 0) return [{ left: 0, width: 100 }]
  const out: BarSegment[] = []
  for (let i = 0; i < chapters.length; i++) {
    const start = chapters[i].startMs
    const end = i + 1 < chapters.length ? chapters[i + 1].startMs : durationMs
    const left = (start / durationMs) * 100
    out.push({ left, width: Math.max(0, (end / durationMs) * 100 - left) })
  }
  return out
}

/** Start of the next chapter after `pos`, or null in the last one. */
export function nextChapterStart(chapters: Chapter[], pos: number): number | null {
  const i = chapterAt(chapters, pos)
  return i >= 0 && i + 1 < chapters.length ? chapters[i + 1].startMs : null
}

/** Start of the current chapter when well into it, else of the one before (null: none). */
export function prevChapterStart(chapters: Chapter[], pos: number): number | null {
  const i = chapterAt(chapters, pos)
  if (i < 0) return null
  if (pos - chapters[i].startMs > PREV_RESTART_MS) return chapters[i].startMs
  return i > 0 ? chapters[i - 1].startMs : null
}
