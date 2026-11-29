// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { errorMessage } from '../../src/shared/errors'

describe('errorMessage', () => {
  it("is an Error's message", () => {
    expect(errorMessage(new Error('disk full'))).toBe('disk full')
  })

  it('is a string as is', () => {
    expect(errorMessage('disk full')).toBe('disk full')
  })

  it('is any other value as a string', () => {
    expect(errorMessage(42)).toBe('42')
  })
})
