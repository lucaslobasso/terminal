// What this device can play. The backend uses it to decide between sending the raw file,
// repackaging it, or converting audio.

import type { DeviceCaps } from './types'

/** The same caps without HEVC, for a browser whose decoder turned out not to handle it. */
export function withoutHevc(caps: DeviceCaps): DeviceCaps {
  const not = (c: string) => c !== 'hevc'
  return { ...caps, videoCodecs: caps.videoCodecs.filter(not), hlsVideoCodecs: caps.hlsVideoCodecs.filter(not), hevc10bit: false }
}

function can(video: HTMLVideoElement, type: string): boolean {
  try {
    return video.canPlayType(type).replace(/no/, '') !== ''
  } catch (e) {
    return false
  }
}

/**
 * Samsung TVs from 2019 on (Tizen 5.0+). Based on Samsung's published format tables:
 * no DTS and no TrueHD since the 2018 models, and no Dolby Vision on any Samsung TV.
 * AV1 arrived with the 2020 models, so it is probed instead of assumed.
 */
export function tizenCaps(): DeviceCaps {
  const v = document.createElement('video')
  const videoCodecs = ['h264', 'hevc', 'vp9', 'mpeg2video', 'mpeg4', 'vc1']
  if (can(v, 'video/mp4; codecs="av01.0.08M.08"')) videoCodecs.push('av1')
  return {
    containers: ['mkv', 'mp4', 'm4v', 'mov', 'ts', 'mpegts', 'webm', 'avi'],
    videoCodecs,
    audioCodecs: ['aac', 'mp3', 'ac3', 'eac3', 'flac', 'opus', 'vorbis', 'pcm_s16le', 'pcm_s24le'],
    hlsAudioCodecs: ['aac', 'ac3', 'eac3'],
    hlsVideoCodecs: ['h264', 'hevc'],
    hevc10bit: true,
    videoRanges: ['SDR', 'HDR10', 'HDR10Plus', 'HLG', 'DOVIWithHDR10', 'DOVIWithHDR10Plus', 'DOVIWithHLG', 'DOVIWithSDR'],
    maxAudioChannels: 6,
    // A Tizen 5.0 TV refused a 4K h264 transcode (Dolby Vision-only source, 42 Mbps) with
    // PLAYER_ERROR_NOT_SUPPORTED_FILE in both AVPlay and <video>. 1080p h264 plays.
    h264MaxWidth: 1920,
    firstAudioOnly: false,
  }
}

/** A desktop or mobile browser, probed at runtime. */
export function browserCaps(): DeviceCaps {
  const v = document.createElement('video')
  const hevc = can(v, 'video/mp4; codecs="hvc1.1.6.L120.90"') || can(v, 'video/mp4; codecs="hev1.1.6.L120.90"')
  // Firefox says "probably" for HEVC and then fails in MediaSource, so an HLS copy of it also
  // needs MSE to agree (hls.js plays through MSE).
  const hevcMse = hevc && typeof MediaSource !== 'undefined' && !!MediaSource.isTypeSupported
    && MediaSource.isTypeSupported('video/mp4; codecs="hvc1.1.6.L120.90"')
  const hevc10 = can(v, 'video/mp4; codecs="hvc1.2.4.L120.90"')
  const videoCodecs = ['h264']
  if (hevc) videoCodecs.push('hevc')
  if (can(v, 'video/webm; codecs="vp9"')) videoCodecs.push('vp9')
  if (can(v, 'video/mp4; codecs="av01.0.08M.08"')) videoCodecs.push('av1')

  const audioCodecs = ['aac', 'mp3']
  if (can(v, 'audio/ogg; codecs="opus"') || can(v, 'audio/webm; codecs="opus"')) audioCodecs.push('opus')
  if (can(v, 'audio/flac')) audioCodecs.push('flac')
  if (can(v, 'audio/webm; codecs="vorbis"')) audioCodecs.push('vorbis')
  const ac3 = can(v, 'audio/mp4; codecs="ac-3"')
  const eac3 = can(v, 'audio/mp4; codecs="ec-3"')
  if (ac3) audioCodecs.push('ac3')
  if (eac3) audioCodecs.push('eac3')

  const containers = ['mp4', 'm4v', 'mov', 'webm']
  if (can(v, 'video/x-matroska') || can(v, 'video/mkv')) containers.push('mkv')

  const hlsAudioCodecs = ['aac']
  if (ac3) hlsAudioCodecs.push('ac3')
  if (eac3) hlsAudioCodecs.push('eac3')

  return {
    containers,
    videoCodecs,
    audioCodecs,
    hlsAudioCodecs,
    hlsVideoCodecs: hevcMse ? ['h264', 'hevc'] : ['h264'],
    hevc10bit: hevc10,
    videoRanges: ['SDR', 'HDR10', 'HLG', 'DOVIWithHDR10', 'DOVIWithHLG', 'DOVIWithSDR'],
    maxAudioChannels: 6,
    firstAudioOnly: true,
  }
}
