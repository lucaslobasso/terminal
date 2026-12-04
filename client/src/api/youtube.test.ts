import { describe, expect, it } from 'vitest'
import { lowerQuality, NO_PLAYABLE_VERSION, parseTrailerQuality, playableQuality, streamCheck, youtubeIdFromUrl, ytStreamUrl } from './youtube'

describe('youtubeIdFromUrl', () => {
  it('reads the common link shapes', () => {
    expect(youtubeIdFromUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ')
    expect(youtubeIdFromUrl('https://youtube.com/watch?feature=x&v=dQw4w9WgXcQ&t=3')).toBe('dQw4w9WgXcQ')
    expect(youtubeIdFromUrl('https://youtu.be/dQw4w9WgXcQ?t=1')).toBe('dQw4w9WgXcQ')
    expect(youtubeIdFromUrl('https://www.youtube.com/embed/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ')
    expect(youtubeIdFromUrl('https://m.youtube.com/shorts/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ')
  })

  it('rejects other hosts and bad ids', () => {
    expect(youtubeIdFromUrl('https://vimeo.com/12345')).toBeNull()
    expect(youtubeIdFromUrl('https://www.youtube.com/watch?v=short')).toBeNull()
    expect(youtubeIdFromUrl('https://www.youtube.com/')).toBeNull()
  })
})

describe('ytStreamUrl', () => {
  it('builds the proxied stream URL with the token in the query', () => {
    expect(ytStreamUrl('http://nas:7335', 'dQw4w9WgXcQ', '720', 'a b'))
      .toBe('http://nas:7335/api/yt/stream/dQw4w9WgXcQ?q=720&token=a%20b')
  })
})

describe('trailer quality', () => {
  it('parses the four values and defaults unknown ones to 1080', () => {
    for (const q of ['2160', '1080', '720', 'low']) expect(parseTrailerQuality(q)).toBe(q)
    expect(parseTrailerQuality('1440')).toBe('1080')
    expect(parseTrailerQuality(undefined)).toBe('1080')
  })
  it('steps down 2160, 1080, 720, low', () => {
    expect(lowerQuality('2160')).toBe('1080')
    expect(lowerQuality('1080')).toBe('720')
    expect(lowerQuality('720')).toBe('low')
    expect(lowerQuality('low')).toBeNull()
  })
})

describe('playableQuality', () => {
  it('caps the TV at 1080 (H.264), never the VP9 tier', () => {
    expect(playableQuality('2160', true)).toBe('1080')
    for (const q of ['1080', '720', 'low'] as const) expect(playableQuality(q, true)).toBe(q)
  })

  it('leaves browsers alone', () => {
    expect(playableQuality('2160', false)).toBe('2160')
  })
})

describe('streamCheck', () => {
  it('accepts 200 and 206', () => {
    expect(streamCheck(200, '')).toEqual({ ok: true })
    expect(streamCheck(206, '')).toEqual({ ok: true })
  })

  it('422 means no playable version: fatal, with the TV wording', () => {
    expect(streamCheck(422, '{"error":"this video has no version with H.264 video and AAC audio"}'))
      .toEqual({ ok: false, fatal: true, message: NO_PLAYABLE_VERSION })
  })

  it('404 is fatal, other failures step down with the server reason', () => {
    expect(streamCheck(404, '')).toEqual({ ok: false, fatal: true, message: 'The video is not available.' })
    expect(streamCheck(502, '{"error":"yt-resolver is unreachable"}')).toEqual({ ok: false, fatal: false, message: 'yt-resolver is unreachable' })
    expect(streamCheck(500, '<html>')).toEqual({ ok: false, fatal: false, message: 'The video could not be loaded (500).' })
  })
})
