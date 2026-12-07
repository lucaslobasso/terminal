// Titles the user took out of the trending rows (Watched it / Not
// interested). One list for the whole app, loaded once from the companion, so a card hidden on
// one screen is gone from every row. Changes are optimistic: the card disappears at once and
// comes back (with a toast) when the server says no.

import { useEffect, useState } from 'preact/hooks'
import type { DiscoverItem, DismissReason, DismissedEntry, Extras } from '../api/companion'
import { useApp } from './app'
import { errorText } from './components'
import { ensureFocus, focusEl } from './focus'
import { Icon } from './transit/src/Icon'
import { dismissKey, dismissedKeys, entryOf, itemDismissKey, mergeLoaded, withEntry, withoutKey } from './dismissed-state'

export { dismissKey, withoutDismissed } from './dismissed-state'

// ---- the shared list ----

const store = {
  /** The Extras the list belongs to; another one (a new sign-in) loads again. */
  owner: null as Extras | null,
  loading: false,
  loaded: false,
  list: [] as DismissedEntry[],
  /** Restored while the first load was out. */
  restored: {} as { [key: string]: boolean },
}
const listeners: (() => void)[] = []

function emit(): void {
  const all = listeners.slice()
  for (const l of all) l()
}

function setList(list: DismissedEntry[]): void {
  store.list = list
  emit()
}

function ensureLoaded(extras: Extras): void {
  if (store.owner === extras && (store.loading || store.loaded)) return
  store.owner = extras
  store.loading = true
  store.loaded = false
  store.list = []
  store.restored = {}
  extras.dismissed().then(
    (server) => {
      if (store.owner !== extras) return
      store.loading = false
      store.loaded = true
      setList(mergeLoaded(server, store.list, store.restored))
    },
    (e) => {
      if (store.owner !== extras) return
      // Nothing hidden then; the next screen that asks tries again.
      store.loading = false
      console.warn('dismissed list failed', e)
    },
  )
}

export interface Dismissed {
  /** True when the item was dismissed (it has a TMDB id and is in the list). */
  hidden(item: { kind: string; tmdbId: number | null }): boolean
  /** Optimistic, with a toast. Resolves true once the server took it, false when it was rolled back. */
  dismiss(item: DiscoverItem, reason: DismissReason): Promise<boolean>
  restore(kind: 'movie' | 'series', tmdbId: number): Promise<boolean>
  /** Newest first. */
  list: DismissedEntry[]
  keys: { [key: string]: boolean }
}

/**
 * The dismissed list. Only loads when the companion has trending rows (admin + TMDB), since only
 * then are there rows to hide titles from; otherwise the list is empty.
 */
export function useDismissed(): Dismissed {
  const { extras, features, toast } = useApp()
  const enabled = extras.shared && features.trending && features.isAdmin
  const [, setTick] = useState(0)

  useEffect(() => {
    const l = () => setTick((n) => n + 1)
    listeners.push(l)
    return () => {
      const i = listeners.indexOf(l)
      if (i >= 0) listeners.splice(i, 1)
    }
  }, [])
  useEffect(() => { if (enabled) ensureLoaded(extras) }, [enabled, extras])

  const list = enabled && store.owner === extras ? store.list : []
  const keys = dismissedKeys(list)

  const dismiss = (item: DiscoverItem, reason: DismissReason): Promise<boolean> => {
    const entry = entryOf(item, reason, new Date().toISOString())
    if (!entry) return Promise.resolve(false)
    const key = dismissKey(entry.kind, entry.tmdbId)
    const before = store.list.filter((e) => dismissKey(e.kind, e.tmdbId) === key)[0]
    delete store.restored[key]
    setList(withEntry(store.list, entry))
    toast(dismissedText(reason, item.title))
    return extras.dismiss(item, reason).then(
      () => true,
      (e) => {
        if (store.owner === extras) setList(before ? withEntry(store.list, before) : withoutKey(store.list, key))
        toast('Could not hide ' + item.title + ': ' + errorText(e))
        return false
      },
    )
  }

  const restore = (kind: 'movie' | 'series', tmdbId: number): Promise<boolean> => {
    const key = dismissKey(kind, tmdbId)
    const before = store.list.filter((e) => dismissKey(e.kind, e.tmdbId) === key)[0]
    if (store.loading) store.restored[key] = true
    setList(withoutKey(store.list, key))
    return extras.restore(kind, tmdbId).then(
      () => true,
      (e) => {
        if (store.owner === extras && before) setList(withEntry(store.list, before))
        delete store.restored[key]
        toast('Could not restore: ' + errorText(e))
        return false
      },
    )
  }

  return {
    hidden: (item) => {
      const k = itemDismissKey(item)
      return !!(k && keys[k])
    },
    dismiss, restore, list, keys,
  }
}

/**
 * The focusable sibling that should take the focus when `el` goes away (a dismissed card, a
 * restored list entry): the next one, else the previous one.
 */
export function neighborOf(el: HTMLElement | null): HTMLElement | null {
  if (!el) return null
  let n = el.nextElementSibling
  while (n && !n.hasAttribute('data-f')) n = n.nextElementSibling
  if (n) return n as HTMLElement
  let p = el.previousElementSibling
  while (p && !p.hasAttribute('data-f')) p = p.previousElementSibling
  return p as HTMLElement | null
}

/** "Marked as watched" / "Not interested" toast text after a dismiss. */
export function dismissedText(reason: DismissReason, title: string): string {
  return (reason === 'watched' ? 'Marked as watched: ' : 'Not interested: ') + title + '. Restore it in Settings.'
}

const REASONS: { reason: DismissedEntry['reason']; title: string; empty: string }[] = [
  { reason: 'watched', title: 'Watched', empty: 'Nothing marked as watched.' },
  { reason: 'not_interested', title: 'Not interested', empty: 'Nothing marked as not interested.' },
]

/** Settings: the hidden titles by reason, each with Restore. Admin + TMDB only. */
export function DismissedPanel() {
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
      <h2 class="panel-title">Hidden titles</h2>
      <p class="panel-text">
        Titles marked Watched it or Not interested stay out of the trending rows. Restore one to see it again.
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
