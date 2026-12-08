// Streaming services (Argentina) shown on the detail pages. Pure, no guessing: an item without
// providers shows nothing.

import type { WatchProvider } from '../api/companion'

/** "HBO Max", "Pluto TV (free)", "Tubi (with ads)". */
export function providerLabel(p: WatchProvider): string {
  return p.kind === 'free' ? p.name + ' (free)' : p.kind === 'ads' ? p.name + ' (with ads)' : p.name
}
