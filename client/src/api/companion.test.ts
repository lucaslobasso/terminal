import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { DiscoverItem } from './companion'
import {
  CompanionError, CompanionExtras, LocalExtras, discoverFromWire, failureText, lookupFromWire, probeCompanion, requestBody, resolveJellyfinUrl,
  servicesFromWire, titleInfoFromWire, watchlistFromWire,
} from './companion'

describe('resolveJellyfinUrl', () => {
  it('keeps a full address as it is, minus trailing slashes', () => {
    expect(resolveJellyfinUrl('http://192.168.1.10:7335', 'http://192.168.1.10:8096/')).toBe('http://192.168.1.10:8096')
  })

  it('puts a port-only address on the host the companion was reached on', () => {
    expect(resolveJellyfinUrl('http://192.168.0.5:7335', ':8096')).toBe('http://192.168.0.5:8096')
    expect(resolveJellyfinUrl('http://nas.local:7335', ':8096')).toBe('http://nas.local:8096')
    expect(resolveJellyfinUrl('https://media.example.com', ':8920')).toBe('https://media.example.com:8920')
    expect(resolveJellyfinUrl('http://localhost:5173/some/path', ':8096')).toBe('http://localhost:8096')
  })

  it('handles IPv6 hosts', () => {
    expect(resolveJellyfinUrl('http://[fe80::1]:7335', ':8096')).toBe('http://[fe80::1]:8096')
  })

  it('gives up on empty values or a base it cannot read', () => {
    expect(resolveJellyfinUrl('http://x:7335', '')).toBeNull()
    expect(resolveJellyfinUrl('not a url', ':8096')).toBeNull()
  })
})

describe('LocalExtras', () => {
  const store: { [k: string]: string } = {}
  const g = globalThis as unknown as { localStorage?: unknown }

  beforeEach(() => {
    for (const k of Object.keys(store)) delete store[k]
    g.localStorage = {
      getItem: (k: string) => (k in store ? store[k] : null),
      setItem: (k: string, v: string) => { store[k] = v },
      removeItem: (k: string) => { delete store[k] },
    }
  })
  afterEach(() => { delete g.localStorage })

  it('reports no capabilities', async () => {
    expect(await new LocalExtras().capabilities()).toEqual({
      delete: false, trailers: false, recaps: false, autoRemove: false, request: false, trending: false, isAdmin: false, transcode: false, letterboxd: false,
    })
  })

  it('stores hidden entries on the device', async () => {
    const x = new LocalExtras()
    expect(await x.hidden()).toEqual([])
    await x.hide('a')
    await x.hide('b')
    await x.hide('a')
    const list = await x.hidden()
    expect(list.map((h) => h.itemId).sort()).toEqual(['a', 'b'])
    expect(isNaN(Date.parse(list[0].hiddenAt))).toBe(false)
    await x.unhide('a')
    expect((await new LocalExtras().hidden()).map((h) => h.itemId)).toEqual(['b'])
  })

  it('does not support server features', async () => {
    const x = new LocalExtras()
    expect(await x.keep()).toEqual([])
    expect(await x.trailers()).toEqual({ local: 0, remote: [] })
    expect(await x.recaps()).toEqual([])
    await expect(x.deleteItem()).rejects.toThrow(/Terminal server/)
    await expect(x.setKeep()).rejects.toThrow(/Terminal server/)
    await expect(x.refreshLibrary()).rejects.toThrow(/Terminal server/)
    await expect(x.libraryScan()).rejects.toThrow(/Terminal server/)
  })
})

describe('probeCompanion', () => {
  const g = globalThis as unknown as { fetch?: unknown }
  const saved = g.fetch
  const answer = (body: unknown) => {
    g.fetch = () => Promise.resolve({ ok: true, json: () => Promise.resolve(body) })
  }
  afterEach(() => { g.fetch = saved })

  it('accepts a Terminal server', async () => {
    answer({ terminal: true, reel: true, version: '0.1.0', jellyfinUrl: 'http://10.0.0.2:8096' })
    expect(await probeCompanion('http://10.0.0.2:7335')).toBe('http://10.0.0.2:8096')
  })

  it('still accepts a server from before the rename (only `reel`)', async () => {
    answer({ reel: true, version: '0.1.0', jellyfinUrl: ':8096' })
    expect(await probeCompanion('http://10.0.0.2:7335')).toBe('http://10.0.0.2:8096')
  })

  it('rejects anything else', async () => {
    answer({ version: '10.9', jellyfinUrl: 'http://x' })
    expect(await probeCompanion('http://10.0.0.2:7335')).toBe(null)
  })
})

describe('CompanionExtras', () => {
  const g = globalThis as unknown as { fetch?: unknown }
  const realFetch = g.fetch
  afterEach(() => { g.fetch = realFetch })
  const reply = (status: number, body: unknown) => {
    g.fetch = async () => ({ ok: status < 400, status, json: async () => body })
  }

  it('maps the request and trending capabilities', async () => {
    reply(200, { delete: true, request: true, trending: 1, isAdmin: true })
    const c = await new CompanionExtras('http://x', 't').capabilities()
    expect(c.request).toBe(true)
    expect(c.trending).toBe(true)
    expect(c.trailers).toBe(false)
  })

  it('shows the server message on a 409', async () => {
    reply(409, { error: 'Already in Radarr' })
    const item = { kind: 'movie' as const, title: 'A', year: null, overview: null, posterUrl: null, tmdbId: 1, tvdbId: null, state: 'none' as const, anime: false, progress: null, streamingOn: [], letterboxdRating: null, tmdbRating: null }
    const err = await new CompanionExtras('http://x', 't').request(item).catch((e) => e)
    expect(err).toBeInstanceOf(CompanionError)
    expect(err.message).toBe('Already in Radarr')
  })

  it('keeps the fixed text for other failures', async () => {
    reply(403, { error: 'admin only' })
    const err = await new CompanionExtras('http://x', 't').requestOptions().catch((e) => e)
    expect(err.message).toBe('Only an administrator can do that')
  })
  const movie = { kind: 'movie' as const, title: 'A', year: null, overview: null, posterUrl: null, tmdbId: 7, tvdbId: null, state: 'none' as const, anime: false, progress: null, streamingOn: [], letterboxdRating: null, tmdbRating: null }
  const show = Object.assign({}, movie, { kind: 'series' as const, tmdbId: 8, tvdbId: 9 })
  const spy = (status: number, body: unknown) => {
    const calls: { url: string; method?: string; body?: string }[] = []
    g.fetch = async (url: string, init?: { method?: string; body?: string }) => {
      calls.push({ url, method: init && init.method, body: init && init.body })
      return { ok: status < 400, status, json: async () => body }
    }
    return calls
  }

  it('reads downloads with progress and defaults the missing parts', async () => {
    reply(200, { items: [{ kind: 'movie', title: 'A', tmdbId: 7, state: 'downloading', anime: true, progress: { status: 'downloading', percent: 40, etaSeconds: 90 } }, { kind: 'movie', title: 'B', state: 'none' }] })
    const list = await new CompanionExtras('http://x', 't').downloads()
    expect(list[0].anime).toBe(true)
    expect(list[0].progress).toEqual({ status: 'downloading', percent: 40, etaSeconds: 90, sizeBytes: null, leftBytes: null, message: null, episodes: null })
    expect(list[1].progress).toBe(null)
    expect(list[1].anime).toBe(false)
  })

  it('builds the detail and recap URLs from the ids that exist', async () => {
    const calls = spy(200, { backdropUrl: 'https://i/b.jpg', cast: [{ name: 'N', character: null, photoUrl: null }], trailers: [{ name: 'T', youtubeId: 'abc' }] })
    const x = new CompanionExtras('http://x', 't')
    const d = await x.discoverDetail(show)
    expect(calls[0].url).toBe('http://x/api/discover/detail?kind=series&tmdbId=8&tvdbId=9')
    expect(d.title).toBe('A')
    expect(d.cast.length).toBe(1)
    expect(d.trailers[0].youtubeId).toBe('abc')
    expect(d.genres).toEqual([])
    await x.discoverDetail(movie)
    expect(calls[1].url).toBe('http://x/api/discover/detail?kind=movie&tmdbId=7')
    await x.discoverRecaps(show, 2)
    expect(calls[2].url).toBe('http://x/api/discover/recaps?tmdbId=8&tvdbId=9&season=2')
    await x.discoverRecaps(movie)
    expect(calls[3].url).toBe('http://x/api/discover/recaps?tmdbId=7')
  })

  it('asks for anime trending with kind=anime', async () => {
    const calls = spy(200, { items: [] })
    await new CompanionExtras('http://x', 't').trending('anime')
    expect(calls[0].url).toBe('http://x/api/discover/trending?kind=anime')
  })

  it('posts the cancel with the ids', async () => {
    const calls = spy(200, { title: 'A', message: 'Cancelled A' })
    const r = await new CompanionExtras('http://x', 't').cancelRequest(show)
    expect(calls[0].method).toBe('POST')
    expect(calls[0].url).toBe('http://x/api/request/cancel')
    expect(JSON.parse(calls[0].body as string)).toEqual({ kind: 'series', tmdbId: 8, tvdbId: 9 })
    expect(r.message).toBe('Cancelled A')
  })

  it('shows the server text on a cancel 409 and on a discover 404', async () => {
    reply(409, { error: 'Already has files, delete it from the library' })
    const x = new CompanionExtras('http://x', 't')
    expect((await x.cancelRequest(movie).catch((e) => e)).message).toBe('Already has files, delete it from the library')
    reply(404, { error: 'No such title' })
    expect((await x.cancelRequest(movie).catch((e) => e)).message).toBe('No such title')
    expect((await x.discoverDetail(movie).catch((e) => e)).message).toBe('No such title')
    expect((await x.downloads().catch((e) => e)).message).toBe('No such title')
  })

  it('shows the server text when a delete is refused with 404', async () => {
    reply(404, { error: 'Not in Sonarr, so Terminal cannot delete it' })
    const err = await new CompanionExtras('http://x', 't').deleteItem('ep1', 'item').catch((e) => e)
    expect(err.message).toBe('Not in Sonarr, so Terminal cannot delete it')
  })

  it('keeps the fixed 404 text elsewhere, and LocalExtras throws for the new calls', async () => {
    reply(404, { error: 'whatever' })
    expect((await new CompanionExtras('http://x', 't').requestOptions().catch((e) => e)).message).toBe('Not found on the Terminal server')
    const l = new LocalExtras()
    await expect(l.downloads()).rejects.toThrow(/Terminal server/)
    await expect(l.discoverDetail()).rejects.toThrow(/Terminal server/)
    await expect(l.discoverRecaps()).rejects.toThrow(/Terminal server/)
    await expect(l.cancelRequest()).rejects.toThrow(/Terminal server/)
  })
})

describe('streaming and rating fields', () => {
  it('defaults them when an older server does not send them', () => {
    const d = discoverFromWire({ kind: 'movie', title: 'A', state: 'none' })
    expect(d.streamingOn).toEqual([])
    expect(d.letterboxdRating).toBeNull()
    const w = watchlistFromWire({ items: [{ kind: 'movie', title: 'A', state: 'none' }] })[0]
    expect(w.streamingOn).toEqual([])
    expect(w.letterboxdRating).toBeNull()
  })

  it('reads streamingOn and the Letterboxd rating, dropping junk', () => {
    const d = discoverFromWire({ kind: 'movie', title: 'A', streamingOn: ['Netflix', '', 3, 'Max'], letterboxdRating: 3.84 })
    expect(d.streamingOn).toEqual(['Netflix', 'Max'])
    expect(d.letterboxdRating).toBe(3.84)
    expect(discoverFromWire({ title: 'B', letterboxdRating: 0 }).letterboxdRating).toBeNull()
    expect(discoverFromWire({ title: 'B' }).tmdbRating).toBeNull()
    expect(discoverFromWire({ title: 'B', tmdbRating: 7.4 }).tmdbRating).toBe(7.4)
    expect(watchlistFromWire({ items: [{ title: 'W', tmdbRating: 6.2 }] })[0].tmdbRating).toBe(6.2)
    expect(discoverFromWire({ title: 'B', streamingOn: 'Netflix' }).streamingOn).toEqual([])
    const w = watchlistFromWire({ items: [{ title: 'W', letterboxdRating: 4.1, streamingOn: ['Netflix'] }] })[0]
    expect(w.letterboxdRating).toBe(4.1)
    expect(w.streamingOn).toEqual(['Netflix'])
  })

  it('reads the TMDB rating of a detail and tolerates its absence', async () => {
    const g = globalThis as unknown as { fetch?: unknown }
    const real = g.fetch
    try {
      g.fetch = async () => ({ ok: true, status: 200, json: async () => ({ title: 'A', rating: 6, tmdbRating: 7.4, streamingOn: ['Netflix'], letterboxdRating: 3.5 }) })
      const item = { kind: 'movie' as const, title: 'A', year: null, overview: null, posterUrl: null, tmdbId: 1, tvdbId: null, state: 'none' as const, anime: false, progress: null, streamingOn: [], letterboxdRating: null, tmdbRating: null }
      const d = await new CompanionExtras('http://x', 't').discoverDetail(item)
      expect(d.tmdbRating).toBe(7.4)
      expect(d.streamingOn).toEqual(['Netflix'])
      expect(d.letterboxdRating).toBe(3.5)
      g.fetch = async () => ({ ok: true, status: 200, json: async () => ({ title: 'A', rating: 6 }) })
      const old = await new CompanionExtras('http://x', 't').discoverDetail(item)
      expect(old.tmdbRating).toBeNull()
      expect(old.streamingOn).toEqual([])
    } finally {
      g.fetch = real
    }
  })

  it('parses the service catalogue, lookup answers and title info', () => {
    expect(servicesFromWire([{ id: 8, name: 'Netflix', logoUrl: 'https://l/n.png' }, { id: 'x', name: 'Bad' }, { id: 9, name: 'NoLogo', logoUrl: 'http://x' }, null]))
      .toEqual([{ id: 8, name: 'Netflix', logoUrl: 'https://l/n.png' }, { id: 9, name: 'NoLogo', logoUrl: null }])
    expect(servicesFromWire({})).toEqual([])
    expect(lookupFromWire([{ kind: 'movie', tmdbId: 5, letterboxdRating: 3.2, tmdbRating: 7.43, streamingOn: ['Netflix'] }, { kind: 'show', tmdbId: 6 }, { kind: 'series', tmdbId: 7 }]))
      .toEqual([{ kind: 'movie', tmdbId: 5, letterboxdRating: 3.2, tmdbRating: 7.43, streamingOn: ['Netflix'] }, { kind: 'series', tmdbId: 7, letterboxdRating: null, tmdbRating: null, streamingOn: [] }])
    expect(titleInfoFromWire(null)).toEqual({ providers: [], tmdbRating: null, letterboxdRating: null, letterboxdUri: null, streamingOn: [], originalLanguage: null })
    expect(titleInfoFromWire({ providers: [{ id: 8, name: 'Netflix', kind: 'stream' }], tmdbRating: 7.4, letterboxdRating: 3.8, letterboxdUri: 'https://boxd.it/x', streamingOn: ['Netflix'], originalLanguage: 'ja' }))
      .toEqual({ providers: [{ id: 8, name: 'Netflix', logoUrl: null, kind: 'stream' }], tmdbRating: 7.4, letterboxdRating: 3.8, letterboxdUri: 'https://boxd.it/x', streamingOn: ['Netflix'], originalLanguage: 'ja' })
  })

  it('posts the lookup and reads the title info over the wire', async () => {
    const g = globalThis as unknown as { fetch?: unknown }
    const real = g.fetch
    const calls: { url: string; method?: string; body?: string }[] = []
    try {
      g.fetch = async (url: string, init?: { method?: string; body?: string }) => {
        calls.push({ url, method: init && init.method, body: init && init.body })
        return { ok: true, status: 200, json: async () => (url.indexOf('/api/titles/lookup') > 0 ? [{ kind: 'movie', tmdbId: 5, letterboxdRating: 3.2, streamingOn: [] }] : { tmdbRating: 7 }) }
      }
      const c = new CompanionExtras('http://x', 't')
      expect(await c.titleLookup([])).toEqual([])
      expect(calls).toHaveLength(0)
      const r = await c.titleLookup([{ kind: 'movie', tmdbId: 5 }])
      expect(r[0].letterboxdRating).toBe(3.2)
      expect(calls[0].url).toBe('http://x/api/titles/lookup')
      expect(calls[0].method).toBe('POST')
      expect(JSON.parse(calls[0].body as string)).toEqual({ items: [{ kind: 'movie', tmdbId: 5 }] })
      expect((await c.titleInfo('series', 9)).tmdbRating).toBe(7)
      expect(calls[1].url).toBe('http://x/api/titles/series/9')
    } finally {
      g.fetch = real
    }
  })

  it('reads and saves the streamingServices setting', async () => {
    const g = globalThis as unknown as { fetch?: unknown }
    const real = g.fetch
    try {
      g.fetch = async () => ({ ok: true, status: 200, json: async () => ({ autoRemoveDays: 7, streamingServices: [8, 'x', 337] }) })
      expect((await new CompanionExtras('http://x', 't').settings()).streamingServices).toEqual([8, 337])
      g.fetch = async () => ({ ok: true, status: 200, json: async () => ({ autoRemoveDays: 7 }) })
      expect((await new CompanionExtras('http://x', 't').settings()).streamingServices).toEqual([])
    } finally {
      g.fetch = real
    }
  })

  it('has no lookup without a companion', async () => {
    const l = new LocalExtras()
    expect(await l.titleLookup()).toEqual([])
    await expect(l.titleInfo()).rejects.toThrow(/Terminal server/)
    await expect(l.streamingServices()).rejects.toThrow(/Terminal server/)
  })
})

describe('requestBody', () => {
  const series = { kind: 'series', title: 'S', tmdbId: 5, tvdbId: 9 } as DiscoverItem
  const movie = { kind: 'movie', title: 'M', tmdbId: 7, tvdbId: null } as DiscoverItem

  it('sends no season fields without a choice', () => {
    expect(requestBody(series)).toEqual({ kind: 'series', tmdbId: 5, tvdbId: 9 })
  })

  it('sends the monitor of each choice', () => {
    for (const m of ['all', 'first', 'latest'] as const) {
      expect(requestBody(series, { monitor: m })).toEqual({ kind: 'series', tmdbId: 5, tvdbId: 9, monitor: m })
    }
    expect(requestBody(series, { monitor: 'pick', seasons: [1, 3] })).toEqual({ kind: 'series', tmdbId: 5, tvdbId: 9, monitor: 'pick', seasons: [1, 3] })
  })

  it('ignores the choice for a movie', () => {
    expect(requestBody(movie, { monitor: 'latest' })).toEqual({ kind: 'movie', tmdbId: 7 })
  })
})

describe('deleting through the companion', () => {
  const g = globalThis as unknown as { fetch?: unknown }
  const realFetch = g.fetch
  afterEach(() => { g.fetch = realFetch })
  const spy = (status: number, body: unknown) => {
    const calls: { url: string; init: { method?: string; headers?: { [k: string]: string }; body?: unknown; credentials?: string } }[] = []
    g.fetch = async (url: string, init: { method?: string; headers?: { [k: string]: string }; body?: unknown }) => {
      calls.push({ url, init })
      return { ok: status < 400, status, json: async () => body }
    }
    return calls
  }

  it('posts with no body, the Jellyfin token header and the scope in the query', async () => {
    const calls = spy(200, { deleted: 3, message: 'Deleted 3 episode file(s) from X' })
    const r = await new CompanionExtras('http://tv:7335', 'jf-token').deleteItem('abc 1', 'season')
    expect(r).toEqual({ deleted: 3, message: 'Deleted 3 episode file(s) from X' })
    expect(calls.length).toBe(1)
    expect(calls[0].url).toBe('http://tv:7335/api/delete/abc%201?scope=season')
    expect(calls[0].init.method).toBe('POST')
    // No body and so no Content-Type: the preflight only asks for the token (and device key) headers.
    expect(calls[0].init.body).toBeUndefined()
    expect(calls[0].init.headers!['Content-Type']).toBeUndefined()
    expect(calls[0].init.headers!['X-Terminal-Token']).toBe('jf-token')
  })

  it('shows why on a 404 (not in Sonarr)', async () => {
    spy(404, { error: 'Agatha All Along is not in Sonarr, so Terminal cannot delete it.' })
    const err = await new CompanionExtras('http://x', 't').deleteItem('a', 'series').catch((e) => e)
    expect(err).toBeInstanceOf(CompanionError)
    expect(err.status).toBe(404)
    expect(err.message).toBe('Agatha All Along is not in Sonarr, so Terminal cannot delete it.')
  })

  it('says what a 401 means instead of a bare status', async () => {
    spy(401, { error: 'Sign in to Terminal' })
    const err = await new CompanionExtras('http://x', 't').deleteItem('a', 'item').catch((e) => e)
    expect(err.status).toBe(401)
    expect(err.message).toBe('The Terminal server refused the request: sign in again')
  })
})

describe('library scan through the companion', () => {
  const g = globalThis as unknown as { fetch?: unknown }
  const realFetch = g.fetch
  afterEach(() => { g.fetch = realFetch })
  const spy = (status: number, body: unknown) => {
    const calls: { url: string; init: { method?: string; body?: unknown } }[] = []
    g.fetch = async (url: string, init: { method?: string; body?: unknown }) => {
      calls.push({ url, init })
      return { ok: status < 400, status, json: async () => body }
    }
    return calls
  }

  it('starts a scan with a bodiless POST', async () => {
    const calls = spy(200, { running: true, progress: 0 })
    expect(await new CompanionExtras('http://tv:7335', 't').refreshLibrary()).toEqual({ running: true, progress: 0 })
    expect(calls[0].url).toBe('http://tv:7335/api/library/refresh')
    expect(calls[0].init.method).toBe('POST')
    expect(calls[0].init.body).toBeUndefined()
  })

  it('reads the progress, null included, clamped to 0-100', async () => {
    const calls = spy(200, { running: true, progress: 42.5 })
    expect(await new CompanionExtras('http://x', 't').libraryScan()).toEqual({ running: true, progress: 42.5 })
    expect(calls[0].init.method).toBe('GET')
    spy(200, { running: true, progress: null })
    expect(await new CompanionExtras('http://x', 't').libraryScan()).toEqual({ running: true, progress: null })
    spy(200, { running: false, progress: 130 })
    expect(await new CompanionExtras('http://x', 't').libraryScan()).toEqual({ running: false, progress: 100 })
  })

  it('shows the server text when Jellyfin refuses (502) and explains a 403', async () => {
    spy(502, { error: 'Jellyfin refused the scan' })
    expect((await new CompanionExtras('http://x', 't').refreshLibrary().catch((e) => e)).message).toBe('Jellyfin refused the scan')
    spy(403, {})
    expect((await new CompanionExtras('http://x', 't').refreshLibrary().catch((e) => e)).message).toBe('Only an administrator can do that')
  })
})

describe('transcode status through the companion', () => {
  const g = globalThis as unknown as { fetch?: unknown }
  const realFetch = g.fetch
  afterEach(() => { g.fetch = realFetch })
  const spy = (status: number, body: unknown) => {
    const calls: { url: string; init: { method?: string } }[] = []
    g.fetch = async (url: string, init: { method?: string }) => {
      calls.push({ url, init })
      return { ok: status < 400, status, json: async () => body }
    }
    return calls
  }

  it('reads a series with its episodes', async () => {
    const calls = spy(200, {
      status: 'transcoding', progress: 42, done: 1, total: 2,
      episodes: [{ id: 'e1', status: 'done', progress: null }, { id: 'e2', status: 'transcoding', progress: 42 }],
    })
    const r = await new CompanionExtras('http://x', 't').transcodeStatus('a b')
    expect(calls[0].url).toBe('http://x/api/transcode/a%20b')
    expect(calls[0].init.method).toBe('GET')
    expect(r).toEqual({
      status: 'transcoding', progress: 42, done: 1, total: 2,
      episodes: [{ id: 'e1', status: 'done', progress: null }, { id: 'e2', status: 'transcoding', progress: 42 }],
    })
  })

  it('maps unknown statuses to pending and clamps progress', async () => {
    spy(200, { status: 'weird', progress: 250, done: -1, total: 1, episodes: [{ id: 'e', status: 7, progress: -5 }, { status: 'done' }] })
    expect(await new CompanionExtras('http://x', 't').transcodeStatus('m')).toEqual({
      status: 'pending', progress: 100, done: 0, total: 1, episodes: [{ id: 'e', status: 'pending', progress: 0 }],
    })
    spy(200, { status: 'done' })
    expect(await new CompanionExtras('http://x', 't').transcodeStatus('m')).toEqual({ status: 'done', progress: null, done: 0, total: 0, episodes: [] })
  })

  it('fails with the server text on 501 and parses the capability', async () => {
    spy(501, {})
    await expect(new CompanionExtras('http://x', 't').transcodeStatus('m')).rejects.toThrow(/Terminal server/)
    spy(200, { transcode: true })
    expect((await new CompanionExtras('http://x', 't').capabilities()).transcode).toBe(true)
    await expect(new LocalExtras().transcodeStatus()).rejects.toThrow()
  })
})

describe('failureText', () => {
  it('prefers the server text, then explains the status', () => {
    expect(failureText(404, 'Not in Radarr', false)).toBe('Not in Radarr')
    expect(failureText(401, '', true)).toMatch(/no device key/)
    expect(failureText(401, '', false)).toMatch(/sign in again/)
    expect(failureText(403, '', false)).toBe('Only an administrator can do that')
    expect(failureText(502, '', false)).toBe('Terminal server error 502')
  })
})
