import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LocalExtras, resolveJellyfinUrl } from './companion'

describe('resolveJellyfinUrl', () => {
  it('keeps a full address as it is, minus trailing slashes', () => {
    expect(resolveJellyfinUrl('http://192.168.1.10:7335', 'http://192.168.1.10:8096/')).toBe('http://192.168.1.10:8096')
  })

  it('puts a port-only address on the host the companion was reached on', () => {
    expect(resolveJellyfinUrl('http://192.168.0.5:7335', ':8096')).toBe('http://192.168.0.5:8096')
    expect(resolveJellyfinUrl('http://nas.local:7335', ':8096')).toBe('http://nas.local:8096')
    expect(resolveJellyfinUrl('https://media.example.com', ':8920')).toBe('https://media.example.com:8920')
    expect(resolveJellyfinUrl('http://localhost:5173/some/path', ':8096')).toBe('http://localhost:8096')
  })

  it('handles IPv6 hosts', () => {
    expect(resolveJellyfinUrl('http://[fe80::1]:7335', ':8096')).toBe('http://[fe80::1]:8096')
  })

  it('gives up on empty values or a base it cannot read', () => {
    expect(resolveJellyfinUrl('http://x:7335', '')).toBeNull()
    expect(resolveJellyfinUrl('not a url', ':8096')).toBeNull()
  })
})

describe('LocalExtras', () => {
  const store: { [k: string]: string } = {}
  const g = globalThis as unknown as { localStorage?: unknown }

  beforeEach(() => {
    for (const k of Object.keys(store)) delete store[k]
    g.localStorage = {
      getItem: (k: string) => (k in store ? store[k] : null),
      setItem: (k: string, v: string) => { store[k] = v },
      removeItem: (k: string) => { delete store[k] },
    }
  })
  afterEach(() => { delete g.localStorage })

  it('reports no capabilities', async () => {
    expect(await new LocalExtras().capabilities()).toEqual({
      delete: false, trailers: false, recaps: false, autoRemove: false, isAdmin: false,
    })
  })

  it('stores hidden entries on the device', async () => {
    const x = new LocalExtras()
    expect(await x.hidden()).toEqual([])
    await x.hide('a')
    await x.hide('b')
    await x.hide('a')
    const list = await x.hidden()
    expect(list.map((h) => h.itemId).sort()).toEqual(['a', 'b'])
    expect(isNaN(Date.parse(list[0].hiddenAt))).toBe(false)
    await x.unhide('a')
    expect((await new LocalExtras().hidden()).map((h) => h.itemId)).toEqual(['b'])
  })

  it('does not support server features', async () => {
    const x = new LocalExtras()
    expect(await x.keep()).toEqual([])
    expect(await x.trailers()).toEqual({ local: 0, remote: [] })
    expect(await x.recaps()).toEqual([])
    await expect(x.deleteItem()).rejects.toThrow(/Reel server/)
    await expect(x.setKeep()).rejects.toThrow(/Reel server/)
  })
})
