export function normalize(v: Float32Array): Float32Array {
  let sum = 0
  for (let i = 0; i < v.length; i++) sum += v[i] * v[i]
  const norm = Math.sqrt(sum)
  const out = new Float32Array(v.length)
  if (norm === 0) return out
  for (let i = 0; i < v.length; i++) out[i] = v[i] / norm
  return out
}

export function dot(a: Float32Array, b: Float32Array): number {
  const n = Math.min(a.length, b.length)
  let sum = 0
  for (let i = 0; i < n; i++) sum += a[i] * b[i]
  return sum
}

export function toBlob(v: Float32Array): Uint8Array {
  return new Uint8Array(v.buffer, v.byteOffset, v.byteLength)
}

/** Copies into a fresh ArrayBuffer so the Float32Array view is 4-byte aligned. */
export function fromBlob(b: Uint8Array): Float32Array {
  const copy = new ArrayBuffer(b.byteLength)
  new Uint8Array(copy).set(b)
  return new Float32Array(copy)
}

/** Mean of the vectors, L2-normalized. */
export function centroid(vs: Float32Array[]): Float32Array {
  if (vs.length === 0) return new Float32Array(0)
  const sum = new Float32Array(vs[0].length)
  for (const v of vs) for (let i = 0; i < sum.length; i++) sum[i] += v[i]
  for (let i = 0; i < sum.length; i++) sum[i] /= vs.length
  return normalize(sum)
}
