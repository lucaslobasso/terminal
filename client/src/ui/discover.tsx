// "Add to library" cards and rows (Search): a poster from TMDB with a state badge. Pressing a
// card adds it to Radarr/Sonarr at once, with the defaults saved in Settings.

import { useEffect, useRef, useState } from 'preact/hooks'
import type { DiscoverItem, DiscoverState } from '../api/companion'
import { useApp } from './app'
import { Row, errorText } from './components'
import { badgeLabel, discoverKey, onPress, shownState } from './discover-state'

function stateClass(state: DiscoverState): string {
  return state === 'available' ? 'badge-success' : state === 'downloading' ? 'badge-accent' : 'badge-scrim'
}

export function DiscoverCard(props: { item: DiscoverItem; state: DiscoverState; onSelect: (item: DiscoverItem) => void; first?: boolean }) {
  const { item, state } = props
  const [bad, setBad] = useState(false)
  const src = item.posterUrl && !bad ? item.posterUrl : ''
  return (
    <div class="card card-poster" data-f="" data-f-first={props.first ? '' : undefined} tabIndex={-1} onClick={() => props.onSelect(item)}>
      <div class="card-inner">
        <div class="card-box card-box-poster">
          {src
            ? <img class="card-img" src={src} alt="" onError={() => setBad(true)} />
            : <div class="card-fallback">{item.title}</div>}
          <div class={'card-badge badge ' + stateClass(state)}>{badgeLabel(state)}</div>
        </div>
        <div class="card-meta">
          <div class="card-title">{item.title}</div>
          <div class="card-sub">{(item.kind === 'series' ? 'Show' : 'Movie') + (item.year ? ' · ' + item.year : '')}</div>
        </div>
      </div>
    </div>
  )
}

/** Card state with optimistic adds. `resetKey` forgets local changes when the list changes. */
export function useAdd(resetKey: string) {
  const { extras, toast } = useApp()
  const [over, setOver] = useState<{ [key: string]: DiscoverState }>({})
  const flight = useRef<{ [key: string]: boolean }>({})
  useEffect(() => { setOver({}) }, [resetKey])

  const set = (key: string, s: DiscoverState | undefined) => setOver((o) => {
    const n = Object.assign({}, o)
    if (s === undefined) delete n[key]
    else n[key] = s
    return n
  })

  const stateOf = (item: DiscoverItem) => shownState(item.state, over[discoverKey(item)])

  const press = (item: DiscoverItem) => {
    const key = discoverKey(item)
    const out = onPress(stateOf(item), !!flight.current[key])
    if (out.action === 'toast') toast(out.text)
    if (out.action !== 'request') return
    flight.current[key] = true
    const before = over[key]
    set(key, 'downloading')
    extras.request(item).then(
      (r) => {
        flight.current[key] = false
        set(key, r.state)
        toast(r.message || 'Added ' + r.title)
      },
      (e) => {
        flight.current[key] = false
        set(key, before)
        toast(errorText(e))
      },
    )
  }
  return { stateOf, press }
}

export function DiscoverRow(props: {
  title: string
  items: DiscoverItem[]
  stateOf: (item: DiscoverItem) => DiscoverState
  onSelect: (item: DiscoverItem) => void
}) {
  if (!props.items.length) return null
  return (
    <Row title={props.title}>
      {props.items.map((it) => (
        <DiscoverCard key={discoverKey(it)} item={it} state={props.stateOf(it)} onSelect={props.onSelect} />
      ))}
    </Row>
  )
}
