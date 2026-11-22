import { describe, it, expect, beforeEach, afterEach, vi, type MockInstance } from 'vitest'
import { render, fireEvent } from '@testing-library/react'
import { usePlaybackShortcuts } from './usePlaybackShortcuts'

// React reports act() warnings through console.error; fail on any of them
let consoleError: MockInstance<typeof console.error>
beforeEach(() => {
  consoleError = vi.spyOn(console, 'error')
})
afterEach(() => {
  // Restore even when the expect fails, or every later test inherits the spy
  try {
    expect(consoleError).not.toHaveBeenCalled()
  } finally {
    consoleError.mockRestore()
  }
})

function Shortcuts({ enabled, onToggle }: { enabled: boolean; onToggle: () => void }): null {
  usePlaybackShortcuts(enabled, onToggle)
  return null
}

// fireEvent returns false when the event was default-prevented
function space(init: KeyboardEventInit = {}): boolean {
  return fireEvent.keyDown(window, { key: ' ', ...init })
}

describe('usePlaybackShortcuts', () => {
  it('toggles once on Space and prevents its default', () => {
    const onToggle = vi.fn()
    render(<Shortcuts enabled onToggle={onToggle} />)
    expect(space()).toBe(false)
    expect(onToggle).toHaveBeenCalledTimes(1)
  })

  it('prevents a repeated Space without toggling', () => {
    const onToggle = vi.fn()
    render(<Shortcuts enabled onToggle={onToggle} />)
    expect(space({ repeat: true })).toBe(false)
    expect(onToggle).not.toHaveBeenCalled()
  })

  it('leaves Space with a modifier and other keys alone', () => {
    const onToggle = vi.fn()
    render(<Shortcuts enabled onToggle={onToggle} />)
    expect(space({ metaKey: true })).toBe(true)
    expect(space({ ctrlKey: true })).toBe(true)
    expect(space({ altKey: true })).toBe(true)
    expect(space({ isComposing: true })).toBe(true)
    expect(fireEvent.keyDown(window, { key: 'Enter' })).toBe(true)
    expect(fireEvent.keyDown(window, { key: 'i' })).toBe(true)
    expect(onToggle).not.toHaveBeenCalled()
  })

  it('does nothing while disabled', () => {
    const onToggle = vi.fn()
    render(<Shortcuts enabled={false} onToggle={onToggle} />)
    expect(space()).toBe(true)
    expect(onToggle).not.toHaveBeenCalled()
  })

  it('removes the listener when disabled', () => {
    const onToggle = vi.fn()
    const { rerender } = render(<Shortcuts enabled onToggle={onToggle} />)
    rerender(<Shortcuts enabled={false} onToggle={onToggle} />)
    expect(space()).toBe(true)
    expect(onToggle).not.toHaveBeenCalled()
  })

  it('calls the latest callback', () => {
    const first = vi.fn()
    const second = vi.fn()
    const { rerender } = render(<Shortcuts enabled onToggle={first} />)
    rerender(<Shortcuts enabled onToggle={second} />)
    space()
    expect(first).not.toHaveBeenCalled()
    expect(second).toHaveBeenCalledTimes(1)
  })
})
