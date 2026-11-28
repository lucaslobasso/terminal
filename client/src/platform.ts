// Everything that differs between a browser and a Samsung TV lives here.

declare const __TIZEN__: boolean

/* eslint-disable @typescript-eslint/no-explicit-any */
const w = window as any

export const isTizen: boolean = __TIZEN__ || typeof w.tizen !== 'undefined'

/** Running inside the Windows WebView2 shell (windows/), which serves the page from the Docker server. */
export const isWindowsApp: boolean = !isTizen && !!(w.chrome && w.chrome.webview)

/** The WebView2 message bridge in the Windows app (window caption, fullscreen, media keys); null elsewhere. */
export const webviewBridge: { postMessage(m: unknown): void; addEventListener(t: 'message', l: (e: { data: unknown }) => void): void } | null =
  isWindowsApp ? w.chrome.webview : null

export type Action =
  | 'left' | 'right' | 'up' | 'down' | 'enter' | 'back'
  | 'playpause' | 'play' | 'pause' | 'stop' | 'rew' | 'ff' | 'prev' | 'next'
  /** Channel up/down on a remote, Page Up/Down on a keyboard: the player's next/previous chapter. */
  | 'chup' | 'chdown'
  /** Opens the actions of the focused item: Tools or the red key on a Samsung remote. */
  | 'menu'

const KEYS: { [code: number]: Action } = {
  37: 'left', 38: 'up', 39: 'right', 40: 'down', 13: 'enter',
  10009: 'back', 27: 'back',
  10252: 'playpause', 415: 'play', 19: 'pause', 413: 'stop',
  412: 'rew', 417: 'ff', 10232: 'prev', 10233: 'next',
  10135: 'menu', 403: 'menu',
  427: 'chup', 428: 'chdown',
}

/** On-screen keyboard keys of the Samsung IME. */
export const IME_DONE = 65376
export const IME_CANCEL = 65385

export function actionFor(e: KeyboardEvent): Action | null {
  const a = KEYS[e.keyCode]
  if (a) return a
  if (!isTizen) {
    if (e.keyCode === 32) return 'playpause'
    if (e.keyCode === 8) return 'back'
    if (e.keyCode === 93) return 'menu' // the context-menu key of a PC keyboard
    if (e.keyCode === 33) return 'chup' // Page Up
    if (e.keyCode === 34) return 'chdown' // Page Down
  }
  return null
}

/** Media keys are only delivered to a Tizen app after it asks for them. */
export function registerRemoteKeys(): void {
  if (!isTizen) return
  try {
    w.tizen.tvinputdevice.registerKeyBatch([
      'MediaPlayPause', 'MediaPlay', 'MediaPause', 'MediaStop',
      'MediaRewind', 'MediaFastForward', 'MediaTrackPrevious', 'MediaTrackNext',
    ])
  } catch (e) {
    // Older firmware: the arrow, enter and back keys still work without this.
  }
  // Separately, so a model without these keys still gets the media keys above.
  try {
    w.tizen.tvinputdevice.registerKeyBatch(['Tools', 'ColorF0Red'])
  } catch (e) {
    // The actions sheet stays reachable by long-pressing Enter.
  }
  // Channel keys jump between chapters in the player; without them the chapter row still works.
  try {
    w.tizen.tvinputdevice.registerKeyBatch(['ChannelUp', 'ChannelDown'])
  } catch (e) {
    // not on this model
  }
}

export function exitApp(): void {
  if (!isTizen) return
  try {
    w.tizen.application.getCurrentApplication().exit()
  } catch (e) {
    // nothing else to do
  }
}

/** Keeps the TV from dimming or starting its screen saver during playback. */
export function setScreenSaver(on: boolean): void {
  if (!isTizen) return
  try {
    const ac = w.webapis.appcommon
    ac.setScreenSaver(on ? ac.AppCommonScreenSaverState.SCREEN_SAVER_ON : ac.AppCommonScreenSaverState.SCREEN_SAVER_OFF)
  } catch (e) {
    // not fatal
  }
}

export function deviceName(): string {
  if (isTizen) {
    try {
      return 'Samsung TV ' + w.webapis.productinfo.getModel()
    } catch (e) {
      return 'Samsung TV'
    }
  }
  return isWindowsApp ? 'Windows app' : 'Web browser'
}

/** Handlers for the OS media controls (media keys, the Windows media overlay). */
export interface MediaHandlers {
  play: () => void
  pause: () => void
  toggle: () => void
  next: () => void
  previous: () => void
}

let mediaHandlers: MediaHandlers | null = null

// Windows app: the shell forwards WM_APPCOMMAND media keys that WebView2 itself did not consume
// (it posts 'media:playpause' | 'media:play' | 'media:pause' | 'media:next' | 'media:previous').
if (isWindowsApp) {
  w.chrome.webview.addEventListener('message', (e: { data: unknown }) => {
    const h = mediaHandlers
    if (!h || typeof e.data !== 'string') return
    switch (e.data) {
      case 'media:playpause': h.toggle(); break
      case 'media:play': h.play(); break
      case 'media:pause': h.pause(); break
      case 'media:next': h.next(); break
      case 'media:previous': h.previous(); break
      default: break
    }
  })
}

/**
 * Wires the Media Session API (keyboard media keys and the system overlay in a browser or the
 * Windows app). `null` clears it. A no-op on Tizen, where registerRemoteKeys delivers the keys.
 */
export function setMediaSession(h: MediaHandlers | null): void {
  if (isTizen) return
  mediaHandlers = h
  try {
    const ms = w.navigator && w.navigator.mediaSession
    if (!ms) return
    ms.setActionHandler('play', h ? h.play : null)
    ms.setActionHandler('pause', h ? h.pause : null)
    ms.setActionHandler('nexttrack', h ? h.next : null)
    ms.setActionHandler('previoustrack', h ? h.previous : null)
    if (!h) ms.metadata = null
  } catch (e) {
    // An action this browser does not know: the media keys still drive the <video> element.
  }
}

/** Title shown in the system media overlay. */
export function setMediaTitle(title: string, artist: string): void {
  if (isTizen) return
  try {
    if (!w.navigator.mediaSession || typeof w.MediaMetadata !== 'function') return
    w.navigator.mediaSession.metadata = new w.MediaMetadata({ title, artist })
  } catch (e) {
    // not fatal
  }
}

export function hasAvPlay(): boolean {
  return isTizen && !!(w.webapis && w.webapis.avplay)
}
