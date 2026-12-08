// Tags on a poster: the Letterboxd average and a flag for "already on one of your streaming
// services". Pure helpers plus one tiny component, so the rules are unit-tested (card-tags.test.ts).

import type { ComponentChildren } from 'preact'
import { averageText } from '../api/letterboxd'

/** The streaming flag of a card: first service name, "+N" for more; the title lists all of them. */
export function streamingBadge(names: string[] | undefined): { text: string; title: string } | null {
  if (!names || !names.length) return null
  return { text: names[0] + (names.length > 1 ? ' +' + (names.length - 1) : ''), title: 'On ' + names.join(', ') }
}

/** The second step of Add on a title that is already on a streaming service. */
export function streamingConfirmText(names: string[]): string {
  return 'On ' + names[0] + ' \u2014 add anyway?'
}

/** Bottom-left tags of a poster. `children` (e.g. the Watchlist's "Auto" tag) go after the built-in ones. */
export function CardTags(props: { rating?: number | null; streamingOn?: string[]; children?: ComponentChildren }) {
  const avg = averageText(props.rating == null ? null : props.rating)
  const flag = streamingBadge(props.streamingOn)
  if (!avg && !flag && !props.children) return null
  return (
    <div class="card-tags">
      {avg ? <span class="badge badge-scrim no-liga">{avg}</span> : null}
      {flag ? <span class="badge badge-secondary" title={flag.title}>{flag.text}</span> : null}
      {props.children}
    </div>
  )
}
