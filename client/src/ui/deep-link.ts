// Samsung Smart Hub Preview tile clicks (transit-ui docs/integration.md section 14). The server's
// /tv/preview.json tiles carry {"a":"play","id"} (Continue watching: a movie or episode, so the
// player like Nav.open does for episodes) or {"a":"open","id"} (Recently added: the detail page).

import { parseDeepLink } from './transit/src/shell/shell'
import type { Route } from './app'

/** The screen a tile's action_data asks for, or null for anything unknown. */
export function deepLinkRoute(data: string | null | undefined): Route | null {
  const link = parseDeepLink(data)
  if (!link || !link.id || !/^[A-Za-z0-9-]{1,64}$/.test(link.id)) return null
  if (link.a === 'play') return { name: 'player', id: link.id }
  if (link.a === 'open') return { name: 'detail', id: link.id }
  return null
}

/**
 * The stack after a tile click: Home underneath, so Back returns there. Null when the screen on
 * top already is that route (a second click on the tile that is playing).
 */
export function deepLinkStack(current: Route[], route: Route): Route[] | null {
  const top = current[current.length - 1]
  if (top && top.name === route.name && 'id' in top && 'id' in route && top.id === route.id) return null
  return [{ name: 'home' }, route]
}
