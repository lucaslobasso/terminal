// Everything that differs between a browser and a Samsung TV lives here.

declare const __TIZEN__: boolean

/* eslint-disable @typescript-eslint/no-explicit-any */
const w = window as any

export const isTizen: boolean = __TIZEN__ || typeof w.tizen !== 'undefined'

export type Action =
  | 'left' | 'right' | 'up' | 'down' | 'enter' | 'back'
  | 'playpause' | 'play' | 'pause' | 'stop' | 'rew' | 'ff' | 'prev' | 'next'

const KEYS: { [code: number]: Action } = {
  37: 'left', 38: 'up', 39: 'right', 40: 'down', 13: 'enter',
  10009: 'back', 27: 'back',
  10252: 'playpause', 415: 'play', 19: 'pause', 413: 'stop',
  412: 'rew', 417: 'ff', 10232: 'prev', 10233: 'next',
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
  return 'Web browser'
}

export function hasAvPlay(): boolean {
  return isTizen && !!(w.webapis && w.webapis.avplay)
}
