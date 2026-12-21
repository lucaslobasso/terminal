import { describe, expect, it } from 'vitest'
import { onDeepLink } from './transit/src/shell/shell'
import { deepLinkRoute, deepLinkStack } from './deep-link'

describe('deepLinkRoute', () => {
  it('maps play to the player and open to the detail page', () => {
    expect(deepLinkRoute('{"a":"play","id":"e6"}')).toEqual({ name: 'player', id: 'e6' })
    expect(deepLinkRoute('{"a":"open","id":"abc-123"}')).toEqual({ name: 'detail', id: 'abc-123' })
  })

  it('ignores unknown actions, missing or odd ids and junk', () => {
    expect(deepLinkRoute('{"a":"queue","id":"e6"}')).toBeNull()
    expect(deepLinkRoute('{"a":"play"}')).toBeNull()
    expect(deepLinkRoute('{"a":"play","id":"../x"}')).toBeNull()
    expect(deepLinkRoute('not json')).toBeNull()
    expect(deepLinkRoute(null)).toBeNull()
  })
})

describe('deepLinkStack', () => {
  it('puts Home underneath whatever was open', () => {
    expect(deepLinkStack([{ name: 'settings' }], { name: 'player', id: 'e6' }))
      .toEqual([{ name: 'home' }, { name: 'player', id: 'e6' }])
    expect(deepLinkStack([{ name: 'home' }, { name: 'detail', id: 's1' }, { name: 'player', id: 'e1' }], { name: 'detail', id: 's2' }))
      .toEqual([{ name: 'home' }, { name: 'detail', id: 's2' }])
  })

  it('does nothing when that screen is already on top', () => {
    expect(deepLinkStack([{ name: 'home' }, { name: 'player', id: 'e6' }], { name: 'player', id: 'e6' })).toBeNull()
    expect(deepLinkStack([{ name: 'home' }, { name: 'detail', id: 'e6' }], { name: 'player', id: 'e6' })).not.toBeNull()
  })
})

describe('shell wiring', () => {
  it('hands the pending launch link over at once, then later clicks', () => {
    // A fake SHELL_VERSION 3 loader, as boot.js exposes it.
    let pending: string | null = '{"a":"play","id":"e6"}'
    let listener: ((d: string) => void) | null = null
    const win = {
      __transitShell: {
        shell: 3,
        install() {},
        onDeepLink(cb: (d: string) => void) {
          listener = cb
          if (pending) { const p = pending; pending = null; cb(p) }
          return () => { listener = null }
        },
      },
    }
    const got: unknown[] = []
    const off = onDeepLink((d) => got.push(deepLinkRoute(d)), win)
    listener!('{"a":"open","id":"m2"}')
    off()
    expect(listener).toBeNull()
    expect(got).toEqual([{ name: 'player', id: 'e6' }, { name: 'detail', id: 'm2' }])
  })

  it('is a no-op without a shell', () => {
    expect(onDeepLink(() => undefined, {})).toBeTypeOf('function')
  })
})
