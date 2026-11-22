import { describe, expect, it } from 'vitest'
import { describe as describeValue, enqueue, makeEntry, MAX_MSG, MAX_TAG, redact } from './remote-log'
import type { LogEntry } from './remote-log'

describe('redact', () => {
  it('hides query tokens and API keys', () => {
    expect(redact('GET http://tv:8096/Videos/x/Subtitles/2/0/Stream.js?ApiKey=abc123def&x=1'))
      .toBe('GET http://tv:8096/Videos/x/Subtitles/2/0/Stream.js?ApiKey=***&x=1')
    expect(redact('/api/yt/stream/abc?token=secret')).toBe('/api/yt/stream/abc?token=***')
    expect(redact('api_key=zzz')).toBe('api_key=***')
  })

  it('hides header values and MediaBrowser tokens', () => {
    expect(redact('{"X-Terminal-Token":"sekrit"}')).toBe('{"X-Terminal-Token":"***"}')
    expect(redact('MediaBrowser Client="Terminal", Token="sekrit"')).toBe('MediaBrowser Client="Terminal", Token="***"')
  })

  it('shortens long hex strings (Jellyfin tokens look like ids)', () => {
    expect(redact('key 0123456789abcdef0123456789abcdef end')).toBe('key 0123… end')
  })

  it('leaves ordinary text alone', () => {
    expect(redact('HTTP 200 after 812 ms, 445 cues')).toBe('HTTP 200 after 812 ms, 445 cues')
  })
})

describe('makeEntry', () => {
  it('cleans the tag, strips control characters and caps sizes', () => {
    const e = makeEntry('error', 'Sub Titles!', 'a\nb\u0007c' + 'x'.repeat(2000), 5)
    expect(e.tag).toBe('subtitles')
    expect(e.msg.indexOf('\n')).toBe(-1)
    expect(e.msg.length).toBe(MAX_MSG)
    expect(e.t).toBe(5)
    expect(makeEntry('info', 'x'.repeat(100), 'm', 0).tag.length).toBe(MAX_TAG)
    expect(makeEntry('info', '***', 'm', 0).tag).toBe('app')
  })
})

describe('enqueue', () => {
  it('drops the oldest entries past the cap', () => {
    const q: LogEntry[] = []
    let dropped = 0
    for (let i = 0; i < 5; i++) dropped += enqueue(q, makeEntry('info', 't', 'm' + i, i), 3)
    expect(dropped).toBe(2)
    expect(q.map((e) => e.msg)).toEqual(['m2', 'm3', 'm4'])
  })
})

describe('describe', () => {
  it('formats errors, strings and objects on one line', () => {
    expect(describeValue(new TypeError('boom')).indexOf('TypeError: boom')).toBe(0)
    expect(describeValue('plain')).toBe('plain')
    expect(describeValue({ a: 1 })).toBe('{"a":1}')
    expect(describeValue(undefined)).toBe('undefined')
  })
})
