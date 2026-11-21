// Remote-control navigation. Anything with a `data-f` attribute can take focus; pressing an
// arrow moves to the nearest such element in that direction, judged by position on screen.
// No per-screen wiring is needed. The shell nav (transit-ui <Nav>) sits outside every screen;
// transit-ui focus-shell.ts makes it reachable from screen scopes marked data-f-base, enters it
// on the current tab and returns to the content where focus left it.

import { inReach, isBaseScope, rememberMainFocus, shellMove } from './transit/src/focus-shell'

export type Dir = 'left' | 'right' | 'up' | 'down'

export interface Box {
  left: number
  top: number
  right: number
  bottom: number
}

/**
 * Picks the box to move to from `from`, or -1. Sideways moves stay in the same row (the
 * boxes must overlap vertically); up and down prefer what is straight above or below.
 */
export function pickNext(from: Box, boxes: Box[], dir: Dir): number {
  const horizontal = dir === 'left' || dir === 'right'
  const fromMid = horizontal ? (from.left + from.right) / 2 : (from.top + from.bottom) / 2
  let best = -1
  let bestScore = Infinity

  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i]
    const mid = horizontal ? (b.left + b.right) / 2 : (b.top + b.bottom) / 2
    const ahead = dir === 'right' || dir === 'down' ? mid > fromMid + 1 : mid < fromMid - 1
    if (!ahead) continue

    // Distance along the direction of travel, edge to edge.
    let along: number
    if (dir === 'right') along = b.left - from.right
    else if (dir === 'left') along = from.left - b.right
    else if (dir === 'down') along = b.top - from.bottom
    else along = from.top - b.bottom
    if (along < 0) along = 0

    // How far off to the side it is; zero when the two overlap on the other axis.
    let across: number
    if (horizontal) across = Math.max(0, b.top - from.bottom, from.top - b.bottom)
    else across = Math.max(0, b.left - from.right, from.left - b.right)
    if (horizontal && across > 0) continue

    // When several boxes overlap, the one whose near edge lines up best wins.
    const align = horizontal ? Math.abs(b.top - from.top) : Math.abs(b.left - from.left)
    const score = along * 10 + across * 30 + align
    if (score < bestScore) {
      bestScore = score
      best = i
    }
  }
  return best
}

const scopes: HTMLElement[] = []

/** The part of the page that navigation is currently confined to (a screen, or a menu). */
export function currentScope(): HTMLElement | null {
  return scopes.length ? scopes[scopes.length - 1] : null
}

export function pushScope(el: HTMLElement): void {
  scopes.push(el)
}

export function popScope(el: HTMLElement): void {
  const i = scopes.lastIndexOf(el)
  if (i >= 0) scopes.splice(i, 1)
}

function focusables(scope: HTMLElement): HTMLElement[] {
  const all = scope.querySelectorAll('[data-f]')
  const out: HTMLElement[] = []
  for (let i = 0; i < all.length; i++) {
    const el = all[i] as HTMLElement
    if (el.offsetWidth > 0 || el.offsetHeight > 0) out.push(el)
  }
  return out
}

export function focused(): HTMLElement | null {
  const scope = currentScope()
  const a = document.activeElement as HTMLElement | null
  if (!scope || !a || a === document.body) return null
  const holder = a.hasAttribute('data-f') ? a : (a.closest('[data-f]') as HTMLElement | null)
  return holder && inReach(holder, scope, isBaseScope(scope)) ? holder : null
}

/**
 * The left edge of the visible part of `row`: past the side rail when the row runs under it
 * (Home and Detail bleed under the translucent rail), else the row's own edge.
 */
function visibleLeft(row: HTMLElement, r: DOMRect): number {
  const nav = document.querySelector('[data-f-shell]') as HTMLElement | null
  if (!nav || !nav.offsetWidth) return r.left
  const n = nav.getBoundingClientRect()
  // A side rail is taller than wide; the phone's bottom bar never covers a row's left edge.
  if (n.height <= n.width || n.right <= r.left || row.contains(nav)) return r.left
  return Math.max(r.left, n.right)
}

/** Scrolls the containers around `el` so it is fully on screen. */
function reveal(el: HTMLElement): void {
  const row = el.closest('[data-hscroll]') as HTMLElement | null
  if (row) {
    const r = row.getBoundingClientRect()
    const e = el.getBoundingClientRect()
    const pad = r.width * 0.04
    const left = visibleLeft(row, r)
    if (e.left < left + pad) row.scrollLeft += e.left - left - pad
    else if (e.right > r.right - pad) row.scrollLeft += e.right - r.right + pad
  }
  const page = el.closest('[data-vscroll]') as HTMLElement | null
  if (page) {
    const r = page.getBoundingClientRect()
    const e = el.getBoundingClientRect()
    // Near the top of the page (a header, a billboard, the first row) the page stays scrolled
    // to the top, so titles above the focus never slide out of view.
    const bottomInPage = e.bottom - r.top + page.scrollTop
    if (bottomInPage <= r.height * 0.92) {
      page.scrollTop = 0
      return
    }
    // Further down, put the focused element about a third from the top, so the next row is in
    // view. Blocks marked data-keep (the hero text) are never left half cut by the top edge:
    // they stay whole when the focus still fits below them, else they scroll out completely.
    const pageTop = e.top - r.top + page.scrollTop // the focus, in page coordinates
    const margin = r.height * 0.03
    let want = pageTop - r.height / 3
    const keeps = page.querySelectorAll('[data-keep]')
    for (let i = 0; i < keeps.length; i++) {
      const k = keeps[i].getBoundingClientRect()
      const kt = k.top - r.top + page.scrollTop
      const kb = kt + k.height
      if (want > kt && want < kb) {
        const whole = Math.max(0, kt - margin)
        want = pageTop + e.height - whole <= r.height - margin ? whole : kb
      }
    }
    want = Math.max(0, want)
    if (Math.abs(want - page.scrollTop) > 4) page.scrollTop = want
  }
}

export function focusEl(el: HTMLElement | null): boolean {
  if (!el) return false
  el.focus()
  reveal(el)
  rememberMainFocus(el)
  return true
}

/** Focuses the element marked as the starting point (`data-f-first`), else the first one. */
export function focusFirst(): boolean {
  const scope = currentScope()
  if (!scope) return false
  const preferred = scope.querySelector('[data-f-first]') as HTMLElement | null
  if (preferred && (preferred.offsetWidth > 0 || preferred.offsetHeight > 0)) return focusEl(preferred)
  const list = focusables(scope)
  return focusEl(list.length ? list[0] : null)
}

export function focusKey(key: string): boolean {
  const scope = currentScope()
  if (!scope) return false
  return focusEl(scope.querySelector('[data-fk="' + key + '"]') as HTMLElement | null)
}

/** Makes sure something in the current scope has focus. */
export function ensureFocus(): void {
  if (!focused()) focusFirst()
}

export function move(dir: Dir): boolean {
  const scope = currentScope()
  if (!scope) return false
  const from = focused()
  if (!from) return focusFirst()
  const next = shellMove(from, dir, scope, isBaseScope(scope), pickNext)
  return next ? focusEl(next) : false
}
