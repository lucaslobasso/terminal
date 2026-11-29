// PIN gate glue (transit-ui docs/integration.md section 12): what Terminal's own API layer needs
// from the shared auth module. The web uses the session cookie; the installed TV app sends the
// device key (X-Transit-Device) and, for URLs a <video> loads, a short-lived media token (?tt=).
// Jellyfin's own URLs (images, subtitles, video) go to Jellyfin directly and are not gated here;
// the only media URL Terminal serves itself is the proxied trailer stream (`ytStreamUrl`).

import { authHeaders, keepMediaToken, notifyUnauthorized, withMediaToken } from './ui/transit/src/auth/auth'
import type { MediaToken } from './ui/transit/src/auth/auth'
import { deviceKey } from './ui/transit/src/shell/shell'

export { notifyUnauthorized }

/** The key of an installed TV app (and null on the web or an older install). */
export function transitDeviceKey(): string | null {
  return deviceKey()
}

/** Headers for a request to the companion: the device key, when there is one. */
export function companionAuthHeaders(): { [name: string]: string } {
  return authHeaders(deviceKey())
}

/**
 * fetch() credentials for the companion: 'omit' with a device key (file:// + CORS "*"); otherwise
 * 'same-origin', which sends the session cookie to the page's own server (the web app is served by
 * the companion) and keeps a cross-origin connect screen probe working as before.
 */
export function companionCredentials(): 'omit' | 'same-origin' {
  return deviceKey() ? 'omit' : 'same-origin'
}

let mediaToken: string | null = null

/** Appends the media token to a URL of the companion for <video>/<img>/<track>; unchanged on the web. */
export function companionMediaUrl(url: string): string {
  return withMediaToken(url, mediaToken)
}

/**
 * Keeps a media token fresh while the companion at `base` is in use (installed TV app only: the web
 * sends its cookie, a Windows host injects the device header). Returns stop().
 */
export function startMediaToken(base: string): () => void {
  const key = deviceKey()
  mediaToken = null
  if (!key || !base) return () => {}
  const stop = keepMediaToken(base, key, (t: MediaToken | null) => { mediaToken = t ? t.token : null })
  return () => {
    stop()
    mediaToken = null
  }
}
