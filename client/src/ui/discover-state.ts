// Pure rules for the "Add to library" cards: what a card says and what pressing it does.

import type { DiscoverItem, DiscoverState } from '../api/companion'

export function badgeLabel(state: DiscoverState): string {
  return state === 'available' ? 'In library' : state === 'downloading' ? 'Downloading' : 'Add'
}

/** Stable key for a card (the same title can exist as a movie and a show). */
export function discoverKey(item: DiscoverItem): string {
  return item.kind + ':' + (item.tmdbId != null ? 't' + item.tmdbId : item.tvdbId != null ? 'v' + item.tvdbId : item.title)
}

export type PressOutcome =
  | { action: 'request' }
  | { action: 'toast'; text: string }
  | { action: 'ignore' }

/** Pressing a card adds it once; everything else only says why nothing happened. */
export function onPress(state: DiscoverState, inFlight: boolean): PressOutcome {
  if (inFlight) return { action: 'ignore' }
  if (state === 'available') return { action: 'toast', text: 'Already in your library' }
  if (state === 'downloading') return { action: 'toast', text: 'Already downloading' }
  return { action: 'request' }
}

/** The state shown while a request is out: optimistic downloading, reverted on failure. */
export function shownState(base: DiscoverState, override: DiscoverState | undefined): DiscoverState {
  return override !== undefined ? override : base
}
