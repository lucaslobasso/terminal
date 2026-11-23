import { afterEach, describe, expect, it, vi } from 'vitest'

type Listener = (e: { data: unknown }) => void

/** Stubs the globals platform.ts / fullscreen.ts read at import time, then imports them fresh. */
async function load(windowsApp: boolean) {
  const listeners: Listener[] = []
  const posted: unknown[] = []
  const actions: { [k: string]: (() => void) | null } = {}
  const win: { [k: string]: unknown } = {
    addEventListener: () => undefined,
    navigator: { mediaSession: { setActionHandler: (k: string, f: (() => void) | null) => { actions[k] = f }, metadata: null } },
  }
  if (windowsApp) {
    win.chrome = { webview: { postMessage: (m: unknown) => posted.push(m), addEventListener: (_: string, l: Listener) => listeners.push(l) } }
  }
  vi.stubGlobal('window', win)
  vi.stubGlobal('navigator', win.navigator)
  vi.stubGlobal('document', { documentElement: { requestFullscreen: () => Promise.resolve() }, addEventListener: () => undefined })
  vi.resetModules()
  const platform = await import('./platform')
  const fullscreen = await import('./fullscreen')
  return { platform, fullscreen, listeners, posted, actions }
}

afterEach(() => vi.unstubAllGlobals())

describe('Windows app detection', () => {
  it('is on when chrome.webview exists', async () => {
    const { platform } = await load(true)
    expect(platform.isWindowsApp).toBe(true)
    expect(platform.deviceName()).toBe('Windows app')
  })
  it('is off in a plain browser', async () => {
    const { platform } = await load(false)
    expect(platform.isWindowsApp).toBe(false)
    expect(platform.deviceName()).toBe('Web browser')
  })
})

describe('media session', () => {
  it('registers the OS media actions and clears them again', async () => {
    const { platform, actions } = await load(true)
    const calls: string[] = []
    platform.setMediaSession({
      play: () => calls.push('play'), pause: () => calls.push('pause'), toggle: () => calls.push('toggle'),
      next: () => calls.push('next'), previous: () => calls.push('prev'),
    })
    actions.nexttrack?.()
    actions.previoustrack?.()
    expect(calls).toEqual(['next', 'prev'])
    platform.setMediaSession(null)
    expect(actions.play).toBeNull()
    expect(actions.nexttrack).toBeNull()
  })

  it('runs media keys forwarded by the shell', async () => {
    const { platform, listeners } = await load(true)
    const calls: string[] = []
    platform.setMediaSession({
      play: () => calls.push('play'), pause: () => calls.push('pause'), toggle: () => calls.push('toggle'),
      next: () => calls.push('next'), previous: () => calls.push('prev'),
    })
    for (const m of ['media:playpause', 'media:next', 'media:previous', 'media:other']) listeners.forEach((l) => l({ data: m }))
    expect(calls).toEqual(['toggle', 'next', 'prev'])
    platform.setMediaSession(null)
    listeners.forEach((l) => l({ data: 'media:playpause' }))
    expect(calls).toHaveLength(3)
  })
})

describe('fullscreen in the Windows app', () => {
  it('asks the shell and follows its answer', async () => {
    const { fullscreen, listeners, posted } = await load(true)
    expect(fullscreen.fullscreenSupported).toBe(true)
    let changes = 0
    fullscreen.onChange(() => changes++)
    await fullscreen.enter()
    expect(posted).toEqual(['fullscreen:1'])
    expect(fullscreen.isActive()).toBe(false) // only the shell's report flips it
    listeners.forEach((l) => l({ data: 'fullscreen-changed:1' }))
    expect(fullscreen.isActive()).toBe(true)
    await fullscreen.exit()
    expect(posted).toEqual(['fullscreen:1', 'fullscreen:0'])
    listeners.forEach((l) => l({ data: 'fullscreen-changed:0' }))
    expect(fullscreen.isActive()).toBe(false)
    expect(changes).toBe(2)
  })
})
