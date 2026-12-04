// "Which seasons?" sheet for adding a show: All / First / Latest, or pick seasons one by one.
// Same sheet as the long-press menu (DiscoverSheet); Back from the picking step returns to the
// first step, Back from the first step closes it.

import { useEffect, useRef, useState } from 'preact/hooks'
import type { DiscoverItem, SeasonChoice, SeasonInfo, SeriesMonitor } from '../api/companion'
import { useKeys } from './app'
import { Button } from './components'
import { choiceLabel, togglePicked } from './discover-state'
import { focusEl, focusFirst, popScope, pushScope } from './focus'
import { Icon } from './transit/src/Icon'

const MODES: SeriesMonitor[] = ['all', 'first', 'latest']

function seasonLabel(s: SeasonInfo): string {
  const eps = s.episodes != null ? ' · ' + s.episodes + (s.episodes === 1 ? ' episode' : ' episodes') : ''
  return 'Season ' + s.number + eps
}

export function SeasonSheet(props: {
  item: DiscoverItem
  seasons: SeasonInfo[]
  /** The saved default, focused first. */
  initial: SeriesMonitor
  onChoose: (choice: SeasonChoice) => void
  onClose: () => void
}) {
  const layer = useRef<HTMLDivElement>(null)
  const opener = useRef<HTMLElement | null>(document.activeElement as HTMLElement | null)
  const [picking, setPicking] = useState(false)
  const [picked, setPicked] = useState<number[]>([])
  // Back from picking lands on "Pick seasons…" again, not on the default.
  const [backFromPick, setBackFromPick] = useState(false)
  const seasons = props.seasons.filter((s) => s.number > 0)

  useEffect(() => {
    const el = layer.current
    if (!el) return
    pushScope(el)
    focusFirst()
    return () => {
      popScope(el)
      const o = opener.current
      if (!(o && document.body.contains(o) && o.offsetWidth > 0 && focusEl(o))) focusFirst()
    }
  }, [])
  useEffect(() => { focusFirst() }, [picking])

  useKeys((a) => {
    if (a !== 'back' && a !== 'menu') return false
    if (picking) { setBackFromPick(true); setPicking(false) }
    else props.onClose()
    return true
  }, true)

  const choose = (c: SeasonChoice) => { props.onClose(); props.onChoose(c) }
  const sub = 'Show' + (props.item.year ? ' · ' + props.item.year : '')

  let body
  if (picking) {
    const n = picked.length
    body = (
      <div>
        <div class="sheet-body list list-menu">
          {seasons.map((s, i) => {
            const on = picked.indexOf(s.number) >= 0
            return (
              <div
                key={s.number}
                class={'list-item' + (on ? ' is-current' : '')}
                role="menuitemcheckbox"
                aria-checked={on ? 'true' : 'false'}
                data-f=""
                data-f-first={i === 0 ? '' : undefined}
                tabIndex={-1}
                onClick={() => setPicked(togglePicked(picked, s.number))}
              >
                <span class="list-main"><span class="list-title">{seasonLabel(s)}</span></span>
                {on ? <Icon name="check" /> : null}
              </div>
            )
          })}
        </div>
        <div class="dialog-actions">
          <Button primary icon="plus" disabled={!n} onClick={() => { if (n) choose({ monitor: 'pick', seasons: picked }) }}>
            {'Add ' + n + (n === 1 ? ' season' : ' seasons')}
          </Button>
        </div>
      </div>
    )
  } else {
    const entries: { key: string; label: string; run: () => void; mode?: SeriesMonitor }[] = MODES.map((m) => ({
      key: m, mode: m, label: choiceLabel({ monitor: m }), run: () => choose({ monitor: m }),
    }))
    if (seasons.length) entries.push({ key: 'pick', label: 'Pick seasons…', run: () => setPicking(true) })
    body = (
      <div class="sheet-body list list-menu">
        {entries.map((e) => (
          <div
            key={e.key}
            class="list-item"
            role="menuitem"
            data-f=""
            data-f-first={(backFromPick ? e.key === 'pick' : e.mode === props.initial) ? '' : undefined}
            tabIndex={-1}
            onClick={e.run}
          >
            <span class="list-main"><span class="list-title">{e.label}</span></span>
            {e.mode === props.initial ? <span class="list-side">Default</span> : null}
          </div>
        ))}
      </div>
    )
  }

  return (
    <div class="sheet-layer" ref={layer}>
      <div class="sheet-backdrop" onClick={props.onClose} />
      <div class="sheet" role="menu">
        <div class="sheet-grab" />
        <div class="sheet-head">
          <div class="sheet-title">{props.item.title}</div>
          <div class="sheet-sub">{picking ? 'Pick seasons' : sub}</div>
        </div>
        {body}
      </div>
    </div>
  )
}
