import { describe, expect, it } from 'vitest'
import { withoutHevc } from './profile'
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
