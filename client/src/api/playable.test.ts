import { describe, expect, it } from 'vitest'
import { playability, tvPlayability } from './playable'
import { TIZEN_CAPS } from './profile'
import type { DeviceCaps, VideoFile } from './types'

const uhd: VideoFile = { container: 'mkv', codec: 'hevc', profile: 'Main 10', bitDepth: 10, level: 150, width: 3840, rangeType: 'HDR10', bitrate: 25000000 }

describe('tvPlayability', () => {
  it('passes what the TVs play as it is', () => {
    expect(tvPlayability(uhd)).toEqual({ ok: true })
    expect(tvPlayability({ ...uhd, profile: 'Main', bitDepth: 8, rangeType: 'SDR' }).ok).toBe(true)
    expect(tvPlayability({ ...uhd, rangeType: 'DOVIWithHDR10' }).ok).toBe(true)
    expect(tvPlayability({ container: 'mp4', codec: 'h264', profile: 'High', bitDepth: 8, level: 41, width: 1920, rangeType: 'SDR' }).ok).toBe(true)
    // Not probed yet: nothing to judge.
    expect(tvPlayability({ codec: '' }).ok).toBe(true)
  })

  it('flags Dolby Vision without a fallback', () => {
    expect(tvPlayability({ ...uhd, rangeType: 'DOVI' })).toEqual({ ok: false, issue: 'range', reason: 'Dolby Vision only' })
    expect(tvPlayability({ ...uhd, rangeType: 'DOVIInvalid' })).toMatchObject({ ok: false, issue: 'range' })
  })

  it('flags codecs the TVs lack, AV1 included (2019 models)', () => {
    expect(tvPlayability({ ...uhd, codec: 'av1' })).toEqual({ ok: false, issue: 'codec', reason: 'AV1' })
    expect(tvPlayability({ ...uhd, codec: 'prores' })).toMatchObject({ ok: false, reason: 'PRORES' })
  })

  it('flags 4K, 10-bit and high-level h264', () => {
    const h264: VideoFile = { container: 'mkv', codec: 'h264', profile: 'High', bitDepth: 8, level: 51, width: 1920 }
    expect(tvPlayability({ ...h264, width: 3840 })).toEqual({ ok: false, issue: 'width', reason: '4K H.264' })
    expect(tvPlayability({ ...h264, bitDepth: 10, profile: 'High 10' })).toMatchObject({ ok: false, issue: 'profile' })
    expect(tvPlayability({ ...h264, bitDepth: 10 })).toEqual({ ok: false, issue: 'bit-depth', reason: '10-bit H.264' })
    expect(tvPlayability({ ...h264, level: 62 })).toMatchObject({ ok: false, issue: 'level' })
  })

  it('flags 12-bit and range-extension HEVC', () => {
    expect(tvPlayability({ ...uhd, profile: 'Rext' })).toEqual({ ok: false, issue: 'profile', reason: 'HEVC Rext' })
    expect(tvPlayability({ ...uhd, profile: undefined, bitDepth: 12 })).toMatchObject({ ok: false, issue: 'bit-depth' })
  })

  it('flags containers the TVs do not open and files over the bitrate cap', () => {
    expect(tvPlayability({ ...uhd, container: 'wtv' })).toEqual({ ok: false, issue: 'container', reason: 'WTV container' })
    expect(tvPlayability({ ...uhd, container: 'mov,mp4,m4a,3gp,3g2,mj2' }).ok).toBe(true)
    expect(tvPlayability({ ...uhd, bitrate: 60000000 })).toEqual({ ok: false, issue: 'bitrate', reason: 'Over 40 Mbps' })
  })
})

describe('playability', () => {
  it('follows the given caps', () => {
    const sdrOnly: DeviceCaps = { ...TIZEN_CAPS, videoRanges: ['SDR'], hevc10bit: false, maxStreamingBitrate: undefined }
    expect(playability(uhd, sdrOnly)).toMatchObject({ ok: false, issue: 'range', reason: 'HDR10' })
    expect(playability({ ...uhd, rangeType: 'SDR' }, sdrOnly)).toMatchObject({ ok: false, issue: 'profile' })
    expect(playability({ ...uhd, profile: 'Main', bitDepth: 8, rangeType: 'SDR', bitrate: 90000000 }, sdrOnly).ok).toBe(true)
  })
})
