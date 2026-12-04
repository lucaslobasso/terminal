// "Because you watched / liked {seed}" rows (Home and Search) and the Settings panel that lists
// the titles hidden from them with Watched it / Not interested.

import { useEffect, useRef, useState } from 'preact/hooks'
import type { DiscoverItem, DiscoverState, DismissedEntry, Progress, RecommendRow } from '../api/companion'
import { useApp } from './app'
import { DiscoverRow } from './discover'
import { neighborOf, useDismissed } from './dismissed'
import { becauseTitle, shownRows } from './dismissed-state'
import { ensureFocus, focusEl } from './focus'
import { Icon } from './transit/src/Icon'

/**
 * The recommendation rows, asked for once per screen mount and only when `ready` (Home waits
 * for its own data first, so the first paint is not held up). Needs TMDB and an admin.
 */
export function useBecause(ready = true): RecommendRow[] {
  const { extras, features } = useApp()
  const enabled = features.trending && features.isAdmin && ready
  const [rows, setRows] = useState<RecommendRow[]>([])
  const asked = useRef(false)
  useEffect(() => {
    if (!enabled || asked.current) return
    asked.current = true
    let live = true
    extras.because().then(
      (r) => { if (live) setRows(r.slice(0, 3)) },
      (e) => { console.warn('because failed', e) },
    )
    return () => { live = false }
  }, [enabled])
  return features.trending && features.isAdmin ? rows : []
}

export function BecauseRows(props: {
  rows: RecommendRow[]
  /** A kind filter (Search's chips); all items when left out. */
  pick?: (items: DiscoverItem[]) => DiscoverItem[]
  /** Rows with fewer items (after filtering) are not shown. */
  min?: number
  stateOf: (item: DiscoverItem) => DiscoverState
  progressOf: (item: DiscoverItem) => Progress | null
  onSelect: (item: DiscoverItem) => void
  onMenu?: (item: DiscoverItem) => void
}) {
  const dismissed = useDismissed()
  const rows = shownRows(props.rows, dismissed.keys, props.pick || ((x) => x), props.min || 1)
  return (
    <div>
      {rows.map((r) => (
        <DiscoverRow
          key={r.seedKind + r.seed}
          title={becauseTitle(r)}
          items={r.items}
          stateOf={props.stateOf}
          progressOf={props.progressOf}
          onSelect={props.onSelect}
          onMenu={props.onMenu}
        />
      ))}
    </div>
  )
}

const REASONS: { reason: DismissedEntry['reason']; title: string; empty: string }[] = [
  { reason: 'watched', title: 'Watched', empty: 'Nothing marked as watched.' },
  { reason: 'not_interested', title: 'Not interested', empty: 'Nothing marked as not interested.' },
]

/** Settings: the hidden titles by reason, each with Restore. Admin + TMDB only. */
export function RecommendationsPanel() {
  const { features, extras, toast } = useApp()
  const dismissed = useDismissed()
  const restore = (el: HTMLElement, e: DismissedEntry) => {
    // The entry leaves the list: keep the focus in it (the next entry, else the panel).
    if (!focusEl(neighborOf(el))) window.setTimeout(ensureFocus, 0)
    dismissed.restore(e.kind, e.tmdbId).then((ok) => { if (ok) toast('Restored ' + e.title) })
  }
  if (!extras.shared || !features.trending || !features.isAdmin) return null
  return (
    <section class="panel">
      <h2 class="panel-title">Recommendations</h2>
      <p class="panel-text">
        Titles marked Watched it or Not interested stay out of the recommendation and trending rows. Restore one to see it again.
      </p>
      {REASONS.map((g) => {
        const list = dismissed.list.filter((e) => e.reason === g.reason)
        return (
          <div key={g.reason}>
            <h3 class="section-title">{g.title}</h3>
            <div class="list">
              {!list.length ? <div class="list-empty">{g.empty}</div> : null}
              {list.map((e) => (
                <div
                  key={e.kind + e.tmdbId}
                  class="list-item"
                  role="button"
                  data-f=""
                  tabIndex={-1}
                  aria-label={'Restore ' + e.title}
                  onClick={(ev) => restore(ev.currentTarget as HTMLElement, e)}
                >
                  <span class="list-main">
                    <span class="list-title">{e.title}</span>
                    <span class="list-sub">{(e.kind === 'series' ? (e.anime ? 'Anime' : 'Show') : 'Movie') + (e.year ? ' · ' + e.year : '')}</span>
                  </span>
                  <span class="list-side"><Icon name="undo" /> Restore</span>
                </div>
              ))}
            </div>
          </div>
        )
      })}
    </section>
  )
}
