// Styled ASS/SSA subtitles in the browser, drawn by JASSUB (libass in WebAssembly) over a
// <video>. The TV build never contains JASSUB: Chromium 63 lacks what it needs, and the
// Tizen bundle is a single IIFE file, so the import sits behind the __TIZEN__ constant and
// is compiled out there.

declare const __TIZEN__: boolean

export interface StyledSubs {
  destroy(): void
}

/** How long the renderer may take to start before the plain-text fallback is used. */
const READY_TIMEOUT_MS = 8000

/** Resolves to null when styled rendering is not available; the caller then draws plain text. */
export async function startStyledSubs(video: HTMLVideoElement, subUrl: string, fonts: string[]): Promise<StyledSubs | null> {
  if (!__TIZEN__) {
    try {
      const mod = await import('jassub')
      const JASSUB = mod.default
      const inst = new JASSUB({ video, subUrl, fonts })
      const stop = () => {
        // destroy() rethrows a failed start; there is nothing left to clean up then.
        inst.destroy().then(undefined, () => undefined)
      }
      const ok = await new Promise<boolean>((resolve) => {
        const timer = window.setTimeout(() => resolve(false), READY_TIMEOUT_MS)
        inst.ready.then(
          () => { window.clearTimeout(timer); resolve(true) },
          () => { window.clearTimeout(timer); resolve(false) },
        )
      })
      if (!ok) {
        stop()
        return null
      }
      return { destroy: stop }
    } catch (e) {
      return null
    }
  }
  return null
}
