import { describe, it, expect } from 'vitest'
import type { AbsolutePath, Clip, ClipId } from '../../src/shared/types'
import { clipCountLabel, totalDuration } from '../../src/renderer/src/clipSummary'

function clip(id: string, startTime: number, endTime: number): Clip {
  return { id: id as ClipId, sourceFile: '/videos/a.mp4' as AbsolutePath, startTime, endTime }
}

describe('clipCountLabel', () => {
  it('is singular for one clip', () => {
    expect(clipCountLabel([clip('a', 0, 1)])).toBe('1 clip')
  })

  it('is plural for several clips', () => {
    expect(clipCountLabel([clip('a', 0, 1), clip('b', 2, 3), clip('c', 4, 5)])).toBe('3 clips')
  })
})

describe('totalDuration', () => {
  it('is the sum of the unrounded durations', () => {
    expect(totalDuration([clip('a', 0, 1.25), clip('b', 10, 12.5), clip('c', 3, 3.25)])).toBe(4)
  })
})
