import { describe, expect, it } from 'vitest'
import {
  buildPlan, mapAudio, mapItem, mapLatest, mapLibraries, mapSegments, mapSubtitles,
  mergeContinueWatching, msToTicks, orderSeasons, playbackInfoBody, ticksToMs, toDeviceProfile,
  directPlayBlocked, mapVideoFile,
} from './jellyfin-map'
import { TIZEN_CAPS } from './profile'
import type { DeviceCaps, MediaItem } from './types'

const caps: DeviceCaps = {
  containers: ['mp4', 'mkv'],
  videoCodecs: ['h264', 'hevc'],
  audioCodecs: ['aac', 'ac3'],
  hlsAudioCodecs: ['aac'],
  hlsVideoCodecs: ['h264'],
  hevc10bit: false,
  videoRanges: ['SDR'],
  maxAudioChannels: 6,
  firstAudioOnly: false,
}

const BASE = 'http://jf.local:8096'

function mi(id: string, kind: MediaItem['kind'], seriesId?: string): MediaItem {
  const item: MediaItem = { id, kind, title: id }
  if (seriesId) item.seriesId = seriesId
  return item
}

describe('ticks', () => {
  it('converts between ticks and ms', () => {
    expect(ticksToMs(10000)).toBe(1)
    expect(ticksToMs(15_000_000)).toBe(1500)
    expect(ticksToMs(undefined)).toBe(0)
    expect(ticksToMs(null)).toBe(0)
    expect(msToTicks(1500)).toBe(15_000_000)
    expect(msToTicks(-5)).toBe(0)
    expect(msToTicks(1.4)).toBe(10000)
  })
})

describe('mapItem', () => {
  it('maps a movie', () => {
    const m = mapItem({
      Id: 'm1', Type: 'Movie', Name: 'Heat', ProductionYear: 1995, Overview: 'A heist.',
      RunTimeTicks: 102_000_000_000, CommunityRating: 8.3, OfficialRating: 'R', Genres: ['Crime', 'Drama'],
      ImageTags: { Primary: 'p1', Thumb: 't1' }, BackdropImageTags: ['b1'],
    })
    expect(m).toMatchObject({
      id: 'm1', kind: 'movie', title: 'Heat', year: 1995, overview: 'A heist.',
      durationMs: 10_200_000, rating: 8.3, officialRating: 'R', genres: ['Crime', 'Drama'],
      poster: 'm1|Primary|p1', thumb: 'm1|Thumb|t1', backdrop: 'm1|Backdrop|b1',
    })
    expect(m.progress).toBeUndefined()
    expect(m.chapters).toBeUndefined()
  })

  it('uses the backdrop as thumb when there is no Thumb image', () => {
    const m = mapItem({ Id: 'm1', Type: 'Movie', Name: 'X', ImageTags: { Primary: 'p' }, BackdropImageTags: ['b1'] })
    expect(m.thumb).toBe('m1|Backdrop|b1')
  })

  it('maps a series with its unplayed count', () => {
    const s = mapItem({
      Id: 's1', Type: 'Series', Name: 'Frieren', ImageTags: { Primary: 'p' },
      UserData: { UnplayedItemCount: 4, Played: false },
    })
    expect(s.kind).toBe('series')
    expect(s.unplayedCount).toBe(4)
    expect(s.played).toBeUndefined()
    expect(mapItem({ Id: 's1', Type: 'Series', Name: 'F', UserData: { UnplayedItemCount: 0, Played: true } })).toMatchObject({
      unplayedCount: 0, played: true,
    })
  })

  it('maps a season, falling back to the series poster', () => {
    const own = mapItem({ Id: 'se1', Type: 'Season', Name: 'Season 2', IndexNumber: 2, SeriesId: 's1', SeriesName: 'Frieren', ImageTags: { Primary: 'sp' } })
    expect(own).toMatchObject({ kind: 'season', seasonNumber: 2, seriesId: 's1', seriesTitle: 'Frieren', poster: 'se1|Primary|sp' })
    const fallback = mapItem({ Id: 'se1', Type: 'Season', Name: 'Season 2', IndexNumber: 2, SeriesId: 's1', SeriesPrimaryImageTag: 'sp0' })
    expect(fallback.poster).toBe('s1|Primary|sp0')
  })

  const episode = {
    Id: 'e1', Type: 'Episode', Name: 'The Journey', SeriesId: 's1', SeriesName: 'Frieren', SeasonId: 'se1',
    ParentIndexNumber: 1, IndexNumber: 3, RunTimeTicks: 14_400_000_000, SeriesPrimaryImageTag: 'sp',
  }

  it('maps an episode with its own thumbnail', () => {
    const e = mapItem({ ...episode, ImageTags: { Primary: 'ep' }, ParentThumbItemId: 's1', ParentThumbImageTag: 'pt' })
    expect(e).toMatchObject({
      kind: 'episode', seriesId: 's1', seriesTitle: 'Frieren', seasonId: 'se1', seasonNumber: 1, episodeNumber: 3,
      thumb: 'e1|Primary|ep', poster: 's1|Primary|sp',
    })
  })

  it('falls back from own Primary to ParentThumb to ParentBackdrop', () => {
    const withParentThumb = mapItem({
      ...episode, ParentThumbItemId: 's1', ParentThumbImageTag: 'pt', ParentBackdropItemId: 's1', ParentBackdropImageTags: ['pb'],
    })
    expect(withParentThumb.thumb).toBe('s1|Thumb|pt')
    const onlyBackdrop = mapItem({ ...episode, ParentBackdropItemId: 's1', ParentBackdropImageTags: ['pb'] })
    expect(onlyBackdrop.thumb).toBe('s1|Backdrop|pb')
    expect(onlyBackdrop.backdrop).toBe('s1|Backdrop|pb')
    expect(mapItem(episode).thumb).toBeUndefined()
  })

  it('computes progress from PlayedPercentage', () => {
    const e = mapItem({ ...episode, UserData: { PlaybackPositionTicks: 3_600_000_000, PlayedPercentage: 25 } })
    expect(e.positionMs).toBe(360000)
    expect(e.progress).toBe(0.25)
  })

  it('computes progress from position and runtime when there is no percentage', () => {
    const e = mapItem({ ...episode, UserData: { PlaybackPositionTicks: 7_200_000_000 } })
    expect(e.progress).toBe(0.5)
  })

  it('has no progress when nothing was watched', () => {
    const e = mapItem({ ...episode, UserData: { PlaybackPositionTicks: 0, Played: false } })
    expect(e.positionMs).toBeUndefined()
    expect(e.progress).toBeUndefined()
  })

  it('maps chapters', () => {
    const e = mapItem({
      ...episode,
      Chapters: [{ StartPositionTicks: 0, Name: 'Prologue' }, { StartPositionTicks: 900_000_000, Name: 'OP' }, { StartPositionTicks: 1_800_000_000 }],
    })
    expect(e.chapters).toEqual([
      { startMs: 0, name: 'Prologue' },
      { startMs: 90000, name: 'OP' },
      { startMs: 180000, name: '' },
    ])
  })

  it('maps chapter images to the Chapter/{index} image', () => {
    const e = mapItem({
      ...episode,
      Chapters: [{ StartPositionTicks: 0, Name: 'A' }, { StartPositionTicks: 10_000_000, Name: 'B', ImageTag: 'tg' }],
    })
    expect(e.chapters![0].image).toBeUndefined()
    expect(e.chapters![1].image).toBe(episode.Id + '|Chapter/1|tg')
  })

  it('maps unknown types as other', () => {
    expect(mapItem({ Id: 'x', Type: 'BoxSet', Name: 'Collection' }).kind).toBe('other')
  })
})

describe('mapLatest', () => {
  it('collapses episodes to their series and removes duplicates', () => {
    const list = [
      { Id: 'e2', Type: 'Episode', Name: 'Ep 2', SeriesId: 's1', SeriesName: 'Frieren', SeriesPrimaryImageTag: 'sp' },
      { Id: 'e1', Type: 'Episode', Name: 'Ep 1', SeriesId: 's1', SeriesName: 'Frieren', SeriesPrimaryImageTag: 'sp' },
      { Id: 'm1', Type: 'Movie', Name: 'Heat', ImageTags: { Primary: 'p' } },
      { Id: 's2', Type: 'Series', Name: 'Other' },
      { Id: 's2', Type: 'Series', Name: 'Other' },
    ]
    const out = mapLatest(list)
    expect(out.map((i) => i.id)).toEqual(['s1', 'm1', 's2'])
    expect(out[0]).toMatchObject({ kind: 'series', title: 'Frieren', poster: 's1|Primary|sp' })
  })
})

describe('mapLibraries', () => {
  it('keeps video libraries and drops the rest', () => {
    const views = [
      { Id: '1', Name: 'Movies', CollectionType: 'movies' },
      { Id: '2', Name: 'Shows', CollectionType: 'tvshows' },
      { Id: '3', Name: 'Mixed', CollectionType: 'mixed' },
      { Id: '4', Name: 'Untyped' },
      { Id: '5', Name: 'Music', CollectionType: 'music' },
      { Id: '6', Name: 'Books', CollectionType: 'books' },
      { Id: '7', Name: 'Playlists', CollectionType: 'playlists' },
      { Id: '8', Name: 'Live TV', CollectionType: 'livetv' },
    ]
    expect(mapLibraries(views)).toEqual([
      { id: '1', title: 'Movies', kind: 'movies' },
      { id: '2', title: 'Shows', kind: 'series' },
      { id: '3', title: 'Mixed', kind: 'mixed' },
      { id: '4', title: 'Untyped', kind: 'mixed' },
    ])
  })
})

describe('mergeContinueWatching and orderSeasons', () => {
  it('lists resume items first and drops next-up for series already listed', () => {
    const resume = [mi('e1', 'episode', 's1'), mi('m1', 'movie')]
    const nextUp = [mi('e2', 'episode', 's1'), mi('e3', 'episode', 's2')]
    expect(mergeContinueWatching(resume, nextUp).map((i) => i.id)).toEqual(['e1', 'm1', 'e3'])
  })

  it('moves specials to the end', () => {
    const seasons = [mi('a', 'season'), mi('b', 'season'), mi('c', 'season')]
    seasons[0].seasonNumber = 0
    seasons[1].seasonNumber = 1
    seasons[2].seasonNumber = 2
    expect(orderSeasons(seasons).map((s) => s.id)).toEqual(['b', 'c', 'a'])
  })
})

describe('mapAudio and mapSubtitles', () => {
  const streams = [
    { Type: 'Video', Index: 0, Codec: 'h264' },
    { Type: 'Audio', Index: 1, Language: 'JPN', DisplayTitle: 'Japanese - AAC - Stereo', Codec: 'AAC', IsDefault: true },
    { Type: 'Subtitle', Index: 2, Language: 'eng', DisplayTitle: 'English - ASS', Codec: 'ASS', IsDefault: false, IsForced: false },
    { Type: 'Audio', Index: 3, Codec: 'ac3' },
    { Type: 'Subtitle', Index: 4, Language: 'spa', Title: 'Spanish PGS', Codec: 'hdmv_pgs_subtitle', IsForced: true },
    { Type: 'Subtitle', Index: 5, Language: 'fre', Codec: 'subrip' },
    { Type: 'Subtitle', Index: 6, Language: 'ger', Codec: 'weird', IsTextSubtitleStream: true },
    { Type: 'Subtitle', Index: 7, Language: 'ita', Codec: 'srt', IsTextSubtitleStream: false },
  ]

  it('maps audio with ordinals, lowercase language and codec', () => {
    const a = mapAudio(streams)
    expect(a).toHaveLength(2)
    expect(a[0]).toEqual({ index: 1, ordinal: 0, language: 'jpn', label: 'Japanese - AAC - Stereo', codec: 'aac', isDefault: true })
    expect(a[1]).toEqual({ index: 3, ordinal: 1, language: 'und', label: 'Audio 2', codec: 'ac3', isDefault: false })
  })

  it('maps subtitles and detects text vs image', () => {
    const s = mapSubtitles(streams)
    expect(s.map((t) => t.index)).toEqual([2, 4, 5, 6, 7])
    expect(s.map((t) => t.isText)).toEqual([true, false, true, true, false])
  })

  it('flags ass/ssa, forced and default', () => {
    const s = mapSubtitles(streams)
    expect(s.map((t) => t.isAss)).toEqual([true, false, false, false, false])
    expect(s[1]).toMatchObject({ isForced: true, label: 'Spanish PGS', language: 'spa' })
    expect(s[2].label).toBe('fre')
    expect(mapSubtitles([{ Type: 'Subtitle', Index: 9, Codec: 'ssa' }])[0]).toMatchObject({ isAss: true, language: 'und', label: 'Subtitle 1' })
  })

  it('flags hearing-impaired tracks from the flag or from SDH/CC in the title', () => {
    const t = (o: object) => mapSubtitles([Object.assign({ Type: 'Subtitle', Index: 1, Language: 'eng', Codec: 'subrip' }, o)])[0].isHearingImpaired
    expect(t({ IsHearingImpaired: true, DisplayTitle: 'English - SUBRIP' })).toBe(true)
    expect(t({ DisplayTitle: 'English [SDH] - SUBRIP' })).toBe(true)
    expect(t({ Title: 'English CC' })).toBe(true)
    expect(t({ Title: 'English (Hearing Impaired)' })).toBe(true)
    expect(t({ DisplayTitle: 'English - SUBRIP' })).toBe(false)
    expect(t({ DisplayTitle: 'English - Accent' })).toBe(false)
  })
})

describe('mapSegments', () => {
  it('maps intro and outro and ignores other types', () => {
    const out = mapSegments([
      { Type: 'Intro', StartTicks: 100_000_000, EndTicks: 900_000_000 },
      { Type: 'Recap', StartTicks: 0, EndTicks: 1000 },
      { Type: 'Outro', StartTicks: 13_000_000_000, EndTicks: 14_400_000_000 },
    ])
    expect(out).toEqual([
      { kind: 'intro', startMs: 10000, endMs: 90000 },
      { kind: 'credits', startMs: 1_300_000, endMs: 1_440_000 },
    ])
  })

  it('handles missing input', () => {
    expect(mapSegments(undefined as unknown as unknown[])).toEqual([])
  })
})

describe('toDeviceProfile', () => {
  it('lists direct play and HLS transcoding profiles from the capabilities', () => {
    const p = toDeviceProfile(caps)
    expect(p.DirectPlayProfiles).toEqual([{ Type: 'Video', Container: 'mp4,mkv', VideoCodec: 'h264,hevc', AudioCodec: 'aac,ac3' }])
    expect(p.TranscodingProfiles).toHaveLength(1)
    expect(p.TranscodingProfiles[0]).toMatchObject({
      Type: 'Video', Container: 'mp4', Protocol: 'hls', VideoCodec: 'h264', AudioCodec: 'aac', MaxAudioChannels: '6',
    })
  })

  it('limits h264 to 8 bit', () => {
    const h264 = toDeviceProfile(caps).CodecProfiles.filter((c: { Codec: string }) => c.Codec === 'h264')[0]
    expect(h264.Conditions).toContainEqual({ Condition: 'LessThanEqual', Property: 'VideoBitDepth', Value: '8', IsRequired: false })
  })

  it('caps the h264 width only when the device sets one, and only for h264 sources', () => {
    const widths = (c: DeviceCaps) => toDeviceProfile(c).CodecProfiles
      .filter((x: { Conditions: { Property: string }[] }) => x.Conditions.some((k) => k.Property === 'Width'))
    expect(widths(caps)).toHaveLength(0)
    const w = widths({ ...caps, h264MaxWidth: 1920 })
    expect(w).toHaveLength(1)
    expect(w[0]).toMatchObject({
      Codec: 'h264',
      Conditions: [{ Condition: 'LessThanEqual', Property: 'Width', Value: '1920', IsRequired: false }],
      // Jellyfin applies a Width to every transcode, so it is gated on an h264 source.
      ApplyConditions: [{ Condition: 'Equals', Property: 'IsAvc', Value: 'true', IsRequired: true }],
    })
  })

  it('asks the TV for HEVC transcodes first, with h264 as the fallback', () => {
    const p = toDeviceProfile(TIZEN_CAPS)
    expect(p.TranscodingProfiles[0].VideoCodec).toBe('hevc,h264')
    const hevc = p.CodecProfiles.filter((x: { Codec: string }) => x.Codec === 'hevc')[0]
    const ranges = hevc.Conditions.filter((k: { Property: string }) => k.Property === 'VideoRangeType')[0].Value.split('|')
    expect(ranges).toContain('HDR10')
    expect(ranges).not.toContain('DOVI')
  })

  it('caps the streaming bitrate from the caps, 200 Mbps by default', () => {
    expect(toDeviceProfile(caps).MaxStreamingBitrate).toBe(200000000)
    expect(playbackInfoBody('u1', caps, {}).MaxStreamingBitrate).toBe(200000000)
    expect(toDeviceProfile(TIZEN_CAPS).MaxStreamingBitrate).toBe(40000000)
    expect(playbackInfoBody('u1', TIZEN_CAPS, {}).MaxStreamingBitrate).toBe(40000000)
  })

  it('allows 10 bit hevc only when enabled', () => {
    const find = (c: DeviceCaps) => toDeviceProfile(c).CodecProfiles.filter((x: { Codec: string }) => x.Codec === 'hevc')[0]
    const off = find(caps)
    expect(off.Conditions).toContainEqual(expect.objectContaining({ Property: 'VideoBitDepth', Value: '8' }))
    expect(off.Conditions).toContainEqual(expect.objectContaining({ Property: 'VideoProfile', Value: 'main' }))
    const on = find({ ...caps, hevc10bit: true, videoRanges: ['SDR', 'HDR10'] })
    expect(on.Conditions).toContainEqual(expect.objectContaining({ Property: 'VideoBitDepth', Value: '10' }))
    expect(on.Conditions).toContainEqual(expect.objectContaining({ Property: 'VideoProfile', Value: 'main|main 10' }))
    expect(on.Conditions).toContainEqual(expect.objectContaining({ Property: 'VideoRangeType', Value: 'SDR|HDR10' }))
  })

  it('declares text subtitles as external', () => {
    const subs: { Format: string; Method: string }[] = toDeviceProfile(caps).SubtitleProfiles
    expect(subs.length).toBeGreaterThan(0)
    expect(subs.every((s) => s.Method === 'External')).toBe(true)
    expect(subs.map((s) => s.Format)).toEqual(expect.arrayContaining(['ass', 'srt', 'vtt']))
  })
})

describe('playbackInfoBody', () => {
  it('sends SubtitleStreamIndex -1 when nothing is burned in', () => {
    expect(playbackInfoBody('u1', caps, {}).SubtitleStreamIndex).toBe(-1)
    expect(playbackInfoBody('u1', caps, { burnSubtitleIndex: 4 }).SubtitleStreamIndex).toBe(4)
  })

  it('disables direct play with forceRemux', () => {
    expect(playbackInfoBody('u1', caps, {})).toMatchObject({ EnableDirectPlay: true, EnableDirectStream: true, UserId: 'u1' })
    expect(playbackInfoBody('u1', caps, { forceRemux: true })).toMatchObject({ EnableDirectPlay: false, EnableDirectStream: false, EnableTranscoding: true })
  })

  it('only includes AudioStreamIndex when given', () => {
    expect('AudioStreamIndex' in playbackInfoBody('u1', caps, {})).toBe(false)
    expect(playbackInfoBody('u1', caps, { audioIndex: 0 }).AudioStreamIndex).toBe(0)
    expect(playbackInfoBody('u1', caps, {}).DeviceProfile.Name).toBe('Terminal')
  })

  it('names the media source when known, so the requested tracks are kept', () => {
    expect('MediaSourceId' in playbackInfoBody('u1', caps, { audioIndex: 2 })).toBe(false)
    expect(playbackInfoBody('u1', caps, { audioIndex: 2 }, 'ms1')).toMatchObject({ MediaSourceId: 'ms1', AudioStreamIndex: 2 })
  })
})

describe('buildPlan', () => {
  const streams = [
    { Type: 'Video', Index: 0, Codec: 'h264' },
    { Type: 'Audio', Index: 1, Language: 'jpn', Codec: 'aac' },
    { Type: 'Audio', Index: 2, Language: 'eng', Codec: 'aac' },
    { Type: 'Subtitle', Index: 3, Language: 'eng', Codec: 'ass' },
  ]
  const attachments = [
    { Index: 4, FileName: 'Roboto.ttf' },
    { Index: 5, FileName: 'cover.jpg', MimeType: 'image/jpeg' },
    { Index: 6, FileName: 'noext', MimeType: 'application/x-truetype-font' },
  ]
  function info(source: Record<string, unknown>) {
    return {
      PlaySessionId: 'ps1',
      MediaSources: [{
        Id: 'ms 1', RunTimeTicks: 14_400_000_000, MediaStreams: streams, MediaAttachments: attachments,
        DefaultAudioStreamIndex: 2, DefaultSubtitleStreamIndex: 3, ...source,
      }],
    }
  }

  it('builds a direct play URL', () => {
    const plan = buildPlan('it1', info({ SupportsDirectPlay: true }), BASE, 'tok en', caps, {})
    expect(plan.method).toBe('direct')
    expect(plan.hls).toBe(false)
    expect(plan.url).toBe(BASE + '/Videos/it1/stream?static=true&mediaSourceId=ms%201&ApiKey=tok%20en')
    expect(plan).toMatchObject({
      itemId: 'it1', mediaSourceId: 'ms 1', sessionId: 'ps1', durationMs: 1_440_000,
      audioIndex: 2, defaultSubtitleIndex: 3, burnedSubtitleIndex: -1,
    })
    expect(plan.audio.map((a) => a.index)).toEqual([1, 2])
    expect(plan.subtitles.map((s) => s.index)).toEqual([3])
  })

  it('direct stream without a transcoding URL also plays direct', () => {
    const plan = buildPlan('it1', info({ SupportsDirectStream: true }), BASE, 'tok', caps, {})
    expect(plan.method).toBe('direct')
  })

  it('uses the requested audio index', () => {
    expect(buildPlan('it1', info({ SupportsDirectPlay: true }), BASE, 'tok', caps, { audioIndex: 1 }).audioIndex).toBe(1)
  })

  it('firstAudioOnly forces the first audio track on direct play', () => {
    const plan = buildPlan('it1', info({ SupportsDirectPlay: true }), BASE, 'tok', { ...caps, firstAudioOnly: true }, { audioIndex: 2 })
    expect(plan.audioIndex).toBe(1)
  })

  it('firstAudioOnly does not affect an HLS plan', () => {
    const plan = buildPlan('it1', info({ TranscodingUrl: '/videos/it1/master.m3u8?x=1' }), BASE, 'tok', { ...caps, firstAudioOnly: true }, { audioIndex: 2 })
    expect(plan.audioIndex).toBe(2)
  })

  it('builds an HLS remux plan when only audio/container reasons apply', () => {
    const url = '/videos/it1/master.m3u8?MediaSourceId=ms1&TranscodeReasons=AudioCodecNotSupported,ContainerNotSupported'
    const plan = buildPlan('it1', info({ SupportsDirectPlay: false, TranscodingUrl: url }), BASE, 'tok', caps, {})
    expect(plan).toMatchObject({ hls: true, method: 'remux', url: BASE + url })
  })

  it('is a remux when there is no reason list at all', () => {
    const plan = buildPlan('it1', info({ TranscodingUrl: '/videos/it1/master.m3u8?a=b' }), BASE, 'tok', caps, {})
    expect(plan.method).toBe('remux')
  })

  it('is a transcode for Video* or Subtitle* reasons', () => {
    const video = buildPlan('it1', info({ TranscodingUrl: '/m.m3u8?TranscodeReasons=VideoCodecNotSupported' }), BASE, 'tok', caps, {})
    const sub = buildPlan('it1', info({ TranscodingUrl: '/m.m3u8?x=1&TranscodeReasons=AudioCodecNotSupported%2CSubtitleCodecNotSupported' }), BASE, 'tok', caps, {})
    expect(video.method).toBe('transcode')
    expect(sub.method).toBe('transcode')
  })

  it('forceRemux skips direct play even when the server allows it', () => {
    const plan = buildPlan('it1', info({ SupportsDirectPlay: true, TranscodingUrl: '/m.m3u8?a=b' }), BASE, 'tok', caps, { forceRemux: true })
    expect(plan.hls).toBe(true)
  })

  it('builds font attachment URLs from file names and mime types', () => {
    const plan = buildPlan('it1', info({ SupportsDirectPlay: true }), BASE, 'tok', caps, {})
    expect(plan.fontUrls).toEqual([
      BASE + '/Videos/it1/ms 1/Attachments/4?ApiKey=tok',
      BASE + '/Videos/it1/ms 1/Attachments/6?ApiKey=tok',
    ])
  })

  it('records the burned-in subtitle', () => {
    const plan = buildPlan('it1', info({ TranscodingUrl: '/m.m3u8?a=b' }), BASE, 'tok', caps, { burnSubtitleIndex: 3 })
    expect(plan.burnedSubtitleIndex).toBe(3)
  })

  it('throws when there is no media source', () => {
    expect(() => buildPlan('it1', { MediaSources: [] }, BASE, 'tok', caps, {})).toThrow(/Nothing to play/)
    expect(() => buildPlan('it1', { ErrorCode: 'NoCompatibleStream' }, BASE, 'tok', caps, {})).toThrow(/NoCompatibleStream/)
  })

  it('throws when nothing is playable', () => {
    expect(() => buildPlan('it1', info({ SupportsDirectPlay: false }), BASE, 'tok', caps, {})).toThrow(/cannot play/)
    expect(() => buildPlan('it1', info({ SupportsDirectPlay: true }), BASE, 'tok', caps, { forceRemux: true })).toThrow(/cannot play/)
  })
})

describe('mapItem extras', () => {
  it('maps logo, people, trailers, ids and last played', () => {
    const m = mapItem({
      Id: 'm1', Type: 'Movie', Name: 'Heat', ImageTags: { Logo: 'l1' },
      People: [
        { Id: 'p1', Name: 'Al', Type: 'Actor', Role: 'Vincent', PrimaryImageTag: 'pt' },
        { Id: 'p2', Name: 'Michael', Type: 'Director' },
        { Id: 'p3', Name: 'Someone', Type: 'Producer' },
      ],
      ProviderIds: { Imdb: 'tt0113277', Tmdb: '949', Empty: '' },
      RemoteTrailers: [{ Url: 'https://youtu.be/dQw4w9WgXcQ', Name: 'Trailer' }, { Name: 'no url' }],
      LocalTrailerCount: 2, CanDelete: true, Studios: [{ Name: 'Warner' }], Taglines: ['A tagline'],
      UserData: { LastPlayedDate: '2026-01-02T03:04:05.0000000Z', Played: true },
    })
    expect(m.logo).toBe('m1|Logo|l1')
    expect(m.people).toEqual([
      { id: 'p1', name: 'Al', kind: 'actor', role: 'Vincent', image: 'p1|Primary|pt' },
      { id: 'p2', name: 'Michael', kind: 'director' },
      { id: 'p3', name: 'Someone', kind: 'other' },
    ])
    expect(m.providerIds).toEqual({ imdb: 'tt0113277', tmdb: '949' })
    expect(m.remoteTrailers).toEqual([{ name: 'Trailer', url: 'https://youtu.be/dQw4w9WgXcQ' }])
    expect(m.localTrailerCount).toBe(2)
    expect(m.canDelete).toBe(true)
    expect(m.studios).toEqual(['Warner'])
    expect(m.tagline).toBe('A tagline')
    expect(m.lastPlayedAt).toBe('2026-01-02T03:04:05.0000000Z')
  })

  it('uses the series logo for an episode and leaves absent fields out', () => {
    const m = mapItem({ Id: 'e1', Type: 'Episode', Name: 'Pilot', SeriesId: 's1', ParentLogoItemId: 's1', ParentLogoImageTag: 'lt' })
    expect(m.logo).toBe('s1|Logo|lt')
    expect(m.people).toBeUndefined()
    expect(m.canDelete).toBeUndefined()
    expect(m.lastPlayedAt).toBeUndefined()
  })
})

describe('mapVideoFile', () => {
  const dvSource = {
    Container: 'mkv', Bitrate: 25971722, SupportsDirectPlay: true, SupportsDirectStream: true,
    MediaStreams: [
      { Type: 'Video', Codec: 'hevc', Profile: 'Main 10', BitDepth: 10, Level: 150, Width: 3840, VideoRange: 'HDR', VideoRangeType: 'DOVI' },
      { Type: 'Audio', Codec: 'eac3' },
    ],
  }

  it('reads the video stream of an item or a media source', () => {
    const want = { container: 'mkv', codec: 'hevc', profile: 'Main 10', bitDepth: 10, level: 150, width: 3840, rangeType: 'DOVI', bitrate: 25971722 }
    expect(mapVideoFile(dvSource)).toEqual(want)
    expect(mapVideoFile({ Id: 'e4', MediaSources: [dvSource] })).toEqual(want)
    expect(mapItem({ Id: 'm1', Type: 'Movie', Name: 'M', MediaSources: [dvSource] }).video).toEqual(want)
  })

  it('is undefined for a file the server has not probed', () => {
    expect(mapVideoFile({ Container: 'mkv', MediaStreams: [] })).toBeUndefined()
    expect(mapItem({ Id: 's1', Type: 'Series', Name: 'S' }).video).toBeUndefined()
  })

  it('refuses a direct-play offer for Dolby Vision without a fallback on the TV', () => {
    expect(directPlayBlocked({ MediaSources: [dvSource] }, TIZEN_CAPS)).toBe(true)
    expect(directPlayBlocked({ MediaSources: [{ ...dvSource, SupportsDirectPlay: false, SupportsDirectStream: false }] }, TIZEN_CAPS)).toBe(false)
    const hdr10 = { ...dvSource, MediaStreams: [{ ...dvSource.MediaStreams[0], VideoRangeType: 'HDR10' }] }
    expect(directPlayBlocked({ MediaSources: [hdr10] }, TIZEN_CAPS)).toBe(false)
    // Other differences are left to the server's own judgement.
    const av1 = { ...dvSource, MediaStreams: [{ Type: 'Video', Codec: 'av1', Width: 3840 }] }
    expect(directPlayBlocked({ MediaSources: [av1] }, TIZEN_CAPS)).toBe(false)
  })
})
