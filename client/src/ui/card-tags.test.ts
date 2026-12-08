import { describe, expect, it } from 'vitest'
import type { VNode } from 'preact'
import { CardTags, ratingTagText, streamingConfirmText } from './card-tags'
import { ratingChips } from './ratings'
import { isMine } from './where-to-watch'

/** The elements of a rendered tree, flattened (no DOM in the node test environment). */
function flat(n: unknown): VNode[] {
  if (!n || typeof n !== 'object') return []
  if (Array.isArray(n)) return n.reduce((a: VNode[], c) => a.concat(flat(c)), [])
  const v = n as VNode<{ children?: unknown }>
  return [v].concat(flat(v.props && v.props.children))
}
const spans = (n: unknown) => flat(n).filter((v) => v.type === 'span') as VNode<{ class: string; title?: string; children: string }>[]

describe('streamingConfirmText', () => {
  it('words the confirm with the first service', () => {
    expect(streamingConfirmText(['Netflix', 'Max'])).toBe('On Netflix — add anyway?')
  })
})

describe('CardTags', () => {
  it('renders nothing when there is nothing to say', () => {
    expect(CardTags({})).toBeNull()
    expect(CardTags({ rating: null, tmdbRating: null })).toBeNull()
    expect(CardTags({ rating: 0, tmdbRating: 0 })).toBeNull()
  })
  it('shows the Letterboxd average with the scrim badge', () => {
    const s = spans(CardTags({ rating: 3.84, tmdbRating: 7.4 }))
    expect(s).toHaveLength(1)
    expect(s[0].props.class).toBe('badge badge-scrim no-liga')
    expect(s[0].props.children).toBe('★ 3.8')
  })
  it('falls back to the TMDB rating', () => {
    expect(ratingTagText(null, 7.43)).toBe('TMDB 7.4')
    expect(ratingTagText(undefined, 8)).toBe('TMDB 8.0')
    expect(spans(CardTags({ rating: null, tmdbRating: 6.1 }))[0].props.children).toBe('TMDB 6.1')
  })
  it('never shows a streaming flag, and puts extra tags after the rating', () => {
    const extra = { type: 'span', props: { class: 'badge badge-secondary', children: 'Auto' } } as unknown as VNode
    const s = spans(CardTags({ rating: 4, children: extra }))
    expect(s.map((x) => x.props.children)).toEqual(['★ 4.0', 'Auto'])
  })
})

describe('ratingChips', () => {
  it('shows TMDB and Letterboxd when known', () => {
    expect(ratingChips(7.43, 3.8).map((c) => c.text)).toEqual(['TMDB 7.4', 'Letterboxd 3.8'])
    expect(ratingChips(null, 3.8).map((c) => c.text)).toEqual(['Letterboxd 3.8'])
    expect(ratingChips(undefined, 0)).toEqual([])
  })
})

describe('isMine', () => {
  it('matches the provider against the user services by name', () => {
    expect(isMine({ id: 8, name: 'Netflix', logoUrl: null, kind: 'stream' }, ['Netflix'])).toBe(true)
    expect(isMine({ id: 9, name: 'Max', logoUrl: null, kind: 'stream' }, ['Netflix'])).toBe(false)
    expect(isMine({ id: 9, name: 'Max', logoUrl: null, kind: 'stream' }, undefined)).toBe(false)
  })
})
