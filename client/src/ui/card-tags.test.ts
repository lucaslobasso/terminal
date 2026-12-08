import { describe, expect, it } from 'vitest'
import type { VNode } from 'preact'
import { CardTags, streamingBadge, streamingConfirmText } from './card-tags'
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

describe('streamingBadge', () => {
  it('is nothing without services', () => {
    expect(streamingBadge(undefined)).toBeNull()
    expect(streamingBadge([])).toBeNull()
  })
  it('names the first service, counts the rest and lists all in the title', () => {
    expect(streamingBadge(['Netflix'])).toEqual({ text: 'Netflix', title: 'On Netflix' })
    expect(streamingBadge(['Netflix', 'Max', 'Disney Plus'])).toEqual({ text: 'Netflix +2', title: 'On Netflix, Max, Disney Plus' })
  })
  it('words the confirm with the first service', () => {
    expect(streamingConfirmText(['Netflix', 'Max'])).toBe('On Netflix \u2014 add anyway?')
  })
})

describe('CardTags', () => {
  it('renders nothing when there is nothing to say', () => {
    expect(CardTags({})).toBeNull()
    expect(CardTags({ rating: null, streamingOn: [] })).toBeNull()
    expect(CardTags({ rating: 0 })).toBeNull()
  })
  it('shows the Letterboxd average with the scrim badge', () => {
    const s = spans(CardTags({ rating: 3.84 }))
    expect(s).toHaveLength(1)
    expect(s[0].props.class).toBe('badge badge-scrim no-liga')
    expect(s[0].props.children).toBe('\u2605 3.8')
  })
  it('shows the streaming flag with the secondary badge and a title', () => {
    const s = spans(CardTags({ streamingOn: ['Netflix', 'Max'] }))
    expect(s).toHaveLength(1)
    expect(s[0].props.class).toBe('badge badge-secondary')
    expect(s[0].props.children).toBe('Netflix +1')
    expect(s[0].props.title).toBe('On Netflix, Max')
  })
  it('puts rating, streaming flag and extra tags in that order', () => {
    const extra = { type: 'span', props: { class: 'badge badge-secondary', children: 'Auto' } } as unknown as VNode
    const s = spans(CardTags({ rating: 4, streamingOn: ['Netflix'], children: extra }))
    expect(s.map((x) => x.props.children)).toEqual(['\u2605 4.0', 'Netflix', 'Auto'])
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
