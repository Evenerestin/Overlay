import { describe, expect, it } from 'vitest'
import { RRF_K, reciprocalRankFusion } from './rrf'

describe('reciprocalRankFusion', () => {
  it('sums 1 / (k + rank) over the lists, with 1-based ranks', () => {
    const scores = reciprocalRankFusion([['a', 'b'], ['b']])
    expect(RRF_K).toBe(60)
    expect(scores.get('a')).toBeCloseTo(1 / 61)
    expect(scores.get('b')).toBeCloseTo(1 / 62 + 1 / 61)
  })

  it('ranks an item that is 1st in two lists above an item that is 1st in one', () => {
    const scores = reciprocalRankFusion([['both'], ['both'], ['one']])
    expect(scores.get('both')!).toBeGreaterThan(scores.get('one')!)
  })

  it('keeps an item that is present in only one list', () => {
    const scores = reciprocalRankFusion([['a'], ['a'], ['lonely']])
    expect([...scores.keys()]).toEqual(['a', 'lonely'])
  })

  it('returns an empty map for empty lists', () => {
    expect(reciprocalRankFusion([]).size).toBe(0)
    expect(reciprocalRankFusion([[], []]).size).toBe(0)
  })
})
