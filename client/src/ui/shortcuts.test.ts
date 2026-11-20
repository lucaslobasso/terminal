import { describe, expect, it } from 'vitest'
import { isSearchShortcut } from './shortcuts'

const base = { altKey: true, ctrlKey: false, metaKey: false, shiftKey: false }

describe('isSearchShortcut', () => {
  it('matches Alt+L by key, code or keyCode', () => {
    expect(isSearchShortcut({ ...base, key: 'l' })).toBe(true)
    expect(isSearchShortcut({ ...base, key: 'L' })).toBe(true)
    expect(isSearchShortcut({ ...base, key: '¬', code: 'KeyL' })).toBe(true)
    expect(isSearchShortcut({ ...base, keyCode: 76 })).toBe(true)
  })

  it('needs Alt and no other modifier', () => {
    expect(isSearchShortcut({ ...base, altKey: false, key: 'l' })).toBe(false)
    expect(isSearchShortcut({ ...base, ctrlKey: true, key: 'l' })).toBe(false)
    expect(isSearchShortcut({ ...base, metaKey: true, key: 'l' })).toBe(false)
    expect(isSearchShortcut({ ...base, shiftKey: true, key: 'L' })).toBe(false)
  })

  it('ignores other keys', () => {
    expect(isSearchShortcut({ ...base, key: 'k', code: 'KeyK', keyCode: 75 })).toBe(false)
    expect(isSearchShortcut({ ...base })).toBe(false)
  })
})
