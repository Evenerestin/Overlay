import { describe, expect, it } from 'vitest'
import { centroid, dot, fromBlob, normalize, toBlob } from './vectorMath'

describe('vectorMath', () => {
  it('normalizes [3,4] to [0.6,0.8]', () => {
    const n = normalize(new Float32Array([3, 4]))
    expect(n[0]).toBeCloseTo(0.6)
    expect(n[1]).toBeCloseTo(0.8)
  })

  it('dot of identical normalized vectors is ~1', () => {
    const n = normalize(new Float32Array([1, 2, 3]))
    expect(dot(n, n)).toBeCloseTo(1)
  })

  it('round-trips through blob element by element', () => {
    const v = new Float32Array([0.1, -2.5, 3.75, 1e-3])
    const back = fromBlob(toBlob(v))
    expect(back.length).toBe(v.length)
    for (let i = 0; i < v.length; i++) expect(back[i]).toBe(v[i])
  })

  it('fromBlob handles unaligned byteOffset views', () => {
    const v = new Float32Array([1, 2])
    const buf = new Uint8Array(v.byteLength + 1)
    buf.set(toBlob(v), 1)
    const back = fromBlob(buf.subarray(1))
    expect(Array.from(back)).toEqual([1, 2])
  })

  it('centroid of [1,0],[0,1] is ~[0.7071,0.7071]', () => {
    const c = centroid([new Float32Array([1, 0]), new Float32Array([0, 1])])
    expect(c[0]).toBeCloseTo(0.7071, 3)
    expect(c[1]).toBeCloseTo(0.7071, 3)
  })
})
