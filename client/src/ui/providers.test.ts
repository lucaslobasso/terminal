import { describe, expect, it } from 'vitest'
import { providersFromWire } from '../api/companion'
import { providerLabel } from './providers'

const P = (name: string, logo: string | null = 'https://l/' + name, kind: 'stream' | 'free' | 'ads' = 'stream') => ({ id: 1, name, logoUrl: logo, kind })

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
      .toEqual([{ id: 0, name: 'A', logoUrl: null, kind: 'stream' }, { id: 0, name: 'B', logoUrl: 'https://x/b.png', kind: 'ads' }])
    expect(providersFromWire([{ id: 8, name: 'Netflix', kind: 'stream' }])[0].id).toBe(8)
  })
})
