// "Where to watch in Argentina": the streaming services of a title, the user's own highlighted.
// Shared by the library Detail page and the discover page.

import type { WatchProvider } from '../api/companion'
import { providerLabel } from './providers'

/** True when the provider is one of the user's services (the server names them in `streamingOn`). */
export function isMine(p: WatchProvider, streamingOn: string[] | undefined): boolean {
  return !!streamingOn && streamingOn.indexOf(p.name) >= 0
}

export function WhereToWatch(props: { providers: WatchProvider[] | undefined; streamingOn?: string[] }) {
  const providers = props.providers || []
  if (!providers.length) return null
  return (
    <div class="where" data-keep="">
      <div class="where-title">Where to watch in Argentina</div>
      <div class="where-list">
        {providers.map((p) => (
          <span key={p.name + p.kind} class={'chip where-chip' + (isMine(p, props.streamingOn) ? ' chip-accent is-mine' : ' chip-outline')}>
            {p.logoUrl ? <img class="provider-logo" src={p.logoUrl} alt="" /> : null}
            {providerLabel(p)}
          </span>
        ))}
      </div>
      <div class="where-credit">Streaming data from JustWatch</div>
    </div>
  )
}
