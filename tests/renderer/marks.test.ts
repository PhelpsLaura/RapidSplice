import { describe, it, expect } from 'vitest'
import { canSwap, isValidRange } from '../../src/renderer/src/marks'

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

describe('canSwap', () => {
  it('is true only when In is after Out', () => {
    expect(canSwap(20, 10)).toBe(true)
    expect(canSwap(10, 10)).toBe(false)
    expect(canSwap(10, 20)).toBe(false)
  })

  it('is true when In is exactly 10 ms after Out, despite floating-point error', () => {
    expect(canSwap(10.01, 10)).toBe(true)
    expect(canSwap(0.11, 0.1)).toBe(true)
  })

  it('is false when In is less than 10 ms after Out, since the swap would still be invalid', () => {
    expect(canSwap(10.009, 10)).toBe(false)
    expect(canSwap(10.004, 10.001)).toBe(false)
  })
})
