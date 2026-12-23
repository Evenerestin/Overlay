import { describe, expect, it } from 'vitest'
import type { GifKey } from '../../shared/types'
import { clusterVectors, findDuplicates, suggestFolders } from './vectorInsights'
import { normalize } from './vectorMath'

const key = (id: string): GifKey => ({ id, type: 'local' })
const vec = (...n: number[]) => normalize(new Float32Array(n))
const ids = (groups: GifKey[][]) => groups.map((g) => g.map((k) => k.id).sort())

describe('findDuplicates', () => {
  it('groups near-identical vectors as duplicates', () => {
    const groups = findDuplicates([
      { key: key('a'), vector: vec(1, 0) },
      { key: key('b'), vector: vec(1, 0.01) },
      { key: key('c'), vector: vec(0, 1) }
    ])
    expect(ids(groups)).toEqual([['a', 'b']])
  })

  it('duplicate groups are transitive', () => {
    const groups = findDuplicates(
      [
        { key: key('a'), vector: vec(1, 0) },
        { key: key('b'), vector: vec(1, 0.3) },
        { key: key('c'), vector: vec(1, 0.6) }
      ],
      0.95
    )
    // a~b and b~c are above threshold, a~c (cos ≈ 0.894) is not
    expect(ids(groups)).toEqual([['a', 'b', 'c']])
  })
})

describe('suggestFolders', () => {
  const m = (n: number, v: Float32Array) => Array.from({ length: n }, () => v)

  it('skips folders below minMembers', () => {
    const out = suggestFolders(vec(1, 0), [
      { folderId: 'small', members: m(2, vec(1, 0)) },
      { folderId: 'big', members: m(3, vec(1, 0)) }
    ])
    expect(out.map((s) => s.folderId)).toEqual(['big'])
  })

  it('sorts by score and applies limit', () => {
    const out = suggestFolders(
      vec(1, 0),
      [
        { folderId: 'low', members: m(3, vec(1, 0.6)) },
        { folderId: 'high', members: m(3, vec(1, 0.1)) },
        { folderId: 'mid', members: m(3, vec(1, 0.3)) }
      ],
      { limit: 2 }
    )
    expect(out.map((s) => s.folderId)).toEqual(['high', 'mid'])
    expect(out[0].score).toBeGreaterThan(out[1].score)
  })
})

describe('clusterVectors', () => {
  it('drops clusters smaller than minSize', () => {
    const groups = clusterVectors([
      { key: key('a'), vector: vec(1, 0) },
      { key: key('b'), vector: vec(1, 0.05) },
      { key: key('c'), vector: vec(0, 1) }
    ])
    expect(groups).toEqual([])
  })

  it('assigns each key at most once', () => {
    const vs = [
      { key: key('a'), vector: vec(1, 0) },
      { key: key('b'), vector: vec(1, 0.1) },
      { key: key('c'), vector: vec(1, 0.2) },
      { key: key('d'), vector: vec(0, 1) },
      { key: key('e'), vector: vec(0.1, 1) },
      { key: key('f'), vector: vec(0.2, 1) }
    ]
    const groups = clusterVectors(vs)
    const all = groups.flat().map((k) => k.id)
    expect(new Set(all).size).toBe(all.length)
    expect(ids(groups)).toEqual([
      ['a', 'b', 'c'],
      ['d', 'e', 'f']
    ])
  })
})
