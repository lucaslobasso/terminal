import { describe, expect, it } from 'vitest'
import { resolveJellyfinUrl } from './companion'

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
