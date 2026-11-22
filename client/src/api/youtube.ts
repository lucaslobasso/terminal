// YouTube helpers. Terminal never talks to YouTube from the client: the companion resolves and
// proxies the stream (see Extras.ytStreamUrl).

export type TrailerQuality = '2160' | '1080' | '720' | 'low'

/** The next quality down for a stream that fails to play; null for the lowest. */
export function lowerQuality(q: TrailerQuality): TrailerQuality | null {
  return q === '2160' ? '1080' : q === '1080' ? '720' : q === '720' ? 'low' : null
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
