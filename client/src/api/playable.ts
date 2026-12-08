// Whether a file plays as it is on a device, judged from its video stream against the same
// DeviceCaps the device profile is built from (profile.ts), so the two cannot drift apart.
// Used for the library's "Encode unsupported" flag (against TIZEN_CAPS) and as a playback guard.

import { H264_MAX_LEVEL, H264_PROFILES, TIZEN_CAPS } from './profile'
import type { DeviceCaps, VideoFile } from './types'

export type PlayIssue = 'range' | 'codec' | 'profile' | 'bit-depth' | 'level' | 'width' | 'container' | 'bitrate'

export interface Playability {
  ok: boolean
  issue?: PlayIssue
  /** Short reason for people, e.g. "Dolby Vision only", "AV1", "4K H.264". */
  reason?: string
}

const OK: Playability = { ok: true }

const CODEC_NAMES: { [codec: string]: string } = {
  h264: 'H.264', hevc: 'HEVC', av1: 'AV1', vp9: 'VP9', vp8: 'VP8', mpeg2video: 'MPEG-2', mpeg4: 'MPEG-4', vc1: 'VC-1',
}

function codecName(codec: string): string {
  return CODEC_NAMES[codec] || codec.toUpperCase()
}

function norm(s: string | undefined): string {
  return (s || '').toLowerCase().replace(/\s+/g, ' ').trim()
}

function rangeReason(range: string): string {
  return range === 'DOVI' ? 'Dolby Vision only'
    : range === 'DOVIInvalid' ? 'Broken Dolby Vision'
    : range.indexOf('DOVI') === 0 ? 'Dolby Vision'
    : range
}

/**
 * Whether `file` plays without re-encoding on a device with `caps`; the first problem found.
 * Mirrors the device profile; unknown values pass, like they do there. Audio is not judged:
 * the server converts it cheaply.
 */
export function playability(file: VideoFile, caps: DeviceCaps): Playability {
  const codec = norm(file.codec)
  if (!codec) return OK
  if (caps.videoCodecs.indexOf(codec) < 0) return { ok: false, issue: 'codec', reason: codecName(codec) }

  // The device profile only states ranges for HEVC, the codec HDR comes in.
  if (codec === 'hevc' && file.rangeType && caps.videoRanges.indexOf(file.rangeType) < 0) {
    return { ok: false, issue: 'range', reason: rangeReason(file.rangeType) }
  }

  const profile = norm(file.profile)
  const depth = file.bitDepth
  if (codec === 'h264') {
    if (profile && H264_PROFILES.indexOf(profile) < 0) return { ok: false, issue: 'profile', reason: 'H.264 ' + file.profile }
    if (depth != null && depth > 8) return { ok: false, issue: 'bit-depth', reason: depth + '-bit H.264' }
    if (file.level != null && file.level > H264_MAX_LEVEL) return { ok: false, issue: 'level', reason: 'H.264 level ' + file.level / 10 }
    if (caps.h264MaxWidth && file.width != null && file.width > caps.h264MaxWidth) {
      return { ok: false, issue: 'width', reason: (file.width >= 3000 ? '4K' : file.width + 'px') + ' H.264' }
    }
  } else if (codec === 'hevc') {
    const allowed = caps.hevc10bit ? ['main', 'main 10'] : ['main']
    if (profile && allowed.indexOf(profile) < 0) return { ok: false, issue: 'profile', reason: 'HEVC ' + file.profile }
    if (depth != null && depth > (caps.hevc10bit ? 10 : 8)) return { ok: false, issue: 'bit-depth', reason: depth + '-bit HEVC' }
  }

  if (file.container) {
    const parts = norm(file.container).split(',')
    if (!parts.some((c) => caps.containers.indexOf(c.trim()) >= 0)) {
      return { ok: false, issue: 'container', reason: parts[0].toUpperCase() + ' container' }
    }
  }
  const cap = caps.maxStreamingBitrate
  if (cap && file.bitrate && file.bitrate > cap) {
    return { ok: false, issue: 'bitrate', reason: 'Over ' + Math.round(cap / 1000000) + ' Mbps' }
  }
  return OK
}

/** The library flag: whether the file plays as it is on the TVs (Tizen 5.0 caps, no AV1). */
export function tvPlayability(file: VideoFile): Playability {
  return playability(file, TIZEN_CAPS)
}
