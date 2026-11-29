import { describe, it, expect } from 'vitest'
import { canAddClip, canSwap, isValidRange, isWithinBounds } from '../../src/renderer/src/marks'

describe('isValidRange', () => {
  it('is valid when In is before Out', () => {
    expect(isValidRange(10, 20)).toBe(true)
  })

  it('is valid when Out is exactly 10 ms after In, despite floating-point error', () => {
    expect(isValidRange(10, 10.01)).toBe(true)
    expect(isValidRange(0.1, 0.11)).toBe(true)
  })

  it('is invalid when Out is less than 10 ms after In', () => {
    expect(isValidRange(10.001, 10.004)).toBe(false)
    expect(isValidRange(10, 10.009)).toBe(false)
  })

  it('is invalid when In equals Out', () => {
    expect(isValidRange(10, 10)).toBe(false)
  })

  it('is invalid when In is after Out', () => {
    expect(isValidRange(20, 10)).toBe(false)
  })
})

describe('isWithinBounds', () => {
  it('is in bounds when both marks are inside the video', () => {
    expect(isWithinBounds(10, 20, 120)).toBe(true)
  })

  it('is in bounds with In exactly at 0 and Out exactly at the duration', () => {
    expect(isWithinBounds(0, 120, 120)).toBe(true)
  })

  it('is in bounds within floating-point error of either edge', () => {
    expect(isWithinBounds(-1e-10, 120 + 1e-10, 120)).toBe(true)
  })

  it('is out of bounds when In is below 0', () => {
    expect(isWithinBounds(-1, 20, 120)).toBe(false)
    expect(isWithinBounds(-1e-6, 20, 120)).toBe(false)
  })

  it('is out of bounds when Out is past the duration', () => {
    expect(isWithinBounds(10, 121, 120)).toBe(false)
    expect(isWithinBounds(10, 120 + 1e-6, 120)).toBe(false)
  })

  it('is out of bounds when In is past the duration', () => {
    expect(isWithinBounds(121, 10, 120)).toBe(false)
    expect(isWithinBounds(120 + 1e-6, 10, 120)).toBe(false)
  })

  it('is out of bounds when Out is below 0', () => {
    expect(isWithinBounds(10, -1, 120)).toBe(false)
    expect(isWithinBounds(10, -1e-6, 120)).toBe(false)
  })

  it('checks each mark against both edges whichever order they are in', () => {
    expect(isWithinBounds(20, 10, 120)).toBe(true)
    expect(isWithinBounds(500, 10, 120)).toBe(false)
  })
})

describe('canAddClip', () => {
  it('is true when the range is valid and in bounds', () => {
    expect(canAddClip(0, 120, 120)).toBe(true)
  })

  it('is false when the range is invalid', () => {
    expect(canAddClip(20, 10, 120)).toBe(false)
  })

  it('is false when either mark is out of bounds', () => {
    expect(canAddClip(-1, 20, 120)).toBe(false)
    expect(canAddClip(10, 121, 120)).toBe(false)
  })
})

describe('canSwap', () => {
  it('is true only when In is after Out', () => {
    expect(canSwap(20, 10, 120)).toBe(true)
    expect(canSwap(10, 10, 120)).toBe(false)
    expect(canSwap(10, 20, 120)).toBe(false)
  })

  it('is true when In is exactly 10 ms after Out, despite floating-point error', () => {
    expect(canSwap(10.01, 10, 120)).toBe(true)
    expect(canSwap(0.11, 0.1, 120)).toBe(true)
  })

  it('is false when In is less than 10 ms after Out, since the swap would still be invalid', () => {
    expect(canSwap(10.009, 10, 120)).toBe(false)
    expect(canSwap(10.004, 10.001, 120)).toBe(false)
  })

  it('is false when the swapped range would be out of bounds', () => {
    expect(canSwap(121, 10, 120)).toBe(false)
    expect(canSwap(20, -1, 120)).toBe(false)
  })
})
