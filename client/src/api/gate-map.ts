// PIN gate -> Jellyfin profile mapping. A transit user (the shared PIN users) may name a
// `jellyfinUser`; on the web that profile is picked when the browser has no Jellyfin session yet,
// and a session that belongs to somebody else is dropped when a different person signs in.
// The Jellyfin password is still asked for by the normal sign-in (Connect), never stored here.

import { createAuthClient } from '../ui/transit/src/auth/auth'
import { deviceKey } from '../ui/transit/src/shell/shell'
import { loadJson, saveJson } from '../store'

export interface TransitProfile {
  /** The transit (PIN) user. */
  name: string
  /** The Jellyfin profile that user is mapped to, if any. */
  jellyfinUser: string | null
}

/**
 * Who is signed in to the PIN gate on this origin and which Jellyfin profile they map to.
 * Null for a device (TV / Windows host), a gate that is off, nobody signed in, or any failure.
 */
export async function transitProfile(base: string): Promise<TransitProfile | null> {
  if (deviceKey()) return null
  try {
    const client = createAuthClient(base, null)
    const s = await client.state()
    if (!s.required || !s.signedIn || s.device || !s.name) return null
    const name = s.name
    let jellyfinUser: string | null = null
    try {
      const list = await client.adminUsers()
      for (const u of list) if (u.name === name) jellyfinUser = u.jellyfinUser || null
    } catch (e) {
      // no list, no mapping
    }
    return { name, jellyfinUser }
  } catch (e) {
    return null
  }
}

/** Case-insensitive match of a Jellyfin profile name. */
export function sameProfile(a: string | null | undefined, b: string | null | undefined): boolean {
  return !!a && !!b && a.toLowerCase() === b.toLowerCase()
}

/**
 * Should the saved Jellyfin session be dropped? Only when a different transit user than last time
 * signed in on this browser, they are mapped to a profile, and the saved session is another profile.
 * (The same person who deliberately switched profiles is left alone.)
 */
export function shouldResetSession(lastGateUser: string | null, gateUser: string, sessionUser: string, mapped: string | null): boolean {
  return !!mapped && lastGateUser !== gateUser && !sameProfile(sessionUser, mapped)
}

const KEY = 'gateUser'

export function loadGateUser(): string | null {
  const v = loadJson<string>(KEY)
  return typeof v === 'string' ? v : null
}

export function saveGateUser(name: string): void {
  saveJson(KEY, name)
}

/** Set when the user chose "Switch user" so Connect does not pick the mapped profile again at once. */
let skipAutoProfile = false
export function setSkipAutoProfile(v: boolean): void {
  skipAutoProfile = v
}
export function autoProfileAllowed(): boolean {
  return !skipAutoProfile
}
