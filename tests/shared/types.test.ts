// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { nonEmpty } from '../../src/shared/types'

describe('nonEmpty', () => {
  it('returns null for an empty array', () => {
    expect(nonEmpty([])).toBeNull()
  })

  it('returns an equal copy of a non-empty array', () => {
    const items = [1, 2, 3]
    const result = nonEmpty(items)
    expect(result).toEqual(items)
    expect(result).not.toBe(items)
  })
})
