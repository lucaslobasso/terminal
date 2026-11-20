import { describe, expect, it } from 'vitest'
import { migrateLegacyKeys } from './store'
import type { StorageLike } from './store'

/** A Storage stand-in over a plain object, with keys in insertion order. */
function memory(init: { [k: string]: string }): StorageLike & { data: { [k: string]: string } } {
  const data: { [k: string]: string } = {}
  for (const k in init) data[k] = init[k]
  return {
    data,
    get length() { return Object.keys(data).length },
    key: (i) => Object.keys(data)[i] || null,
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => { data[k] = v },
    removeItem: (k) => { delete data[k] },
  }
}

describe('migrateLegacyKeys', () => {
  it('moves every reel.* key to terminal.* and removes the old one', () => {
    const s = memory({
      'reel.connection': '{"companionUrl":"http://nas:7335"}',
      'reel.deviceId': '"reel-abc-123"',
      'reel.tracks.s1': '{"audio":"jpn"}',
      'other.key': '"x"',
    })
    expect(migrateLegacyKeys(s)).toBe(3)
    expect(s.data).toEqual({
      'other.key': '"x"',
      'terminal.connection': '{"companionUrl":"http://nas:7335"}',
      // The device id keeps its old value, so Jellyfin still sees the same device.
      'terminal.deviceId': '"reel-abc-123"',
      'terminal.tracks.s1': '{"audio":"jpn"}',
    })
  })

  it('never overwrites a key that already exists under the new prefix', () => {
    const s = memory({ 'terminal.address': '"new"', 'reel.address': '"old"' })
    migrateLegacyKeys(s)
    expect(s.data).toEqual({ 'terminal.address': '"new"' })
  })

  it('does nothing without old keys, and survives a broken storage', () => {
    const s = memory({ 'terminal.address': '"a"' })
    expect(migrateLegacyKeys(s)).toBe(0)
    expect(s.data).toEqual({ 'terminal.address': '"a"' })
    const broken = memory({})
    broken.key = () => { throw new Error('denied') }
    Object.defineProperty(broken, 'length', { get: () => 1 })
    expect(migrateLegacyKeys(broken)).toBe(0)
  })
})
