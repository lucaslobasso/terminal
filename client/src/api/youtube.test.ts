import { describe, expect, it } from 'vitest'
import { lowerQuality, parseTrailerQuality, youtubeIdFromUrl, ytStreamUrl } from './youtube'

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
