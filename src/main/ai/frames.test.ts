import { describe, expect, it } from 'vitest'
import { extractFrames } from './frames'

const ONE_PIXEL_GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64')

describe('extractFrames', () => {
  it('returns a PNG for a single-frame gif', async () => {
    const frames = await extractFrames(ONE_PIXEL_GIF, 3)
    expect(frames).toHaveLength(1)
    expect(frames[0].subarray(1, 4).toString()).toBe('PNG')
  })
})
