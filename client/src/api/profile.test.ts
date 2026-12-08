import { describe, expect, it } from 'vitest'
import { TIZEN_CAPS, tizenCaps, withoutHevc } from './profile'
import type { DeviceCaps } from './types'

const caps: DeviceCaps = {
  containers: ['mp4'], videoCodecs: ['h264', 'hevc', 'vp9'], audioCodecs: ['aac'], hlsAudioCodecs: ['aac'],
  hlsVideoCodecs: ['h264', 'hevc'], hevc10bit: true, videoRanges: ['SDR'], maxAudioChannels: 6, firstAudioOnly: true,
}

describe('withoutHevc', () => {
  it('drops hevc everywhere without touching the input', () => {
    const out = withoutHevc(caps)
    expect(out.videoCodecs).toEqual(['h264', 'vp9'])
    expect(out.hlsVideoCodecs).toEqual(['h264'])
    expect(out.hevc10bit).toBe(false)
    expect(caps.videoCodecs).toContain('hevc')
    expect(out.containers).toEqual(['mp4'])
  })
})

describe('tizenCaps', () => {
  const withDocument = (answer: string, fn: () => void) => {
    const g = globalThis as unknown as { document?: unknown }
    const before = g.document
    g.document = { createElement: () => ({ canPlayType: () => answer }) }
    try { fn() } finally { g.document = before }
  }

  it('adds AV1 only when the TV decodes it, leaving TIZEN_CAPS alone', () => {
    withDocument('probably', () => expect(tizenCaps().videoCodecs).toContain('av1'))
    withDocument('', () => expect(tizenCaps().videoCodecs).not.toContain('av1'))
    expect(TIZEN_CAPS.videoCodecs).not.toContain('av1')
  })

  it('transcodes to HEVC first, at most 40 Mbps, never to Dolby Vision only', () => {
    expect(TIZEN_CAPS.hlsVideoCodecs).toEqual(['hevc', 'h264'])
    expect(TIZEN_CAPS.maxStreamingBitrate).toBe(40000000)
    expect(TIZEN_CAPS.videoRanges).not.toContain('DOVI')
    expect(TIZEN_CAPS.h264MaxWidth).toBe(1920)
  })
})
