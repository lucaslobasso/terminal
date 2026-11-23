// Fullscreen for the player. Browser / PWA: the Fullscreen API (needs a user gesture). Windows app:
// messages to the WebView2 shell, which makes the window borderless over the whole screen (the shell
// also follows the Fullscreen API on its own, through ContainsFullScreenElementChanged, and reports
// the result back as 'fullscreen-changed:1|0'). Tizen is always fullscreen, so everything here is a
// no-op there.

import { isTizen, isWindowsApp } from './platform'

/* eslint-disable @typescript-eslint/no-explicit-any */
const doc = document as any
const root = document.documentElement as any

export const fullscreenSupported: boolean = !isTizen && (isWindowsApp || !!(root.requestFullscreen || root.webkitRequestFullscreen))

let appActive = false
const listeners: (() => void)[] = []

function emit(): void {
  listeners.slice().forEach((l) => l())
}

if (isWindowsApp) {
  const wv = (window as any).chrome.webview
  wv.addEventListener('message', (e: { data: unknown }) => {
    if (e.data === 'fullscreen-changed:1' || e.data === 'fullscreen-changed:0') {
      appActive = e.data === 'fullscreen-changed:1'
      emit()
    }
  })
  // The shell cannot see F11 while the page has focus.
  window.addEventListener('keydown', (e) => {
    if (e.keyCode === 122) {
      e.preventDefault()
      wv.postMessage('fullscreen:toggle')
    }
  })
} else if (!isTizen) {
  document.addEventListener('fullscreenchange', emit)
  document.addEventListener('webkitfullscreenchange', emit)
}

export function isActive(): boolean {
  if (isTizen) return false
  if (isWindowsApp) return appActive
  return !!(doc.fullscreenElement || doc.webkitFullscreenElement)
}

/** Enters fullscreen. Rejects when the browser refuses (no user gesture). */
export function enter(): Promise<void> {
  if (!fullscreenSupported) return Promise.resolve()
  if (isWindowsApp) {
    ;(window as any).chrome.webview.postMessage('fullscreen:1')
    return Promise.resolve()
  }
  try {
    const r = root.requestFullscreen ? root.requestFullscreen() : root.webkitRequestFullscreen()
    return r && r.then ? r : Promise.resolve()
  } catch (e) {
    return Promise.reject(e)
  }
}

export function exit(): Promise<void> {
  if (!fullscreenSupported) return Promise.resolve()
  if (isWindowsApp) {
    ;(window as any).chrome.webview.postMessage('fullscreen:0')
    return Promise.resolve()
  }
  if (!isActive()) return Promise.resolve()
  try {
    const r = doc.exitFullscreen ? doc.exitFullscreen() : doc.webkitExitFullscreen()
    return r && r.then ? r.then(undefined, () => undefined) : Promise.resolve()
  } catch (e) {
    return Promise.resolve()
  }
}

/** Calls `cb` whenever the state changes (also for Esc); returns the unsubscribe function. */
export function onChange(cb: () => void): () => void {
  listeners.push(cb)
  return () => {
    const i = listeners.indexOf(cb)
    if (i >= 0) listeners.splice(i, 1)
  }
}
