// Jellyfin backend for MediaApi. Needs Jellyfin 10.10 or newer.

import {
  buildPlan, mapItem, mapLatest, mapLibraries, mapSegments, mergeContinueWatching, msToTicks,
  orderSeasons, playbackInfoBody, directPlayBlocked,
} from './jellyfin-map'
import { filterHidden } from './hidden'
import { pickByIds } from './provider-match'
import type { ProviderIds } from './provider-match'
import type {
  DeviceCaps, HiddenEntry, HomeData, ImageRef, Library, MediaApi, MediaItem, Page, PlaybackPlan, PlaybackRequest,
  PlaybackState, Segment, SortKey, SubtitleTrack, UserSummary,
} from './types'

/* eslint-disable @typescript-eslint/no-explicit-any */
type Dto = any

export interface ClientInfo {
  device: string
  deviceId: string
  version: string
}

export interface Session {
  serverUrl: string
  token: string
  userId: string
  userName: string
}

export interface PublicUser {
  id: string
  name: string
  hasPassword: boolean
}

const TIMEOUT_MS = 15000

export class HttpError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

function authHeader(c: ClientInfo, token?: string): string {
  const clean = (s: string) => s.replace(/["\\,]/g, ' ')
  let h = 'MediaBrowser Client="Terminal", Device="' + clean(c.device) + '", DeviceId="' + clean(c.deviceId)
    + '", Version="' + clean(c.version) + '"'
  if (token) h += ', Token="' + token + '"'
  return h
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('The server did not answer in time')), ms)
    p.then((v) => { clearTimeout(t); resolve(v) }, (e) => { clearTimeout(t); reject(e) })
  })
}

async function request(
  base: string, client: ClientInfo, token: string | undefined, method: string, path: string, body?: unknown,
): Promise<Dto> {
  const headers: { [k: string]: string } = { Authorization: authHeader(client, token), Accept: 'application/json' }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  let res: Response
  try {
    res = await withTimeout(fetch(base + path, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    }), TIMEOUT_MS)
  } catch (e) {
    throw new Error(e instanceof Error && /time/.test(e.message) ? e.message : 'Cannot reach the server')
  }
  if (!res.ok) {
    const msg = res.status === 401 ? 'Signed out by the server' : 'Server error ' + res.status
    throw new HttpError(res.status, msg)
  }
  if (res.status === 204) return null
  const text = await res.text()
  return text ? JSON.parse(text) : null
}

// ---- signing in --------------------------------------------------------------------

export async function serverName(base: string, client: ClientInfo): Promise<string> {
  const info = await request(base, client, undefined, 'GET', '/System/Info/Public')
  if (!info || !info.Id) throw new Error('Not a Jellyfin server')
  return info.ServerName || 'Jellyfin'
}

export async function publicUsers(base: string, client: ClientInfo): Promise<PublicUser[]> {
  const list: Dto[] = (await request(base, client, undefined, 'GET', '/Users/Public')) || []
  // Newer Jellyfin (seen in 12.4) reports HasPassword=true for every user here, so it is only a hint:
  // Connect tries an empty password first either way.
  return list.map((u) => ({ id: u.Id, name: u.Name, hasPassword: !!u.HasPassword }))
}

function toSession(base: string, r: Dto): Session {
  return { serverUrl: base, token: r.AccessToken, userId: r.User.Id, userName: r.User.Name }
}

export class WrongPasswordError extends Error {
  constructor() {
    super('Wrong name or password')
  }
}

export async function login(base: string, client: ClientInfo, name: string, password: string): Promise<Session> {
  try {
    const r = await request(base, client, undefined, 'POST', '/Users/AuthenticateByName', { Username: name, Pw: password })
    return toSession(base, r)
  } catch (e) {
    if (e instanceof HttpError && (e.status === 401 || e.status === 403)) throw new WrongPasswordError()
    throw e
  }
}

export interface QuickConnect {
  code: string
  secret: string
}

/** Starts a Quick Connect sign-in. Returns null when the server has it switched off. */
export async function quickConnectStart(base: string, client: ClientInfo): Promise<QuickConnect | null> {
  try {
    const r = await request(base, client, undefined, 'POST', '/QuickConnect/Initiate')
    return r && r.Code ? { code: r.Code, secret: r.Secret } : null
  } catch (e) {
    return null
  }
}

/** Resolves to a session once the code was approved, or null while still waiting. */
export async function quickConnectPoll(base: string, client: ClientInfo, qc: QuickConnect): Promise<Session | null> {
  const r = await request(base, client, undefined, 'GET', '/QuickConnect/Connect?secret=' + encodeURIComponent(qc.secret))
  if (!r || !r.Authenticated) return null
  const auth = await request(base, client, undefined, 'POST', '/Users/AuthenticateWithQuickConnect', { Secret: qc.secret })
  return toSession(base, auth)
}

// ---- the adapter -------------------------------------------------------------------

const LIST_FIELDS = 'PrimaryImageAspectRatio,ProviderIds'
/** What Search needs on top: ids to match against requests, and what tells anime. */
const SEARCH_FIELDS = ',Genres,ProductionLocations'
/** Extra data only the detail screen needs. */
const DETAIL_FIELDS = 'People,ProviderIds,RemoteTrailers,LocalTrailerCount,CanDelete,Studios,Taglines,MediaSources'
const IMAGES = 'enableImageTypes=Primary,Backdrop,Thumb&imageTypeLimit=1'

const SORT: { [k in SortKey]: string } = {
  name: 'sortBy=SortName&sortOrder=Ascending',
  added: 'sortBy=DateCreated,SortName&sortOrder=Descending',
  released: 'sortBy=PremiereDate,ProductionYear,SortName&sortOrder=Descending',
  // Jellyfin's community rating (from TMDB for most libraries); unrated titles sort last.
  rating: 'sortBy=CommunityRating,SortName&sortOrder=Descending',
}

export class JellyfinAdapter implements MediaApi {
  private s: Session
  private c: ClientInfo
  /** Called when the server rejects the token, so the app can go back to sign-in. */
  onSignedOut: () => void = () => undefined

  constructor(session: Session, client: ClientInfo) {
    this.s = session
    this.c = client
  }

  get userName(): string {
    return this.s.userName
  }

  get userId(): string {
    return this.s.userId
  }

  /** Jellyfin answers 404 when the user has no picture; the nav then shows the initials. */
  get userImageUrl(): string {
    return this.s.serverUrl + '/Users/' + encodeURIComponent(this.s.userId) + '/Images/Primary?height=96&quality=90'
  }

  private async call(method: string, path: string, body?: unknown): Promise<Dto> {
    try {
      return await request(this.s.serverUrl, this.c, this.s.token, method, path, body)
    } catch (e) {
      if (e instanceof HttpError && e.status === 401) this.onSignedOut()
      throw e
    }
  }

  /** The last stop report; reads wait for it so they see the saved resume point. */
  private stopping: Promise<void> = Promise.resolve()

  private async get(path: string): Promise<Dto> {
    await this.stopping
    return this.call('GET', path)
  }

  private get uid(): string {
    return 'userId=' + this.s.userId
  }

  imageUrl(ref: ImageRef, width: number): string {
    const p = ref.split('|')
    return this.s.serverUrl + '/Items/' + p[0] + '/Images/' + p[1]
      + '?fillWidth=' + Math.round(width) + '&quality=80&format=Webp&tag=' + p[2]
  }

  async libraries(): Promise<Library[]> {
    const views = await this.get('/UserViews?' + this.uid)
    return mapLibraries(views.Items || [])
  }

  async home(hidden?: HiddenEntry[]): Promise<HomeData> {
    const u = this.uid
    const [views, resume, nextUp] = await Promise.all([
      this.get('/UserViews?' + u),
      this.get('/UserItems/Resume?' + u + '&limit=12&mediaTypes=Video&fields=' + LIST_FIELDS + '&' + IMAGES),
      this.get('/Shows/NextUp?' + u + '&limit=12&enableResumable=false&fields=' + LIST_FIELDS + '&' + IMAGES),
    ])
    const libraries = mapLibraries(views.Items || [])
    const latestLists: Dto[][] = await Promise.all(libraries.map((lib) =>
      this.get('/Items/Latest?' + u + '&parentId=' + lib.id + '&limit=16&fields=' + LIST_FIELDS + '&' + IMAGES)
        .catch(() => [])))
    return {
      continueWatching: filterHidden(
        mergeContinueWatching((resume.Items || []).map(mapItem), (nextUp.Items || []).map(mapItem)), hidden || []),
      libraries,
      latest: libraries
        .map((library, i) => ({ library, items: mapLatest(latestLists[i] || []) }))
        .filter((l) => l.items.length > 0),
    }
  }

  async libraryItems(libraryId: string, start: number, limit: number, sort: SortKey): Promise<Page<MediaItem>> {
    const r = await this.get('/Items?' + this.uid + '&parentId=' + libraryId
      + '&recursive=true&includeItemTypes=Movie,Series&' + SORT[sort]
      + '&startIndex=' + start + '&limit=' + limit
      + '&fields=' + LIST_FIELDS + SEARCH_FIELDS + '&enableImageTypes=Primary&imageTypeLimit=1')
    return { items: (r.Items || []).map(mapItem), total: r.TotalRecordCount || 0 }
  }

  async item(id: string): Promise<MediaItem> {
    return mapItem(await this.get('/Items/' + id + '?' + this.uid + '&fields=' + DETAIL_FIELDS))
  }

  async seasons(seriesId: string): Promise<MediaItem[]> {
    const r = await this.get('/Shows/' + seriesId + '/Seasons?' + this.uid + '&fields=' + LIST_FIELDS)
    return orderSeasons((r.Items || []).map(mapItem))
  }

  async episodes(seriesId: string, seasonId: string, start: number, limit: number): Promise<Page<MediaItem>> {
    const r = await this.get('/Shows/' + seriesId + '/Episodes?' + this.uid + '&seasonId=' + seasonId
      + '&startIndex=' + start + '&limit=' + limit + '&fields=Overview&' + IMAGES)
    return { items: (r.Items || []).map(mapItem), total: r.TotalRecordCount || 0 }
  }

  async seriesFiles(seriesId: string): Promise<MediaItem[]> {
    const r = await this.get('/Shows/' + seriesId + '/Episodes?' + this.uid + '&fields=MediaSources&enableImages=false&enableUserData=false')
    return (r.Items || []).map(mapItem)
  }

  async nextUp(seriesId: string): Promise<MediaItem | null> {
    const r = await this.get('/Shows/NextUp?' + this.uid + '&seriesId=' + seriesId + '&limit=1&fields=' + LIST_FIELDS + '&' + IMAGES)
    if (r.Items && r.Items.length) return mapItem(r.Items[0])
    // Nothing watched yet: start at the first episode of the first regular season.
    const seasons = await this.seasons(seriesId)
    if (!seasons.length) return null
    const page = await this.episodes(seriesId, seasons[0].id, 0, 1)
    return page.items.length ? page.items[0] : null
  }

  async episodeAfter(episode: MediaItem): Promise<MediaItem | null> {
    if (!episode.seriesId) return null
    const r = await this.get('/Shows/' + episode.seriesId + '/Episodes?' + this.uid
      + '&adjacentTo=' + episode.id + '&fields=' + LIST_FIELDS + '&' + IMAGES)
    const items: Dto[] = r.Items || []
    for (let i = 0; i < items.length - 1; i++) {
      if (items[i].Id === episode.id) return mapItem(items[i + 1])
    }
    return null
  }

  async search(query: string): Promise<MediaItem[]> {
    const r = await this.get('/Items?' + this.uid + '&searchTerm=' + encodeURIComponent(query)
      + '&recursive=true&includeItemTypes=Movie,Series&limit=40&fields=' + LIST_FIELDS + SEARCH_FIELDS
      + '&enableImageTypes=Primary&imageTypeLimit=1')
    return (r.Items || []).map(mapItem)
  }

  async findByProviderIds(kind: 'movie' | 'series', ids: ProviderIds, title: string): Promise<MediaItem | null> {
    const r = await this.get('/Items?' + this.uid + '&searchTerm=' + encodeURIComponent(title)
      + '&recursive=true&includeItemTypes=' + (kind === 'movie' ? 'Movie' : 'Series') + '&limit=40&fields=' + LIST_FIELDS
      + SEARCH_FIELDS + '&enableImageTypes=Primary&imageTypeLimit=1')
    return pickByIds((r.Items || []).map(mapItem), kind, ids)
  }

  async similar(id: string, limit = 16): Promise<MediaItem[]> {
    const r = await this.get('/Items/' + id + '/Similar?' + this.uid + '&limit=' + limit
      + '&fields=' + LIST_FIELDS + '&enableImageTypes=Primary&imageTypeLimit=1')
    return ((r && r.Items) || []).map(mapItem)
  }

  async localTrailers(id: string): Promise<MediaItem[]> {
    const list: Dto[] = (await this.get('/Items/' + id + '/LocalTrailers?' + this.uid)) || []
    return list.map(mapItem)
  }

  async resetProgress(id: string): Promise<void> {
    // UpdateUserItemDataDto: only the fields present are changed.
    await this.call('POST', '/UserItems/' + id + '/UserData?' + this.uid, { PlaybackPositionTicks: 0 })
  }

  async setPlayed(id: string, played: boolean): Promise<void> {
    await this.call(played ? 'POST' : 'DELETE', '/UserPlayedItems/' + id + '?' + this.uid)
  }

  async users(): Promise<UserSummary[]> {
    let list: Dto[]
    try {
      // The full list needs an administrator; everyone else sees the public profiles.
      list = (await this.get('/Users')) || []
    } catch (e) {
      list = (await this.get('/Users/Public')) || []
    }
    return list.filter((u) => u && u.Id).map((u) => ({ id: u.Id, name: u.Name || '' }))
  }

  async libraryOf(itemId: string): Promise<string | null> {
    try {
      const list: Dto[] = (await this.get('/Items/' + itemId + '/Ancestors?' + this.uid)) || []
      for (const a of list) if (a.Type === 'CollectionFolder') return a.Id
    } catch (e) {
      // Preferences simply fall back to the defaults.
    }
    return null
  }

  async segments(itemId: string): Promise<Segment[]> {
    try {
      const r = await this.get('/MediaSegments/' + itemId + '?includeSegmentTypes=Intro&includeSegmentTypes=Outro')
      return mapSegments(r && r.Items)
    } catch (e) {
      return []
    }
  }

  /** Media source of each item played so far, so later requests can name it. */
  private sources: { [itemId: string]: string } = {}

  async playback(itemId: string, caps: DeviceCaps, req: PlaybackRequest): Promise<PlaybackPlan> {
    const ask = (r: PlaybackRequest) => this.call('POST', '/Items/' + itemId + '/PlaybackInfo?' + this.uid,
      playbackInfoBody(this.s.userId, caps, r, this.sources[itemId]))
    let info = await ask(req)
    // Belt and braces: the profile already rules these out, but a raw Dolby Vision-only file
    // must never reach a TV that cannot show it, so a direct-play offer for one is refused.
    if (!req.forceRemux && directPlayBlocked(info, caps)) info = await ask({ ...req, forceRemux: true })
    const plan = buildPlan(itemId, info, this.s.serverUrl, this.s.token, caps, req)
    this.sources[itemId] = plan.mediaSourceId
    return plan
  }

  subtitleUrl(plan: PlaybackPlan, track: SubtitleTrack, format: 'ass' | 'json'): string {
    const ext = format === 'ass' ? (track.codec === 'ssa' ? 'ssa' : 'ass') : 'js'
    return this.s.serverUrl + '/Videos/' + plan.itemId + '/' + plan.mediaSourceId + '/Subtitles/' + track.index
      + '/0/Stream.' + ext + '?ApiKey=' + encodeURIComponent(this.s.token)
  }

  private report(path: string, plan: PlaybackPlan, state: PlaybackState): Promise<void> {
    return this.call('POST', path, {
      ItemId: plan.itemId,
      MediaSourceId: plan.mediaSourceId,
      PlaySessionId: plan.sessionId,
      PositionTicks: msToTicks(state.positionMs),
      IsPaused: state.paused,
      CanSeek: true,
      AudioStreamIndex: plan.audioIndex,
      PlayMethod: plan.method === 'direct' ? 'DirectPlay' : plan.method === 'remux' ? 'DirectStream' : 'Transcode',
    }).then(() => undefined, () => undefined)
  }

  reportStart(plan: PlaybackPlan, state: PlaybackState): Promise<void> {
    return this.report('/Sessions/Playing', plan, state)
  }

  reportProgress(plan: PlaybackPlan, state: PlaybackState): Promise<void> {
    return this.report('/Sessions/Playing/Progress', plan, state)
  }

  reportStop(plan: PlaybackPlan, state: PlaybackState): Promise<void> {
    this.stopping = this.report('/Sessions/Playing/Stopped', plan, state)
    return this.stopping
  }
}
