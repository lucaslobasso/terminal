import { describe, expect, it } from 'vitest'
import { sameProfile, shouldResetSession } from './gate-map'

describe('PIN gate -> Jellyfin profile mapping', () => {
  it('matches profile names case-insensitively and never empty ones', () => {
    expect(sameProfile('Kaiman', 'kaiman')).toBe(true)
    expect(sameProfile('kaiman', 'other')).toBe(false)
    expect(sameProfile('', '')).toBe(false)
    expect(sameProfile(null, 'a')).toBe(false)
  })

  it('drops a saved session only for a different PIN user mapped to another profile', () => {
    // new person, mapped, saved session is someone else's: reset
    expect(shouldResetSession('lucas', 'kai', 'lucas-jf', 'kaiman')).toBe(true)
    // first sign-in on this browser counts as new
    expect(shouldResetSession(null, 'kai', 'lucas-jf', 'kaiman')).toBe(true)
    // the saved session is already theirs
    expect(shouldResetSession('lucas', 'kai', 'Kaiman', 'kaiman')).toBe(false)
    // same person as last time chose another profile on purpose: leave it
    expect(shouldResetSession('kai', 'kai', 'lucas-jf', 'kaiman')).toBe(false)
    // no mapping: never reset
    expect(shouldResetSession('lucas', 'kai', 'lucas-jf', null)).toBe(false)
  })
})
