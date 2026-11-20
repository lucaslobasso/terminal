// Smart skip: works out where the intro and the credits of an episode are.
//
// The viewer marks them once in any episode of a season. Terminal keeps that as a season
// template and applies it to the other episodes, using the file's chapters to follow
// intros that move around (cold opens). Sources, best first:
//   1. a mark made for this exact episode
//   2. ranges the server already knows (Jellyfin media segments)
//   3. chapters named like OP / Intro / ED / Credits
//   4. the season template, fitted to this episode's chapters

import type { Chapter, Segment, SegmentKind } from '../api/types'

export interface Range {
  startMs: number
  endMs: number
}

/** Intro is measured from the start of the episode, credits from its end. */
export interface SeasonTemplate {
  intro?: Range
  credits?: { startFromEndMs: number; endFromEndMs: number }
}

export interface ItemMarks {
  intro?: Range
  credits?: Range
}

export interface SkipData {
  season: SeasonTemplate
  item: ItemMarks
}

export type SkipSource = 'item' | 'server' | 'chapters' | 'season'

export interface ResolvedRange extends Range {
  source: SkipSource
}

export interface ResolvedSkip {
  intro?: ResolvedRange
  credits?: ResolvedRange
}

export interface SkipInput {
  durationMs: number
  chapters: Chapter[]
  segments: Segment[]
  data: SkipData
}

const MIN_LENGTH_MS = 3000
/** How far a chapter edge may sit from a template edge and still be taken as the same cut. */
const SNAP_MS = 5000
/** How much an intro's length may differ between episodes. */
const LENGTH_TOLERANCE_MS = 3000

const INTRO_NAME = /^((nc)?op\s*\d*|opening( credits| theme)?|intro(duction)?|title sequence)$/i
const CREDITS_NAME = /^((nc)?ed\s*\d*|ending( credits| theme)?|(end |closing )?credits|outro)$/i
const INTRO_NAME_JA = /^(オープニング|アバン後OP)/
const CREDITS_NAME_JA = /^(エンディング|クレジット)/

export function chapterKind(name: string): SegmentKind | null {
  const n = name.trim()
  if (INTRO_NAME.test(n) || INTRO_NAME_JA.test(n)) return 'intro'
  if (CREDITS_NAME.test(n) || CREDITS_NAME_JA.test(n)) return 'credits'
  return null
}

function valid(r: Range | undefined, durationMs: number): Range | undefined {
  if (!r) return undefined
  const startMs = Math.max(0, r.startMs)
  const endMs = durationMs > 0 ? Math.min(r.endMs, durationMs) : r.endMs
  return endMs - startMs >= MIN_LENGTH_MS ? { startMs, endMs } : undefined
}

function fromChapters(kind: SegmentKind, chapters: Chapter[], durationMs: number): Range | undefined {
  for (let i = 0; i < chapters.length; i++) {
    if (chapterKind(chapters[i].name) !== kind) continue
    const endMs = i + 1 < chapters.length ? chapters[i + 1].startMs : durationMs
    return { startMs: chapters[i].startMs, endMs }
  }
  return undefined
}

function fromSegments(kind: SegmentKind, segments: Segment[]): Range | undefined {
  for (const s of segments) if (s.kind === kind) return { startMs: s.startMs, endMs: s.endMs }
  return undefined
}

function nearest(edges: number[], ms: number): number | undefined {
  let best: number | undefined
  for (const e of edges) {
    if (Math.abs(e - ms) <= SNAP_MS && (best === undefined || Math.abs(e - ms) < Math.abs(best - ms))) best = e
  }
  return best
}

/**
 * Fits a template range to an episode. An intro keeps its length from episode to episode
 * but not always its position, so a stretch between two chapter edges with the same length
 * (in the same half of the episode) wins over the template's raw position.
 */
export function fitToChapters(want: Range, chapters: Chapter[], durationMs: number, firstHalf: boolean): Range {
  const edges = chapters.map((c) => c.startMs)
  if (durationMs > 0) edges.push(durationMs)
  if (edges.length < 2) return want

  const length = want.endMs - want.startMs
  const half = durationMs / 2
  let best: Range | undefined
  for (let i = 0; i < edges.length; i++) {
    const inZone = durationMs <= 0 || (firstHalf ? edges[i] < half : edges[i] >= half)
    if (!inZone) continue
    for (let j = i + 1; j < edges.length; j++) {
      if (Math.abs(edges[j] - edges[i] - length) > LENGTH_TOLERANCE_MS) continue
      if (!best || Math.abs(edges[i] - want.startMs) < Math.abs(best.startMs - want.startMs)) {
        best = { startMs: edges[i], endMs: edges[j] }
      }
    }
  }
  if (best) return best

  const s = nearest(edges, want.startMs)
  const e = nearest(edges, want.endMs)
  return { startMs: s !== undefined ? s : want.startMs, endMs: e !== undefined ? e : want.endMs }
}

function resolveKind(kind: SegmentKind, input: SkipInput): ResolvedRange | undefined {
  const d = input.durationMs
  const tag = (r: Range | undefined, source: SkipSource): ResolvedRange | undefined => {
    const v = valid(r, d)
    return v ? { startMs: v.startMs, endMs: v.endMs, source } : undefined
  }

  const own = tag(input.data.item[kind], 'item')
  if (own) return own
  const server = tag(fromSegments(kind, input.segments), 'server')
  if (server) return server
  const named = tag(fromChapters(kind, input.chapters, d), 'chapters')
  if (named) return named

  let want: Range | undefined
  if (kind === 'intro') {
    want = input.data.season.intro
  } else if (input.data.season.credits && d > 0) {
    want = { startMs: d - input.data.season.credits.startFromEndMs, endMs: d - input.data.season.credits.endFromEndMs }
  }
  if (!want) return undefined
  return tag(fitToChapters(want, input.chapters, d, kind === 'intro'), 'season')
}

export function resolveSkip(input: SkipInput): ResolvedSkip {
  const out: ResolvedSkip = {}
  const intro = resolveKind('intro', input)
  const credits = resolveKind('credits', input)
  if (intro) out.intro = intro
  if (credits) out.credits = credits
  return out
}

/** The range a "Skip" button should be offered for at this position, if any. */
export function activeSkip(skip: ResolvedSkip, positionMs: number): { kind: SegmentKind; range: ResolvedRange } | null {
  const kinds: SegmentKind[] = ['intro', 'credits']
  for (const kind of kinds) {
    const r = skip[kind]
    if (r && positionMs >= r.startMs && positionMs < r.endMs - 1000) return { kind, range: r }
  }
  return null
}

/** Turns a mark made in one episode into the season template form. */
export function creditsTemplate(mark: Range, durationMs: number): { startFromEndMs: number; endFromEndMs: number } {
  return {
    startFromEndMs: Math.max(0, durationMs - mark.startMs),
    endFromEndMs: Math.max(0, durationMs - mark.endMs),
  }
}

export function isUsableMark(mark: Range): boolean {
  return mark.endMs - mark.startMs >= MIN_LENGTH_MS
}
