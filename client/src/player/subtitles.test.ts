import { describe, expect, it } from 'vitest'
import { cuesAt, parseAssPlain, parseTrackEvents } from './subtitles'
import type { Cue } from './subtitles'

const TICKS = 10000

function ev(startMs: number, endMs: number, text: string) {
  return { Text: text, StartPositionTicks: startMs * TICKS, EndPositionTicks: endMs * TICKS }
}

describe('parseTrackEvents', () => {
  it('converts ticks to milliseconds', () => {
    const cues = parseTrackEvents({ TrackEvents: [ev(1500, 3250, 'Hello')] })
    expect(cues).toEqual([{ startMs: 1500, endMs: 3250, text: 'Hello', top: false }])
  })

  it('strips html and ass tags', () => {
    const cues = parseTrackEvents({ TrackEvents: [ev(0, 1000, '<i>Hello</i> <b>there</b>{\\i1}!')] })
    expect(cues[0].text).toBe('Hello there!')
  })

  it('turns <br> and \\N into line breaks', () => {
    const cues = parseTrackEvents({
      TrackEvents: [ev(0, 1000, 'One<br>Two'), ev(1000, 2000, 'One<br />Two'), ev(2000, 3000, 'One\\NTwo')],
    })
    expect(cues.map((c) => c.text)).toEqual(['One\nTwo', 'One\nTwo', 'One\nTwo'])
  })

  it('drops cues that are empty after cleaning', () => {
    const cues = parseTrackEvents({ TrackEvents: [ev(0, 1000, ''), ev(1000, 2000, '{\\an8}'), ev(2000, 3000, '<i> </i>'), ev(3000, 4000, 'ok')] })
    expect(cues.map((c) => c.text)).toEqual(['ok'])
  })

  it('marks \\an7-9 cues as top', () => {
    const cues = parseTrackEvents({ TrackEvents: [ev(0, 1000, '{\\an8}Up'), ev(1000, 2000, '{\\an2}Down'), ev(2000, 3000, 'Plain')] })
    expect(cues.map((c) => c.top)).toEqual([true, false, false])
    expect(cues[0].text).toBe('Up')
  })

  it('sorts by start time', () => {
    const cues = parseTrackEvents({ TrackEvents: [ev(5000, 6000, 'b'), ev(1000, 2000, 'a')] })
    expect(cues.map((c) => c.text)).toEqual(['a', 'b'])
  })

  it('removes exact duplicates but keeps different text at the same time', () => {
    const cues = parseTrackEvents({ TrackEvents: [ev(0, 1000, 'same'), ev(0, 1000, 'same'), ev(0, 1000, 'other')] })
    expect(cues.map((c) => c.text)).toEqual(['same', 'other'])
  })

  it('handles missing input', () => {
    expect(parseTrackEvents(null)).toEqual([])
    expect(parseTrackEvents({})).toEqual([])
  })
})

const ASS = [
  '[Script Info]',
  'Title: Test',
  '',
  '[V4+ Styles]',
  'Format: Name, Fontname, Fontsize, PrimaryColour, Alignment, MarginL',
  'Style: Default,Arial,20,&H00FFFFFF,2,10',
  'Style: Top,Arial,20,&H00FFFFFF,8,10',
  'Style: Signs,Arial,20,&H00FFFFFF,2,10',
  'Style: OP-Romaji,Arial,20,&H00FFFFFF,2,10',
  '',
  '[Events]',
  'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  'Dialogue: 0,0:00:01.00,0:00:03.50,Default,,0,0,0,,Hello there.',
  'Dialogue: 0,0:00:04.00,0:00:06.00,Default,,0,0,0,,Well, that was, uh, unexpected.',
  'Dialogue: 0,0:00:07.00,0:00:09.00,Default,,0,0,0,,{\\i1}Italic{\\i0} line\\Nsecond line',
  'Dialogue: 0,0:00:10.00,0:00:12.00,Default,,0,0,0,,{\\pos(320,50)}A positioned sign',
  'Dialogue: 0,0:00:13.00,0:00:15.00,Default,,0,0,0,,{\\k20}ka{\\k30}ra{\\k40}oke',
  'Dialogue: 0,0:00:16.00,0:00:18.00,Signs,,0,0,0,,Shop name',
  'Dialogue: 0,0:00:19.00,0:00:21.00,OP-Romaji,,0,0,0,,Sanpo no hajimari',
  'Dialogue: 0,0:00:22.00,0:00:24.00,Default,,0,0,0,,{\\p1}m 0 0 l 100 100{\\p0}',
  'Dialogue: 0,0:00:25.00,0:00:27.00,Top,,0,0,0,,I am up top',
  'Dialogue: 0,0:00:28.00,0:00:30.00,Default,,0,0,0,,{\\an8}Override top',
  'Dialogue: 0,0:00:31.00,0:00:33.00,Default,,0,0,0,,Layered line',
  'Dialogue: 1,0:00:31.00,0:00:33.00,Default,,0,0,0,,Layered line',
  'Dialogue: 0,0:01:02.50,0:01:04.00,Default,,0,0,0,,Last line',
].join('\r\n')

describe('parseAssPlain', () => {
  const cues = parseAssPlain(ASS)
  const texts = cues.map((c) => c.text)

  it('keeps normal dialogue with ms timing', () => {
    expect(cues[0]).toEqual({ startMs: 1000, endMs: 3500, text: 'Hello there.', top: false })
    expect(cues[cues.length - 1]).toEqual({ startMs: 62500, endMs: 64000, text: 'Last line', top: false })
  })

  it('keeps commas inside the text', () => {
    expect(texts).toContain('Well, that was, uh, unexpected.')
  })

  it('strips override tags and converts \\N', () => {
    expect(texts).toContain('Italic line\nsecond line')
  })

  it('drops positioned signs, karaoke, drawings and non-dialogue styles', () => {
    expect(texts.join('|')).not.toMatch(/positioned|ka|Shop|Sanpo|m 0 0/)
  })

  it('puts top-aligned styles and \\an8 overrides at the top', () => {
    const byText = (t: string) => cues.filter((c) => c.text === t)[0]
    expect(byText('I am up top').top).toBe(true)
    expect(byText('Override top').top).toBe(true)
    expect(byText('Hello there.').top).toBe(false)
  })

  it('dedupes layered duplicates', () => {
    expect(texts.filter((t) => t === 'Layered line')).toHaveLength(1)
  })

  it('returns exactly the expected dialogue, in order', () => {
    expect(texts).toEqual([
      'Hello there.',
      'Well, that was, uh, unexpected.',
      'Italic line\nsecond line',
      'I am up top',
      'Override top',
      'Layered line',
      'Last line',
    ])
  })

  it('handles Unix line endings and an empty file', () => {
    expect(parseAssPlain(ASS.replace(/\r\n/g, '\n'))).toHaveLength(cues.length)
    expect(parseAssPlain('')).toEqual([])
  })

  it('ignores dialogue with an end before its start', () => {
    const file = '[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n'
      + 'Dialogue: 0,0:00:05.00,0:00:04.00,Default,,0,0,0,,Backwards\n'
    expect(parseAssPlain(file)).toEqual([])
  })

  it('SUSPECTED BUG: duplicates are only removed when adjacent after sorting', () => {
    // Two layered effects each repeated at the same time: A, B, A, B. Sorting is by time only,
    // so the repeats are not adjacent and survive.
    const file = '[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n'
      + 'Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,A\n'
      + 'Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,B\n'
      + 'Dialogue: 1,0:00:01.00,0:00:02.00,Default,,0,0,0,,A\n'
      + 'Dialogue: 1,0:00:01.00,0:00:02.00,Default,,0,0,0,,B\n'
    expect(parseAssPlain(file).map((c) => c.text)).toEqual(['A', 'B'])
  })
})

describe('cuesAt', () => {
  const c = (startMs: number, endMs: number, text: string): Cue => ({ startMs, endMs, text, top: false })
  const cues = [c(0, 1000, 'a'), c(500, 2000, 'b'), c(3000, 4000, 'c')]
  const at = (ms: number) => cuesAt(cues, ms).map((x) => x.text)

  it('includes a cue from its start time', () => {
    expect(at(0)).toEqual(['a'])
    expect(at(3000)).toEqual(['c'])
  })

  it('excludes a cue at its end time', () => {
    expect(at(1000)).toEqual(['b'])
    expect(at(4000)).toEqual([])
  })

  it('returns overlapping cues in order', () => {
    expect(at(500)).toEqual(['a', 'b'])
    expect(at(999)).toEqual(['a', 'b'])
  })

  it('returns nothing in a gap, before the first cue, or for an empty list', () => {
    expect(at(2500)).toEqual([])
    expect(cuesAt([c(1000, 2000, 'x')], 999)).toEqual([])
    expect(cuesAt([], 100)).toEqual([])
  })
})
