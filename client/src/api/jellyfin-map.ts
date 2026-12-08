// Pure translation between Jellyfin's wire format and Terminal's types. No network in here,
// so all of it is unit tested against recorded responses.

import type {
  AudioTrack, Chapter, DeviceCaps, ImageRef, Library, MediaItem, Person, PlaybackPlan, PlaybackRequest,
  Segment, SubtitleTrack, VideoFile,
} from './types'
import { playability } from './playable'
import { H264_MAX_LEVEL, H264_PROFILES } from './profile'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Dto = any

const TICKS_PER_MS = 10000

export function ticksToMs(ticks: number | undefined | null): number {
  return ticks ? Math.round(ticks / TICKS_PER_MS) : 0
}

export function msToTicks(ms: number): number {
  return Math.max(0, Math.round(ms)) * TICKS_PER_MS
}

function img(id: string | undefined, type: string, tag: string | undefined): ImageRef | undefined {
  return id && tag ? id + '|' + type + '|' + tag : undefined
}

function first(list: string[] | undefined): string | undefined {
  return list && list.length ? list[0] : undefined
}

export function mapPeople(list: Dto[]): Person[] {
  const out: Person[] = []
  for (const p of list) {
    if (!p || !p.Id || !p.Name) continue
    const t: string = p.Type
    const person: Person = {
      id: p.Id,
      name: p.Name,
      kind: t === 'Actor' || t === 'GuestStar' ? 'actor' : t === 'Director' ? 'director' : t === 'Writer' ? 'writer' : 'other',
    }
    if (p.Role) person.role = p.Role
    const image = img(p.Id, 'Primary', p.PrimaryImageTag)
    if (image) person.image = image
    out.push(person)
  }
  return out
}

export function mapItem(d: Dto): MediaItem {
  const type: string = d.Type
  const tags = d.ImageTags || {}
  const kind =
    type === 'Movie' ? 'movie'
    : type === 'Series' ? 'series'
    : type === 'Season' ? 'season'
    : type === 'Episode' ? 'episode'
    : 'other'

  const item: MediaItem = { id: d.Id, kind, title: d.Name || '' }
  if (d.ProductionYear) item.year = d.ProductionYear
  if (d.Overview) item.overview = d.Overview
  if (d.RunTimeTicks) item.durationMs = ticksToMs(d.RunTimeTicks)
  if (d.CommunityRating) item.rating = d.CommunityRating
  if (d.OfficialRating) item.officialRating = d.OfficialRating
  if (d.Genres && d.Genres.length) item.genres = d.Genres
  if (d.ProductionLocations && d.ProductionLocations.length) item.countries = d.ProductionLocations

  const parentBackdrop = img(d.ParentBackdropItemId, 'Backdrop', first(d.ParentBackdropImageTags))
  const ownBackdrop = img(d.Id, 'Backdrop', first(d.BackdropImageTags))

  if (kind === 'episode') {
    item.seriesId = d.SeriesId
    item.seriesTitle = d.SeriesName
    item.seasonId = d.SeasonId
    if (d.ParentIndexNumber != null) item.seasonNumber = d.ParentIndexNumber
    if (d.IndexNumber != null) item.episodeNumber = d.IndexNumber
    item.poster = img(d.SeriesId, 'Primary', d.SeriesPrimaryImageTag)
    item.thumb = img(d.Id, 'Primary', tags.Primary)
      || img(d.ParentThumbItemId, 'Thumb', d.ParentThumbImageTag)
      || parentBackdrop
    item.backdrop = parentBackdrop
  } else if (kind === 'season') {
    item.seriesId = d.SeriesId
    item.seriesTitle = d.SeriesName
    if (d.IndexNumber != null) item.seasonNumber = d.IndexNumber
    item.poster = img(d.Id, 'Primary', tags.Primary) || img(d.SeriesId, 'Primary', d.SeriesPrimaryImageTag)
    item.backdrop = parentBackdrop
  } else {
    item.poster = img(d.Id, 'Primary', tags.Primary)
    item.thumb = img(d.Id, 'Thumb', tags.Thumb) || ownBackdrop
    item.backdrop = ownBackdrop
  }

  const logo = img(d.Id, 'Logo', tags.Logo) || img(d.ParentLogoItemId, 'Logo', d.ParentLogoImageTag)
  if (logo) item.logo = logo
  if (d.People && d.People.length) item.people = mapPeople(d.People)
  if (d.ProviderIds) {
    const ids: Record<string, string> = {}
    let any = false
    for (const k of Object.keys(d.ProviderIds)) {
      if (d.ProviderIds[k]) { ids[k.toLowerCase()] = String(d.ProviderIds[k]); any = true }
    }
    if (any) item.providerIds = ids
  }
  if (d.RemoteTrailers && d.RemoteTrailers.length) {
    const list = d.RemoteTrailers.filter((t: Dto) => t && t.Url).map((t: Dto) => ({ name: t.Name || '', url: t.Url }))
    if (list.length) item.remoteTrailers = list
  }
  if (d.LocalTrailerCount) item.localTrailerCount = d.LocalTrailerCount
  if (d.CanDelete != null) item.canDelete = !!d.CanDelete
  if (d.Studios && d.Studios.length) item.studios = d.Studios.map((x: Dto) => x.Name).filter((n: string) => !!n)
  const tagline = first(d.Taglines)
  if (tagline) item.tagline = tagline
  const video = mapVideoFile(d)
  if (video) item.video = video

  const ud = d.UserData
  if (ud) {
    if (ud.LastPlayedDate) item.lastPlayedAt = ud.LastPlayedDate
    if (ud.Played) item.played = true
    if (ud.UnplayedItemCount != null) item.unplayedCount = ud.UnplayedItemCount
    if (ud.PlaybackPositionTicks) {
      item.positionMs = ticksToMs(ud.PlaybackPositionTicks)
      if (ud.PlayedPercentage) item.progress = ud.PlayedPercentage / 100
      else if (item.durationMs) item.progress = item.positionMs / item.durationMs
    }
  }

  if (d.Chapters && d.Chapters.length) {
    item.chapters = d.Chapters.map((c: Dto, i: number) => {
      const ch: Chapter = { startMs: ticksToMs(c.StartPositionTicks), name: c.Name || '' }
      // Jellyfin serves chapter stills at /Items/{id}/Images/Chapter/{index}; imageUrl builds it.
      const image = img(d.Id, 'Chapter/' + i, c.ImageTag)
      if (image) ch.image = image
      return ch
    })
  }
  return item
}

/**
 * The "latest" list mixes series with single new episodes. Terminal shows the series either
 * way, once.
 */
export function mapLatest(list: Dto[]): MediaItem[] {
  const out: MediaItem[] = []
  const seen: { [id: string]: boolean } = {}
  for (const d of list) {
    let item: MediaItem
    if (d.Type === 'Episode' && d.SeriesId) {
      item = { id: d.SeriesId, kind: 'series', title: d.SeriesName || d.Name || '' }
      item.poster = img(d.SeriesId, 'Primary', d.SeriesPrimaryImageTag)
    } else {
      item = mapItem(d)
    }
    if (!seen[item.id]) {
      seen[item.id] = true
      out.push(item)
    }
  }
  return out
}

/** Only video libraries. Music, books, playlists and live TV are out of scope. */
export function mapLibraries(views: Dto[]): Library[] {
  const out: Library[] = []
  for (const v of views) {
    const t: string | undefined = v.CollectionType
    if (t === 'movies') out.push({ id: v.Id, title: v.Name, kind: 'movies' })
    else if (t === 'tvshows') out.push({ id: v.Id, title: v.Name, kind: 'series' })
    else if (!t || t === 'mixed' || t === 'homevideos') out.push({ id: v.Id, title: v.Name, kind: 'mixed' })
  }
  return out
}

/** Resume items first, then next-up episodes of series that are not already listed. */
export function mergeContinueWatching(resume: MediaItem[], nextUp: MediaItem[]): MediaItem[] {
  const seen: { [seriesOrId: string]: boolean } = {}
  const out: MediaItem[] = []
  for (const it of resume.concat(nextUp)) {
    const key = it.seriesId || it.id
    if (seen[key]) continue
    seen[key] = true
    out.push(it)
  }
  return out
}

/** Seasons in order, with specials (season 0) moved to the end. */
export function orderSeasons(seasons: MediaItem[]): MediaItem[] {
  const regular = seasons.filter((s) => s.seasonNumber !== 0)
  const specials = seasons.filter((s) => s.seasonNumber === 0)
  return regular.concat(specials)
}

const TEXT_SUBS = ['ass', 'ssa', 'srt', 'subrip', 'vtt', 'webvtt', 'mov_text', 'text', 'smi', 'sami', 'ttml', 'microdvd']

export function mapAudio(streams: Dto[]): AudioTrack[] {
  const out: AudioTrack[] = []
  for (const s of streams) {
    if (s.Type !== 'Audio') continue
    out.push({
      index: s.Index,
      ordinal: out.length,
      language: (s.Language || 'und').toLowerCase(),
      label: s.DisplayTitle || s.Title || s.Language || 'Audio ' + (out.length + 1),
      codec: (s.Codec || '').toLowerCase(),
      isDefault: !!s.IsDefault,
    })
  }
  return out
}

/**
 * The video stream of an item (with MediaStreams or MediaSources in its fields) or of a media
 * source. Undefined when the server has not probed the file yet.
 */
export function mapVideoFile(d: Dto): VideoFile | undefined {
  if (!d) return undefined
  const src: Dto = d.MediaSources && d.MediaSources.length ? d.MediaSources[0] : d
  const streams: Dto[] = src.MediaStreams || d.MediaStreams || []
  let v: Dto = null
  for (const s of streams) if (s && s.Type === 'Video') { v = s; break }
  if (!v || !v.Codec) return undefined
  const f: VideoFile = { codec: String(v.Codec).toLowerCase() }
  const container = src.Container || d.Container
  if (container) f.container = String(container).toLowerCase()
  if (v.Profile) f.profile = v.Profile
  if (v.BitDepth != null) f.bitDepth = v.BitDepth
  if (v.Level != null && v.Level > 0) f.level = v.Level
  if (v.Width) f.width = v.Width
  if (v.VideoRangeType) f.rangeType = v.VideoRangeType
  const bitrate = src.Bitrate || v.BitRate
  if (bitrate) f.bitrate = bitrate
  return f
}

/**
 * True when the server offers a raw-file play that `caps` says the device cannot show (a range
 * outside caps.videoRanges, e.g. Dolby Vision without a fallback), so the caller should ask
 * again with direct play off. Only the range is checked; the rest is left to the server.
 */
export function directPlayBlocked(info: Dto, caps: DeviceCaps): boolean {
  const src = info && info.MediaSources && info.MediaSources[0]
  if (!src || !(src.SupportsDirectPlay || src.SupportsDirectStream)) return false
  const file = mapVideoFile(src)
  if (!file) return false
  const p = playability(file, caps)
  return !p.ok && p.issue === 'range'
}

/** Files rarely set the hearing-impaired flag; the title usually says SDH or CC. */
const HEARING_LABEL = /\b(SDH|CC)\b|hearing/i

export function mapSubtitles(streams: Dto[]): SubtitleTrack[] {
  const out: SubtitleTrack[] = []
  for (const s of streams) {
    if (s.Type !== 'Subtitle') continue
    const codec = (s.Codec || '').toLowerCase()
    const isText = s.IsTextSubtitleStream != null ? !!s.IsTextSubtitleStream : TEXT_SUBS.indexOf(codec) >= 0
    out.push({
      index: s.Index,
      language: (s.Language || 'und').toLowerCase(),
      label: s.DisplayTitle || s.Title || s.Language || 'Subtitle ' + (out.length + 1),
      codec,
      isText,
      isAss: codec === 'ass' || codec === 'ssa',
      isForced: !!s.IsForced,
      isHearingImpaired: !!s.IsHearingImpaired || HEARING_LABEL.test((s.DisplayTitle || '') + ' ' + (s.Title || '')),
      isDefault: !!s.IsDefault,
    })
  }
  return out
}

export function mapSegments(items: Dto[]): Segment[] {
  const out: Segment[] = []
  for (const s of items || []) {
    const kind = s.Type === 'Intro' ? 'intro' : s.Type === 'Outro' ? 'credits' : null
    if (kind) out.push({ kind, startMs: ticksToMs(s.StartTicks), endMs: ticksToMs(s.EndTicks) })
  }
  return out
}

type Cond = [string, string, string]

function codecProfile(codec: string, conditions: Cond[], applyWhen?: Cond[]): Dto {
  const conds = (list: Cond[], required: boolean) =>
    list.map((c) => ({ Condition: c[0], Property: c[1], Value: c[2], IsRequired: required }))
  const p: Dto = { Type: 'Video', Codec: codec, Conditions: conds(conditions, false) }
  if (applyWhen) p.ApplyConditions = conds(applyWhen, true)
  return p
}

const DEFAULT_MAX_BITRATE = 200000000

function maxBitrate(caps: DeviceCaps): number {
  return caps.maxStreamingBitrate || DEFAULT_MAX_BITRATE
}

/** Describes the device to Jellyfin so it only converts what the device cannot play. */
export function toDeviceProfile(caps: DeviceCaps): Dto {
  const codecProfiles: Dto[] = [
    codecProfile('h264', [
      ['EqualsAny', 'VideoProfile', H264_PROFILES.join('|')],
      ['LessThanEqual', 'VideoBitDepth', '8'],
      ['LessThanEqual', 'VideoLevel', String(H264_MAX_LEVEL)],
    ]),
    codecProfile('hevc', [
      ['EqualsAny', 'VideoProfile', caps.hevc10bit ? 'main|main 10' : 'main'],
      ['LessThanEqual', 'VideoBitDepth', caps.hevc10bit ? '10' : '8'],
      ['EqualsAny', 'VideoRangeType', caps.videoRanges.join('|')],
    ]),
  ]
  if (caps.h264MaxWidth) {
    // A Width condition becomes MaxWidth on any transcode whose codec list names the profile's
    // codec, whatever the source and whatever codec is then encoded (Jellyfin 12.4 has no
    // per-codec width). Gated on the source being h264 (IsAvc is only set on h264 streams), so a
    // 4K HEVC or Dolby Vision source still transcodes to 4K HEVC, while a 4K h264 file is not
    // played as it is and its transcode is scaled to the cap.
    codecProfiles.push(codecProfile('h264', [['LessThanEqual', 'Width', String(caps.h264MaxWidth)]], [['Equals', 'IsAvc', 'true']]))
  }
  // Text subtitles are always drawn by the app, so the server never has to burn them in.
  const subtitleProfiles = ['ass', 'ssa', 'srt', 'subrip', 'vtt', 'webvtt', 'mov_text', 'text']
    .map((f) => ({ Format: f, Method: 'External' }))

  return {
    Name: 'Terminal',
    MaxStreamingBitrate: maxBitrate(caps),
    MaxStaticBitrate: 200000000,
    MusicStreamingTranscodingBitrate: 384000,
    DirectPlayProfiles: [{
      Type: 'Video',
      Container: caps.containers.join(','),
      VideoCodec: caps.videoCodecs.join(','),
      AudioCodec: caps.audioCodecs.join(','),
    }],
    TranscodingProfiles: [{
      Type: 'Video',
      Container: 'mp4',
      Protocol: 'hls',
      Context: 'Streaming',
      VideoCodec: caps.hlsVideoCodecs.join(','),
      AudioCodec: caps.hlsAudioCodecs.join(','),
      MaxAudioChannels: String(caps.maxAudioChannels),
      MinSegments: 1,
      BreakOnNonKeyFrames: true,
    }],
    ContainerProfiles: [],
    CodecProfiles: codecProfiles,
    SubtitleProfiles: subtitleProfiles,
  }
}

/**
 * `mediaSourceId` should be passed whenever it is known: without it Jellyfin (seen in 12.4)
 * replaces the requested audio/subtitle indices with the user's remembered selection.
 */
export function playbackInfoBody(userId: string, caps: DeviceCaps, req: PlaybackRequest, mediaSourceId?: string): Dto {
  const body: Dto = {
    UserId: userId,
    DeviceProfile: toDeviceProfile(caps),
    MaxStreamingBitrate: maxBitrate(caps),
    // -1 means "none": without it Jellyfin burns in the file's default subtitle.
    SubtitleStreamIndex: req.burnSubtitleIndex != null ? req.burnSubtitleIndex : -1,
    EnableDirectPlay: !req.forceRemux,
    EnableDirectStream: !req.forceRemux,
    EnableTranscoding: true,
    AllowVideoStreamCopy: true,
    AllowAudioStreamCopy: true,
    AutoOpenLiveStream: false,
  }
  if (req.audioIndex != null) body.AudioStreamIndex = req.audioIndex
  if (mediaSourceId) body.MediaSourceId = mediaSourceId
  return body
}

/** Reasons in a Jellyfin stream URL that mean the picture itself is being re-encoded. */
function reencodesVideo(transcodingUrl: string): boolean {
  const m = /[?&]TranscodeReasons=([^&]*)/i.exec(transcodingUrl)
  if (!m) return false
  const reasons = decodeURIComponent(m[1]).toLowerCase().split(',')
  for (const r of reasons) {
    if (r.indexOf('video') === 0 || r.indexOf('subtitle') === 0 || r.indexOf('containerbitrate') === 0
      || r.indexOf('refframes') === 0 || r.indexOf('anamorphic') === 0 || r.indexOf('interlaced') === 0) {
      return true
    }
  }
  return false
}

const FONT_FILE = /\.(ttf|otf|ttc|woff2?)$/i

export function buildPlan(
  itemId: string, info: Dto, baseUrl: string, token: string, caps: DeviceCaps, req: PlaybackRequest,
): PlaybackPlan {
  const src = info.MediaSources && info.MediaSources[0]
  if (!src) throw new Error(info.ErrorCode ? 'Cannot play this item: ' + info.ErrorCode : 'Nothing to play for this item')

  const streams: Dto[] = src.MediaStreams || []
  const audio = mapAudio(streams)
  const subtitles = mapSubtitles(streams)
  const key = 'ApiKey=' + encodeURIComponent(token)

  let audioIndex = req.audioIndex != null ? req.audioIndex
    : src.DefaultAudioStreamIndex != null ? src.DefaultAudioStreamIndex
    : audio.length ? audio[0].index : -1

  const canDirect = !req.forceRemux && (src.SupportsDirectPlay || (src.SupportsDirectStream && !src.TranscodingUrl))
  let url: string
  let hls = false
  let method: PlaybackPlan['method']
  if (canDirect) {
    url = baseUrl + '/Videos/' + itemId + '/stream?static=true&mediaSourceId=' + encodeURIComponent(src.Id) + '&' + key
    method = 'direct'
    // A browser plays the first audio track of a raw file and offers no way to switch.
    if (caps.firstAudioOnly && audio.length) audioIndex = audio[0].index
  } else if (src.TranscodingUrl) {
    url = baseUrl + src.TranscodingUrl
    hls = true
    method = reencodesVideo(src.TranscodingUrl) ? 'transcode' : 'remux'
  } else {
    throw new Error('This device cannot play this file and the server cannot convert it')
  }

  const fontUrls: string[] = []
  for (const a of src.MediaAttachments || []) {
    const isFont = (a.MimeType && /font|truetype|opentype/i.test(a.MimeType)) || (a.FileName && FONT_FILE.test(a.FileName))
    if (isFont) fontUrls.push(baseUrl + '/Videos/' + itemId + '/' + src.Id + '/Attachments/' + a.Index + '?' + key)
  }

  return {
    itemId,
    mediaSourceId: src.Id,
    sessionId: info.PlaySessionId || '',
    url,
    hls,
    method,
    durationMs: ticksToMs(src.RunTimeTicks),
    audio,
    subtitles,
    audioIndex,
    defaultSubtitleIndex: src.DefaultSubtitleStreamIndex != null ? src.DefaultSubtitleStreamIndex : -1,
    burnedSubtitleIndex: req.burnSubtitleIndex != null ? req.burnSubtitleIndex : -1,
    fontUrls,
  }
}
