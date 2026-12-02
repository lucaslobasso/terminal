// YouTube helpers. Terminal never talks to YouTube from the client: the companion resolves and
// proxies the stream (see Extras.ytStreamUrl).

export type TrailerQuality = '2160' | '1080' | '720' | 'low'

/** The next quality down for a stream that fails to play; null for the lowest. */
export function lowerQuality(q: TrailerQuality): TrailerQuality | null {
  return q === '2160' ? '1080' : q === '1080' ? '720' : q === '720' ? 'low' : null
}

/**
 * The quality a device actually asks for. The 2160 tier is VP9, which Tizen 5.0 (Samsung's media
 * pipeline) does not play reliably; every TV asks for 1080 at most, which is H.264 + AAC.
 */
export function playableQuality(q: TrailerQuality, tv: boolean): TrailerQuality {
  return tv && q === '2160' ? '1080' : q
}

/** What the check request before playback found. fatal: a lower quality cannot help either. */
export type StreamCheck = { ok: true } | { ok: false; fatal: boolean; message: string }

export const NO_PLAYABLE_VERSION = 'This video has no version the TV can play (H.264 video with AAC sound).'

/** Reads the answer to the check request (status and body text). */
export function streamCheck(status: number, body: string): StreamCheck {
  if (status === 200 || status === 206) return { ok: true }
  let reason = ''
  try {
    const j = JSON.parse(body)
    if (j && typeof j.error === 'string') reason = j.error
  } catch (e) { /* not JSON */ }
  if (status === 422) return { ok: false, fatal: true, message: NO_PLAYABLE_VERSION }
  if (status === 404) return { ok: false, fatal: true, message: reason || 'The video is not available.' }
  return { ok: false, fatal: false, message: reason || 'The video could not be loaded (' + status + ').' }
}

/**
 * Asks for the first two bytes of a stream before the player gets it. The server builds the whole
 * file before it answers (a few seconds for a trailer), so the player then starts at once, and a
 * failure comes back with a reason instead of a player that hangs.
 */
export function checkStream(url: string): Promise<StreamCheck> {
  return fetch(url, { headers: { Range: 'bytes=0-1' }, credentials: 'same-origin' }).then(
    (r) => (r.status === 200 || r.status === 206 ? { ok: true } as StreamCheck : r.text().then((t) => streamCheck(r.status, t))),
    () => ({ ok: false, fatal: false, message: 'The server could not be reached.' }) as StreamCheck,
  )
}

/** Settings values from the server: anything unknown becomes 1080. */
export function parseTrailerQuality(v: unknown): TrailerQuality {
  return v === '2160' || v === '1080' || v === '720' || v === 'low' ? v : '1080'
}

const ID = /^[A-Za-z0-9_-]{11}$/

/** The video id in a YouTube link (watch, youtu.be, embed, shorts), or null. */
export function youtubeIdFromUrl(url: string): string | null {
  const m = /^(?:https?:\/\/)?(?:www\.|m\.|music\.)?(youtube(?:-nocookie)?\.com|youtu\.be)\/(.*)$/i.exec(url.trim())
  if (!m) return null
  const rest = m[2]
  let id: string | undefined
  if (/^youtu\.be$/i.test(m[1])) {
    id = rest.split(/[?#\/]/)[0]
  } else {
    const q = /[?&]v=([^&#]+)/.exec(rest)
    if (q) id = q[1]
    else {
      const p = /^(?:embed|shorts|v|live)\/([^?#\/]+)/.exec(rest)
      if (p) id = p[1]
    }
  }
  return id && ID.test(id) ? id : null
}

export function ytStreamUrl(base: string, youtubeId: string, quality: TrailerQuality, token: string): string {
  return base + '/api/yt/stream/' + encodeURIComponent(youtubeId)
    + '?q=' + encodeURIComponent(quality) + '&token=' + encodeURIComponent(token)
}
