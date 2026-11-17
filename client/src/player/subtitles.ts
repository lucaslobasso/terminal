// Text subtitles drawn by the app itself. Used for every subtitle on the TV, and for
// plain (non-ASS) subtitles in the browser.

export interface Cue {
  startMs: number
  endMs: number
  text: string
  /** Shown at the top of the picture instead of the bottom. */
  top: boolean
}

function clean(text: string): string {
  return text
    .replace(/\{[^}]*\}/g, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/\\N/g, '\n')
    .replace(/\\n|\\h/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim()
}

function sortAndDedupe(cues: Cue[]): Cue[] {
  cues.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs)
  const out: Cue[] = []
  for (const c of cues) {
    // Layered effects repeat the same line several times at the same moment.
    let repeat = false
    for (let i = out.length - 1; i >= 0; i--) {
      const prev = out[i]
      if (prev.startMs !== c.startMs || prev.endMs !== c.endMs) break
      if (prev.text === c.text) {
        repeat = true
        break
      }
    }
    if (!repeat) out.push(c)
  }
  return out
}

/* eslint-disable @typescript-eslint/no-explicit-any */
/** Jellyfin's JSON subtitle format: { TrackEvents: [{ Text, StartPositionTicks, EndPositionTicks }] }. */
export function parseTrackEvents(json: any): Cue[] {
  const events: any[] = (json && json.TrackEvents) || []
  const cues: Cue[] = []
  for (const e of events) {
    const raw: string = e.Text || ''
    const text = clean(raw)
    if (!text) continue
    cues.push({
      startMs: Math.round((e.StartPositionTicks || 0) / 10000),
      endMs: Math.round((e.EndPositionTicks || 0) / 10000),
      text,
      top: /\{[^}]*\\an?[789](?!\d)/.test(raw),
    })
  }
  return sortAndDedupe(cues)
}

function assTime(t: string): number {
  const m = /^\s*(\d+):(\d\d):(\d\d)[.:](\d\d)\s*$/.exec(t)
  if (!m) return -1
  return ((+m[1] * 60 + +m[2]) * 60 + +m[3]) * 1000 + +m[4] * 10
}

const NON_DIALOGUE_STYLE = /(^|[^a-z])(op|ed|signs?|songs?|kara(oke)?|romaji|titles?|lyrics?|insert)([^a-z]|$)/i

/**
 * Reads an ASS/SSA file as plain dialogue. Styling is dropped, and so are the lines that
 * only make sense with it: positioned signs, drawings and karaoke.
 */
export function parseAssPlain(file: string): Cue[] {
  const lines = file.split(/\r?\n/)
  let section = ''
  let styleFormat: string[] = []
  let eventFormat: string[] = []
  const topStyles: { [name: string]: boolean } = {}
  const cues: Cue[] = []

  for (const line of lines) {
    if (line.charAt(0) === '[') {
      section = line.trim().toLowerCase()
      continue
    }
    const colon = line.indexOf(':')
    if (colon < 0) continue
    const key = line.slice(0, colon).trim().toLowerCase()
    const rest = line.slice(colon + 1)

    if (section.indexOf('styles') >= 0) {
      if (key === 'format') {
        styleFormat = rest.split(',').map((s) => s.trim().toLowerCase())
      } else if (key === 'style') {
        const f = rest.split(',')
        const nameAt = styleFormat.indexOf('name')
        const alignAt = styleFormat.indexOf('alignment')
        if (nameAt >= 0 && alignAt >= 0 && f.length > alignAt) {
          const align = parseInt(f[alignAt], 10)
          // v4+ numbers the top row 7-9; old SSA uses 5-7.
          const top = section.indexOf('v4+') >= 0 ? align >= 7 : align >= 5 && align <= 7
          topStyles[f[nameAt].trim().replace(/^\*/, '')] = top
        }
      }
      continue
    }

    if (section === '[events]') {
      if (key === 'format') {
        eventFormat = rest.split(',').map((s) => s.trim().toLowerCase())
        continue
      }
      if (key !== 'dialogue' || !eventFormat.length) continue
      const n = eventFormat.length
      const parts = rest.split(',')
      if (parts.length < n) continue
      const field = (name: string) => {
        const i = eventFormat.indexOf(name)
        return i >= 0 ? parts[i] : ''
      }
      const raw = parts.slice(n - 1).join(',')
      const style = field('style').trim().replace(/^\*/, '')
      const startMs = assTime(field('start'))
      const endMs = assTime(field('end'))
      if (startMs < 0 || endMs <= startMs) continue
      if (/\\(pos|move|org|clip|iclip)\s*\(|\\p[1-9]|\\k[fo]?\d|\\K\d/.test(raw)) continue
      if (NON_DIALOGUE_STYLE.test(style)) continue
      const text = clean(raw)
      if (!text) continue
      const override = /\\an([1-9])/.exec(raw)
      const top = override ? +override[1] >= 7 : !!topStyles[style]
      cues.push({ startMs, endMs, text, top })
    }
  }
  return sortAndDedupe(cues)
}

/** Cues that should be on screen at the given time. `cues` must be sorted by start. */
export function cuesAt(cues: Cue[], ms: number): Cue[] {
  // Binary search for the first cue starting after `ms`, then walk back a little: cues
  // are short, so anything still visible started within the last few entries.
  let lo = 0
  let hi = cues.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (cues[mid].startMs <= ms) lo = mid + 1
    else hi = mid
  }
  const out: Cue[] = []
  for (let i = lo - 1; i >= 0 && i >= lo - 12; i--) {
    if (cues[i].endMs > ms) out.unshift(cues[i])
  }
  return out
}
