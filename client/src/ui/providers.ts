// Streaming services (Argentina) shown on discover cards and the detail page. Pure, no guessing: an
// item without providers shows nothing.

import type { WatchProvider } from '../api/companion'

/** Logos for a card: the first `max` providers that have a logo, plus how many more there are. */
export function cardProviders(list: WatchProvider[] | undefined, max = 3): { logos: WatchProvider[]; more: number } {
  const withLogo = (list || []).filter((p) => !!p.logoUrl)
  return { logos: withLogo.slice(0, max), more: Math.max(0, withLogo.length - max) }
}

/** "HBO Max", "Pluto TV (free)", "Tubi (with ads)". */
export function providerLabel(p: WatchProvider): string {
  return p.kind === 'free' ? p.name + ' (free)' : p.kind === 'ads' ? p.name + ' (with ads)' : p.name
}
