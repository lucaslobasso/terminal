import { describe, expect, it } from 'vitest'
import { cuesAt, parseTrackEvents } from './subtitles'

// The first events of a real Jellyfin 12.4 answer to /Videos/{id}/{source}/Subtitles/2/0/Stream.js
// (Agatha All Along S01E01, embedded SubRip "English [SDH]"), the request the TV makes.
const STREAM_JS = {
  TrackEvents: [
    { Id: '1', Text: '[Agnes humming]', StartPositionTicks: 133330000, EndPositionTicks: 153330000 },
    { Id: '2', Text: '[police radio chattering indistinctly]', StartPositionTicks: 393750000, EndPositionTicks: 424580000 },
    { Id: '3', Text: '[sighs]', StartPositionTicks: 555000000, EndPositionTicks: 565000000 },
    { Id: '4', Text: 'Another beautiful day.', StartPositionTicks: 716660000, EndPositionTicks: 730830000 },
    { Id: '5', Text: 'Hey, neighbor.', StartPositionTicks: 756660000, EndPositionTicks: 766660000 },
    { Id: '6', Text: 'Surprised to see you out here, Detective.', StartPositionTicks: 778330000, EndPositionTicks: 795830000 },
    { Id: '7', Text: 'There I was, sitting on my duff,\nplaying <i>Candy Crush,</i> happy as a clam,', StartPositionTicks: 809580000, EndPositionTicks: 850410000 },
    { Id: '8', Text: 'enjoying the fruits\nof my undeserved disciplinary action...', StartPositionTicks: 850410000, EndPositionTicks: 882910000 },
  ],
}

describe('Jellyfin Stream.js subtitles (real response)', () => {
  const cues = parseTrackEvents(JSON.parse(JSON.stringify(STREAM_JS)))

  it('turns ticks into milliseconds and keeps every line', () => {
    expect(cues.length).toBe(8)
    expect(cues[0]).toEqual({ startMs: 13333, endMs: 15333, text: '[Agnes humming]', top: false })
    expect(cues[3].startMs).toBe(71666)
  })

  it('drops the italics tags and keeps the line break', () => {
    expect(cues[6].text).toBe('There I was, sitting on my duff,\nplaying Candy Crush, happy as a clam,')
  })

  it('finds the line for AVPlay positions (milliseconds, about twice a second)', () => {
    expect(cuesAt(cues, 13000)).toEqual([])
    expect(cuesAt(cues, 14000).map((c) => c.text)).toEqual(['[Agnes humming]'])
    expect(cuesAt(cues, 72500).map((c) => c.text)).toEqual(['Another beautiful day.'])
    // Back-to-back lines: the end is exclusive, so only the next one shows.
    expect(cuesAt(cues, 85041).map((c) => c.text)).toEqual(['enjoying the fruits\nof my undeserved disciplinary action...'])
  })
})
