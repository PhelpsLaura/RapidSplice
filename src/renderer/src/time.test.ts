import { describe, it, expect } from 'vitest'
import { formatTimestamp } from './time'

describe('formatTimestamp', () => {
  it('formats zero', () => {
    expect(formatTimestamp(0)).toBe('00:00:00.000')
  })

  it('formats hours, minutes, seconds and milliseconds', () => {
    expect(formatTimestamp(3723.45)).toBe('01:02:03.450')
  })

  it('rounds to the millisecond before splitting', () => {
    expect(formatTimestamp(59.9996)).toBe('00:01:00.000')
  })

  it('reads invalid input as zero', () => {
    expect(formatTimestamp(NaN)).toBe('00:00:00.000')
    expect(formatTimestamp(-1)).toBe('00:00:00.000')
    expect(formatTimestamp(Infinity)).toBe('00:00:00.000')
  })

  it('does not cap hours at two digits', () => {
    expect(formatTimestamp(100 * 3600)).toBe('100:00:00.000')
  })
})
