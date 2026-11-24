import '@testing-library/jest-dom/vitest'
import { afterEach, beforeEach, vi } from 'vitest'
import { cleanup } from '@testing-library/react'

// jsdom has no Blob URLs. Each test gets fresh fakes that hand out
// `blob:test-1`, `blob:test-2`, … so tests can tell which URL went where.
beforeEach(() => {
  let made = 0
  URL.createObjectURL = vi.fn(() => `blob:test-${++made}`)
  URL.revokeObjectURL = vi.fn()
})

afterEach(() => {
  cleanup()
})
