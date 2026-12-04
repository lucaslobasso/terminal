import { describe, expect, it } from 'vitest'
import { providersFromWire } from '../api/companion'
import { cardProviders, providerLabel } from './providers'

const P = (name: string, logo: string | null = 'https://l/' + name, kind: 'stream' | 'free' | 'ads' = 'stream') => ({ name, logoUrl: logo, kind })

describe('cardProviders', () => {
  it('shows nothing when unknown', () => {
    expect(cardProviders(undefined)).toEqual({ logos: [], more: 0 })
    expect(cardProviders([])).toEqual({ logos: [], more: 0 })
    expect(cardProviders([P('NoLogo', null)])).toEqual({ logos: [], more: 0 })
  })
  it('caps logos and counts the rest', () => {
    const r = cardProviders([P('a'), P('b', null), P('c'), P('d'), P('e'), P('f')], 3)
    expect(r.logos.map((p) => p.name)).toEqual(['a', 'c', 'd'])
    expect(r.more).toBe(2)
  })
})

describe('providerLabel', () => {
  it('marks free and ad-supported', () => {
    expect(providerLabel(P('HBO Max'))).toBe('HBO Max')
    expect(providerLabel(P('Pluto TV', null, 'free'))).toBe('Pluto TV (free)')
    expect(providerLabel(P('Tubi', null, 'ads'))).toBe('Tubi (with ads)')
  })
})

describe('providersFromWire', () => {
  it('drops junk, non-https logos and unknown kinds', () => {
    expect(providersFromWire(null)).toEqual([])
    expect(providersFromWire('x')).toEqual([])
    expect(providersFromWire([{ name: '' }, null, { logoUrl: 'https://x' }, { name: 'A', logoUrl: 'http://x/a.png', kind: 'weird' }, { name: 'B', logoUrl: 'https://x/b.png', kind: 'ads' }]))
      .toEqual([{ name: 'A', logoUrl: null, kind: 'stream' }, { name: 'B', logoUrl: 'https://x/b.png', kind: 'ads' }])
  })
})
