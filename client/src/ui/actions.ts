// Pure rules behind the action sheet and the detail buttons: which actions an item offers,
// what "remove from Continue Watching" touches, which delete scopes apply, and which season a
// recap should cover. No DOM, no network, so they are unit-tested (actions.test.ts).

import type { Capabilities, DeleteScope } from '../api/companion'
import type { MediaItem } from '../api/types'

export type ActionId = 'played' | 'unplayed' | 'hide' | 'keep' | 'unkeep' | 'delete'

export interface ActionContext {
  item: MediaItem
  features: Capabilities
  /** The item is shown in Continue Watching, or has a resume point. */
  inContinue: boolean
  /** The item is exempt from auto-remove. */
  kept: boolean
}

/** The actions offered for an item, in menu order. */
export function actionIds(ctx: ActionContext): ActionId[] {
  const { item, features } = ctx
  const out: ActionId[] = []
  if (item.kind === 'movie' || item.kind === 'series' || item.kind === 'season' || item.kind === 'episode') {
    out.push(item.played ? 'unplayed' : 'played')
  }
  if (ctx.inContinue) out.push('hide')
  if (features.autoRemove && features.isAdmin && item.kind !== 'other') out.push(ctx.kept ? 'unkeep' : 'keep')
  if (features.delete && features.isAdmin && item.kind !== 'other' && item.canDelete !== false) out.push('delete')
  return out
}

/** True when an item belongs in the "remove from Continue Watching" case. */
export function isInProgress(item: MediaItem): boolean {
  return !!item.positionMs && !item.played
}

/**
 * What hiding a Continue Watching entry touches. A Next Up episode (no resume point) stands for
 * its series, so the series is hidden; a half-watched movie or episode is hidden and its
 * resume point dropped, so it does not come straight back through the resume list.
 */
export function hidePlan(item: MediaItem): { hideId: string; resetId: string | null } {
  if (item.kind === 'episode' && item.seriesId && !item.positionMs) return { hideId: item.seriesId, resetId: null }
  if (item.kind === 'series') return { hideId: item.id, resetId: null }
  return { hideId: item.id, resetId: item.positionMs ? item.id : null }
}

export interface DeleteChoice {
  scope: DeleteScope
  /** Item the request is about (a season choice on a series names the season id). */
  itemId: string
  label: string
}

/**
 * The delete choices for an item. `season` is the season in view on a series page (or the
 * episode's own season); `hasWatched` says whether the series has played episodes.
 */
export function deleteChoices(item: MediaItem, opts: { season?: MediaItem | null; hasWatched?: boolean }): DeleteChoice[] {
  if (item.kind === 'movie') return [{ scope: 'item', itemId: item.id, label: 'Delete movie' }]
  if (item.kind === 'episode') {
    const out: DeleteChoice[] = [{ scope: 'item', itemId: item.id, label: 'Delete this episode' }]
    out.push({
      scope: 'season', itemId: item.id,
      label: item.seasonNumber != null ? 'Delete season ' + item.seasonNumber : 'Delete season',
    })
    return out
  }
  if (item.kind === 'season') {
    return [{ scope: 'season', itemId: item.id, label: item.seasonNumber != null ? 'Delete season ' + item.seasonNumber : 'Delete season' }]
  }
  if (item.kind === 'series') {
    const out: DeleteChoice[] = []
    if (opts.hasWatched !== false) out.push({ scope: 'watched', itemId: item.id, label: 'Delete watched episodes' })
    const s = opts.season
    if (s) {
      out.push({
        scope: 'season', itemId: s.id,
        label: s.seasonNumber === 0 ? 'Delete specials' : 'Delete season ' + (s.seasonNumber != null ? s.seasonNumber : ''),
      })
    }
    out.push({ scope: 'series', itemId: item.id, label: 'Delete entire series' })
    return out
  }
  return []
}

/**
 * The season a recap should cover, or null when there is nothing to recap. About to start a
 * new season (episode 1, not begun): the season before it. In the middle of a season: that
 * season so far. Nothing left to watch (`next` null): the last season. Specials and the very
 * start of a series get no recap.
 */
export function recapSeason(next: MediaItem | null, seasonNumbers: number[]): number | null {
  const regular = seasonNumbers.filter((n) => n > 0).sort((a, b) => a - b)
  if (!next) return regular.length ? regular[regular.length - 1] : null
  const sn = next.seasonNumber
  if (sn == null || sn <= 0) return null
  const atStart = (next.episodeNumber == null || next.episodeNumber <= 1) && !next.positionMs
  if (!atStart) return sn
  let prev: number | null = null
  for (const n of regular) if (n < sn) prev = n
  return prev
}
