// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { assertNever } from '../../src/shared/assertNever'

describe('assertNever', () => {
  it('throws with the value in the message', () => {
    expect(() => assertNever({ kind: 'added-later' } as never)).toThrow(
      'Unexpected value: {"kind":"added-later"}'
    )
  })
})
