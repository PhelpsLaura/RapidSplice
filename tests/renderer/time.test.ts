import { describe, it, expect } from 'vitest'
import { formatClockTime, formatDuration, formatTimestamp } from '../../src/renderer/src/time'

describe('formatTimestamp', () => {
  it('formats zero', () => {
    expect(formatTimestamp(0)).toBe('00:00:00.00')
  })

  it('formats hours, minutes, seconds and hundredths', () => {
    expect(formatTimestamp(3723.45)).toBe('01:02:03.45')
  })

  it('rounds to the hundredth before splitting', () => {
    expect(formatTimestamp(59.996)).toBe('00:01:00.00')
    expect(formatTimestamp(12.344)).toBe('00:00:12.34')
  })

  it('reads invalid input as zero', () => {
    expect(formatTimestamp(NaN)).toBe('00:00:00.00')
    expect(formatTimestamp(-1)).toBe('00:00:00.00')
    expect(formatTimestamp(Infinity)).toBe('00:00:00.00')
  })

  it('does not cap hours at two digits', () => {
    expect(formatTimestamp(100 * 3600)).toBe('100:00:00.00')
  })
})

describe('formatDuration', () => {
  it('rounds to whole seconds', () => {
    expect(formatDuration(38.2)).toBe('38s')
  })

  it('formats zero', () => {
    expect(formatDuration(0)).toBe('0s')
  })

  it('signs a negative value with U+2212', () => {
    expect(formatDuration(-38.2)).toBe('\u221238s')
  })

  it('drops the sign of a value that rounds to zero', () => {
    expect(formatDuration(-0.4)).toBe('0s')
  })

  it('rounds a negative half to the same magnitude as a positive one', () => {
    expect(formatDuration(38.5)).toBe('39s')
    expect(formatDuration(-38.5)).toBe('\u221239s')
  })

  it('rounds before splitting', () => {
    expect(formatDuration(59.6)).toBe('1m 0s')
  })

  it('adds minutes when needed', () => {
    expect(formatDuration(121)).toBe('2m 1s')
  })

  it('adds hours, keeping zero minutes', () => {
    expect(formatDuration(3605)).toBe('1h 0m 5s')
    expect(formatDuration(11521)).toBe('3h 12m 1s')
  })

  it('reads NaN and infinite input as zero', () => {
    expect(formatDuration(NaN)).toBe('0s')
    expect(formatDuration(Infinity)).toBe('0s')
    expect(formatDuration(-Infinity)).toBe('0s')
  })
})

describe('formatClockTime', () => {
  it('rounds to the nearest second', () => {
    expect(formatClockTime(12.4)).toBe('00:00:12')
    expect(formatClockTime(59.6)).toBe('00:01:00')
  })

  it('formats hours, minutes and seconds', () => {
    expect(formatClockTime(3725)).toBe('01:02:05')
  })

  it("doesn't cap hours at two digits", () => {
    expect(formatClockTime(100 * 3600)).toBe('100:00:00')
  })

  it.each([
    ['negative', -5],
    ['NaN', NaN],
    ['Infinity', Infinity]
  ])('reads 00:00:00 for %s input', (_, seconds) => {
    expect(formatClockTime(seconds)).toBe('00:00:00')
  })
})
