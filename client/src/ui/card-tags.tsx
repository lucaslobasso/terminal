// Tags on a poster: the rating (Letterboxd average, else TMDB's) and extras such as the Watchlist's
// "Auto". Pure helpers plus one tiny component, so the rules are unit-tested (card-tags.test.ts).

import type { ComponentChildren } from 'preact'
import { averageText } from '../api/letterboxd'

/** The second step of Add on a title that is already on a streaming service. */
export function streamingConfirmText(names: string[]): string {
  return 'On ' + names[0] + ' — add anyway?'
}

/** The rating badge text: Letterboxd's average ("★ 3.8") when known, else TMDB's ("TMDB 7.4"), else null. */
export function ratingTagText(letterboxd: number | null | undefined, tmdb: number | null | undefined): string | null {
  const avg = averageText(letterboxd == null ? null : letterboxd)
  if (avg) return avg
  return typeof tmdb === 'number' && isFinite(tmdb) && tmdb > 0 ? 'TMDB ' + tmdb.toFixed(1) : null
}

/** Bottom-left tags of a poster. `children` (e.g. the Watchlist's "Auto" tag) go after the rating. */
export function CardTags(props: { rating?: number | null; tmdbRating?: number | null; children?: ComponentChildren }) {
  const text = ratingTagText(props.rating, props.tmdbRating)
  if (!text && !props.children) return null
  return (
    <div class="card-tags">
      {text ? <span class="badge badge-scrim no-liga">{text}</span> : null}
      {props.children}
    </div>
  )
}
