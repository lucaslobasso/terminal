// Terminal's own media API. The UI and the player only ever see these types; a backend
// (Jellyfin today, Terminal's own server later) is one implementation of MediaApi.

export type ItemKind = 'movie' | 'series' | 'season' | 'episode' | 'other'

/** Opaque image reference; turn it into a URL with MediaApi.imageUrl. */
export type ImageRef = string

export interface Chapter {
  startMs: number
  name: string
  /** Still from the chapter, when the server has extracted one; a URL via MediaApi.imageUrl. */
  image?: ImageRef
}

export type PersonKind = 'actor' | 'director' | 'writer' | 'other'

export interface Person {
  id: string
  name: string
  /** Character played, or job title. */
  role?: string
  kind: PersonKind
  /** Portrait; turn it into a URL with MediaApi.imageUrl. */
  image?: ImageRef
}

export interface RemoteTrailer {
  name: string
  url: string
}

/** A Continue Watching entry the user hid (id of a movie, episode or series). */
export interface HiddenEntry {
  itemId: string
  /** ISO timestamp. */
  hiddenAt: string
}

export interface MediaItem {
  id: string
  kind: ItemKind
  title: string
  year?: number
  overview?: string
  durationMs?: number
  rating?: number
  officialRating?: string
  genres?: string[]
  /** Production countries, e.g. ['Japan'] (used to tell anime). */
  countries?: string[]
  seriesId?: string
  seriesTitle?: string
  seasonId?: string
  seasonNumber?: number
  episodeNumber?: number
  /** 2:3 artwork. For an episode this is the series poster. */
  poster?: ImageRef
  /** 16:9 artwork. */
  thumb?: ImageRef
  backdrop?: ImageRef
  /** Transparent title logo. For an episode this is the series logo. */
  logo?: ImageRef
  /** Detail-only (from item()): cast and crew. */
  people?: Person[]
  /** Detail-only: external ids, e.g. { imdb: 'tt0113277', tmdb: '949' } (keys lower-cased). */
  providerIds?: Record<string, string>
  /** Detail-only: trailer links (usually YouTube). */
  remoteTrailers?: RemoteTrailer[]
  /** Detail-only: number of trailers stored with the media. */
  localTrailerCount?: number
  /** Detail-only: whether the signed-in user may delete the item from the media server. */
  canDelete?: boolean
  /** ISO timestamp of the last time this user played the item. */
  lastPlayedAt?: string
  studios?: string[]
  tagline?: string
  /** Resume point, if the item was left half-watched. */
  positionMs?: number
  /** 0..1 */
  progress?: number
  played?: boolean
  unplayedCount?: number
  chapters?: Chapter[]
  /** Detail-only (movies from item(), episodes from seriesFiles()): the file's video stream. */
  video?: VideoFile
}

/** The video stream of a file, for telling whether a device plays it as it is (api/playable.ts). */
export interface VideoFile {
  /** e.g. 'mkv', or a list such as 'mov,mp4,m4a'. */
  container?: string
  /** Lower-case codec name, e.g. 'hevc', 'h264', 'av1'. */
  codec: string
  /** e.g. 'Main 10', 'High'. */
  profile?: string
  bitDepth?: number
  /** h264 level times ten (51 = 5.1); HEVC levels are not compared. */
  level?: number
  width?: number
  /** Dynamic range in the names DeviceCaps.videoRanges uses: 'SDR', 'HDR10', 'DOVI', ... */
  rangeType?: string
  /** Whole file, bits/s. */
  bitrate?: number
}

/** A profile on the media server (for picking whose watch history counts). */
export interface UserSummary {
  id: string
  name: string
}

export interface Library {
  id: string
  title: string
  kind: 'movies' | 'series' | 'mixed'
}

export interface Page<T> {
  items: T[]
  total: number
}

export interface HomeData {
  continueWatching: MediaItem[]
  libraries: Library[]
  latest: { library: Library; items: MediaItem[] }[]
}

export type SortKey = 'name' | 'added' | 'released' | 'rating'

export interface AudioTrack {
  index: number
  /** Position among the file's audio tracks, starting at 0. */
  ordinal: number
  language: string
  label: string
  codec: string
  isDefault: boolean
}

export interface SubtitleTrack {
  index: number
  language: string
  label: string
  codec: string
  /** Text tracks are drawn by the app; image tracks have to be burned into the video. */
  isText: boolean
  isAss: boolean
  isForced: boolean
  /** SDH / CC: dialogue plus sound descriptions for the hearing impaired. */
  isHearingImpaired: boolean
  isDefault: boolean
}

export type PlayMethod = 'direct' | 'remux' | 'transcode'

export interface PlaybackPlan {
  itemId: string
  mediaSourceId: string
  sessionId: string
  url: string
  hls: boolean
  method: PlayMethod
  durationMs: number
  audio: AudioTrack[]
  subtitles: SubtitleTrack[]
  /** Audio track the stream will play. */
  audioIndex: number
  /** Track the backend picks by default, -1 for none. */
  defaultSubtitleIndex: number
  /** Subtitle burned into the video by the backend, -1 for none. */
  burnedSubtitleIndex: number
  /** Font files embedded in the media, for styled subtitles. */
  fontUrls: string[]
}

export interface PlaybackRequest {
  audioIndex?: number
  /** Only for image subtitles, which need burning in. */
  burnSubtitleIndex?: number
  /** Never hand out the raw file (used when the device must not pick the audio itself). */
  forceRemux?: boolean
}

export interface PlaybackState {
  positionMs: number
  paused: boolean
}

export type SegmentKind = 'intro' | 'credits'

export interface Segment {
  kind: SegmentKind
  startMs: number
  endMs: number
}

/** What a device can play, in backend-neutral terms. See api/profile.ts. */
export interface DeviceCaps {
  containers: string[]
  videoCodecs: string[]
  audioCodecs: string[]
  /** Audio codecs the device accepts inside an HLS stream. */
  hlsAudioCodecs: string[]
  /** Video codecs that may be copied into an HLS stream. */
  hlsVideoCodecs: string[]
  hevc10bit: boolean
  /** Dynamic range formats the screen shows correctly, e.g. SDR, HDR10, HLG. */
  videoRanges: string[]
  maxAudioChannels: number
  /**
   * Widest h264 picture the device accepts. Also caps the size of the transcode of an h264
   * source (a 4K HEVC source still transcodes at full size when HEVC is the first HLS codec).
   */
  h264MaxWidth?: number
  /** Highest stream bitrate (bits/s) the device should get; a file above it is re-encoded. Default 200 Mbps. */
  maxStreamingBitrate?: number
  /** True when the player can only play the first audio track of a raw file. */
  firstAudioOnly: boolean
}

export interface MediaApi {
  readonly userName: string
  readonly userId: string
  /** The signed-in user's picture (the nav avatar); a missing picture falls back to initials. */
  readonly userImageUrl?: string
  imageUrl(ref: ImageRef, width: number): string
  /**
   * `hidden` is the user's hidden Continue Watching list (from Extras.hidden()); entries it
   * covers are dropped from `continueWatching` (see filterHidden in api/hidden.ts).
   */
  home(hidden?: HiddenEntry[]): Promise<HomeData>
  /** The movie and TV libraries, for the navigation (also part of home()). */
  libraries(): Promise<Library[]>
  libraryItems(libraryId: string, start: number, limit: number, sort: SortKey): Promise<Page<MediaItem>>
  item(id: string): Promise<MediaItem>
  seasons(seriesId: string): Promise<MediaItem[]>
  episodes(seriesId: string, seasonId: string, start: number, limit: number): Promise<Page<MediaItem>>
  /** Every episode of a series with only id, numbers and `video` filled (for the TV-playable flag). */
  seriesFiles(seriesId: string): Promise<MediaItem[]>
  /** The episode to watch next in a series, or null. */
  nextUp(seriesId: string): Promise<MediaItem | null>
  /** The episode that follows the given one, or null. */
  episodeAfter(episode: MediaItem): Promise<MediaItem | null>
  search(query: string): Promise<MediaItem[]>
  /**
   * The library movie or show with these TMDB/TVDB ids (the title narrows the lookup), or null
   * when it is not there (yet).
   */
  findByProviderIds(kind: 'movie' | 'series', ids: { tmdb?: number | null; tvdb?: number | null }, title: string): Promise<MediaItem | null>
  /** Items like this one. */
  similar(id: string, limit?: number): Promise<MediaItem[]>
  /** Trailers stored with the media (playable like any item). */
  localTrailers(id: string): Promise<MediaItem[]>
  /** Forgets the resume point (leaves the played flag alone). */
  resetProgress(id: string): Promise<void>
  setPlayed(id: string, played: boolean): Promise<void>
  /** Profiles on the server: all of them for an administrator, else the public ones. */
  users(): Promise<UserSummary[]>
  /** The library an item belongs to, or null. */
  libraryOf(itemId: string): Promise<string | null>
  /** Intro and credits ranges the backend already knows about. */
  segments(itemId: string): Promise<Segment[]>
  playback(itemId: string, caps: DeviceCaps, req: PlaybackRequest): Promise<PlaybackPlan>
  /** URL of a text subtitle track. `ass` returns the original styled file. */
  subtitleUrl(plan: PlaybackPlan, track: SubtitleTrack, format: 'ass' | 'json'): string
  reportStart(plan: PlaybackPlan, state: PlaybackState): Promise<void>
  reportProgress(plan: PlaybackPlan, state: PlaybackState): Promise<void>
  reportStop(plan: PlaybackPlan, state: PlaybackState): Promise<void>
}
