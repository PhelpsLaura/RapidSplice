import {
  describe,
  it,
  expect,
  beforeEach,
  afterEach,
  vi,
  type Mock,
  type MockInstance
} from 'vitest'
import { render, fireEvent } from '@testing-library/react'
import { usePlaybackShortcuts } from '../../src/renderer/src/usePlaybackShortcuts'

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

interface ShortcutsProps {
  enabled: boolean
  onToggle: () => void
  onMarkIn?: () => void
  onMarkOut?: () => void
}

function Shortcuts({
  enabled,
  onToggle,
  onMarkIn = () => {},
  onMarkOut = () => {}
}: ShortcutsProps): null {
  usePlaybackShortcuts(enabled, { togglePlay: onToggle, markIn: onMarkIn, markOut: onMarkOut })
  return null
}

function renderAll(enabled = true): Record<'togglePlay' | 'markIn' | 'markOut', Mock<() => void>> {
  const togglePlay = vi.fn<() => void>()
  const markIn = vi.fn<() => void>()
  const markOut = vi.fn<() => void>()
  render(
    <Shortcuts enabled={enabled} onToggle={togglePlay} onMarkIn={markIn} onMarkOut={markOut} />
  )
  return { togglePlay, markIn, markOut }
}

// fireEvent returns false when the event was default-prevented
function space(init: KeyboardEventInit = {}): boolean {
  return fireEvent.keyDown(window, { key: ' ', ...init })
}

function key(key: string, init: KeyboardEventInit = {}): boolean {
  return fireEvent.keyDown(window, { key, ...init })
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
    expect(fireEvent.keyDown(window, { key: 'p' })).toBe(true)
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

  it.each(['i', 'I'])('marks In once on %s and prevents its default', (letter) => {
    const { togglePlay, markIn, markOut } = renderAll()
    expect(key(letter)).toBe(false)
    expect(markIn).toHaveBeenCalledTimes(1)
    expect(markOut).not.toHaveBeenCalled()
    expect(togglePlay).not.toHaveBeenCalled()
  })

  it.each(['o', 'O'])('marks Out once on %s and prevents its default', (letter) => {
    const { togglePlay, markIn, markOut } = renderAll()
    expect(key(letter)).toBe(false)
    expect(markOut).toHaveBeenCalledTimes(1)
    expect(markIn).not.toHaveBeenCalled()
    expect(togglePlay).not.toHaveBeenCalled()
  })

  it('prevents a repeated I or O without marking', () => {
    const { markIn, markOut } = renderAll()
    expect(key('i', { repeat: true })).toBe(false)
    expect(key('o', { repeat: true })).toBe(false)
    expect(markIn).not.toHaveBeenCalled()
    expect(markOut).not.toHaveBeenCalled()
  })

  it('leaves I with a modifier alone', () => {
    const { markIn } = renderAll()
    expect(key('i', { metaKey: true })).toBe(true)
    expect(key('i', { ctrlKey: true })).toBe(true)
    expect(key('i', { altKey: true })).toBe(true)
    expect(key('i', { isComposing: true })).toBe(true)
    expect(markIn).not.toHaveBeenCalled()
  })

  it('leaves I and O alone while disabled', () => {
    const { markIn, markOut } = renderAll(false)
    expect(key('i')).toBe(true)
    expect(key('o')).toBe(true)
    expect(markIn).not.toHaveBeenCalled()
    expect(markOut).not.toHaveBeenCalled()
  })

  it('calls only togglePlay on Space', () => {
    const { togglePlay, markIn, markOut } = renderAll()
    space()
    expect(togglePlay).toHaveBeenCalledTimes(1)
    expect(markIn).not.toHaveBeenCalled()
    expect(markOut).not.toHaveBeenCalled()
  })
})
