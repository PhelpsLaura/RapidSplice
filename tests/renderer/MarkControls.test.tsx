import { describe, it, expect, beforeEach, afterEach, vi, type MockInstance } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import MarkControls from '../../src/renderer/src/MarkControls'
import type { Marks } from '../../src/renderer/src/marks'

const TOOLTIP = 'Out point must be at least 0.01 seconds after In point.'
const BOUNDS_TOOLTIP = 'In and Out must be within the video.'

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

// The duration defaults to one past every mark the tests use, so only the
// bounds tests are out of bounds
function renderControls(
  marks: Marks | null,
  duration = marks === null ? 0 : 200
): {
  onMarkIn: () => void
  onMarkOut: () => void
  onSwap: () => void
  onAddClip: () => void
} {
  const callbacks = { onMarkIn: vi.fn(), onMarkOut: vi.fn(), onSwap: vi.fn(), onAddClip: vi.fn() }
  render(<MarkControls marks={marks} duration={duration} {...callbacks} />)
  return callbacks
}

const inButton = (): HTMLElement => screen.getByRole('button', { name: /^In/ })
const outButton = (): HTMLElement => screen.getByRole('button', { name: /^Out/ })
const addClip = (): HTMLElement => screen.getByRole('button', { name: 'Add Clip' })
const swapButton = (): HTMLElement | null =>
  screen.queryByRole('button', { name: 'Swap In and Out' })
const swapSlot = (): Element | null => document.querySelector('.swap-slot')
const badge = (): HTMLElement => document.querySelector('.clip-duration-badge')!
const time = (button: HTMLElement): string =>
  button.querySelector('.mark-btn-time')?.textContent ?? ''

describe('MarkControls', () => {
  it('disables everything with no file, without the invalid style or tooltip', () => {
    renderControls(null)
    for (const button of [inButton(), outButton(), addClip()]) expect(button).toBeDisabled()
    expect(time(inButton())).toBe('00:00:00.00')
    expect(time(outButton())).toBe('00:00:00.00')
    expect(badge()).toHaveTextContent(/^0s$/)
    expect(document.querySelector('.invalid')).toBeNull()
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
    expect(addClip()).not.toHaveAttribute('aria-describedby')
  })

  it('shows a valid range and calls back on clicks', () => {
    const { onMarkIn, onMarkOut, onAddClip } = renderControls({ inPoint: 70, outPoint: 108.23 })
    expect(time(inButton())).toBe('00:01:10.00')
    expect(time(outButton())).toBe('00:01:48.23')
    expect(badge()).toHaveTextContent(/^38s$/)
    expect(document.querySelector('.invalid')).toBeNull()
    expect(addClip()).toBeEnabled()
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()

    fireEvent.click(inButton())
    expect(onMarkIn).toHaveBeenCalledTimes(1)
    fireEvent.click(outButton())
    expect(onMarkOut).toHaveBeenCalledTimes(1)
    fireEvent.click(addClip())
    expect(onAddClip).toHaveBeenCalledTimes(1)
  })

  it('shows In after Out as invalid, with the tooltip', () => {
    renderControls({ inPoint: 108.23, outPoint: 70 })
    expect(inButton()).toHaveClass('invalid')
    expect(outButton()).toHaveClass('invalid')
    expect(badge()).toHaveClass('invalid')
    expect(badge()).toHaveTextContent(/^\u221238s$/)
    expect(addClip()).toBeDisabled()

    const tooltip = screen.getByRole('tooltip')
    expect(tooltip).toHaveTextContent(TOOLTIP)
    expect(addClip()).toHaveAttribute('aria-describedby', tooltip.id)
    expect(addClip()).toHaveAccessibleDescription(TOOLTIP)
  })

  it('counts In = Out as invalid', () => {
    renderControls({ inPoint: 30, outPoint: 30 })
    expect(inButton()).toHaveClass('invalid')
    expect(badge()).toHaveClass('invalid')
    expect(badge()).toHaveTextContent(/^0s$/)
    expect(addClip()).toBeDisabled()
    expect(screen.getByRole('tooltip')).toHaveTextContent(TOOLTIP)
  })

  it('counts Out less than 10 ms after In as invalid', () => {
    renderControls({ inPoint: 10.001, outPoint: 10.004 })
    expect(inButton()).toHaveClass('invalid')
    expect(badge()).toHaveClass('invalid')
    expect(addClip()).toBeDisabled()
  })

  it.each([
    ['In is below 0', { inPoint: -1, outPoint: 60 }],
    ['Out is past the duration', { inPoint: 30, outPoint: 121 }]
  ])('shows an out-of-bounds range as invalid, with the bounds tooltip, when %s', (_, marks) => {
    renderControls(marks, 120)
    expect(inButton()).toHaveClass('invalid')
    expect(outButton()).toHaveClass('invalid')
    expect(badge()).toHaveClass('invalid')
    expect(addClip()).toBeDisabled()

    const tooltip = screen.getByRole('tooltip')
    expect(tooltip).toHaveTextContent(BOUNDS_TOOLTIP)
    expect(addClip()).toHaveAccessibleDescription(BOUNDS_TOOLTIP)
  })

  it('accepts a range exactly at 0 and at the duration', () => {
    renderControls({ inPoint: 0, outPoint: 120 }, 120)
    expect(document.querySelector('.invalid')).toBeNull()
    expect(addClip()).toBeEnabled()
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  })

  it('shows the range tooltip when the range is both too short and out of bounds', () => {
    renderControls({ inPoint: 121, outPoint: 121 }, 120)
    expect(addClip()).toBeDisabled()
    expect(screen.getByRole('tooltip')).toHaveTextContent(TOOLTIP)
  })

  it("doesn't offer a swap when the swapped range would be out of bounds", () => {
    renderControls({ inPoint: 121, outPoint: 60 }, 120)
    expect(swapButton()).toBeNull()
  })

  it('shows both shortcut hints', () => {
    renderControls({ inPoint: 0, outPoint: 10 })
    expect(inButton()).toHaveTextContent('Press I to set')
    expect(outButton()).toHaveTextContent('Press O to set')
    expect(inButton()).toHaveAttribute('aria-keyshortcuts', 'I')
    expect(outButton()).toHaveAttribute('aria-keyshortcuts', 'O')
  })

  it('offers a swap between In and Out only when In is after Out', () => {
    const { onSwap } = renderControls({ inPoint: 108.23, outPoint: 70 })
    const swap = swapButton()!
    expect(swapSlot()).toContainElement(swap)
    // Between the two mark buttons
    expect(inButton().nextElementSibling).toBe(swapSlot())
    expect(swapSlot()?.nextElementSibling).toBe(outButton())

    fireEvent.click(swap)
    expect(onSwap).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['valid', { inPoint: 70, outPoint: 108.23 }],
    ['In = Out', { inPoint: 30, outPoint: 30 }],
    ['In is less than 10 ms after Out', { inPoint: 30.005, outPoint: 30 }],
    ['no file', null]
  ])('keeps the swap slot empty when %s', (_, marks) => {
    renderControls(marks)
    expect(swapSlot()).toBeEmptyDOMElement()
    expect(swapButton()).toBeNull()
  })

  // jsdom doesn't turn a keydown into a click, so only the default is checked.
  // fireEvent returns false when the event was default-prevented.
  it('ignores a held Enter on Add Clip, but not a first press', () => {
    renderControls({ inPoint: 0, outPoint: 10 })
    expect(fireEvent.keyDown(addClip(), { key: 'Enter', repeat: false })).toBe(true)
    expect(fireEvent.keyDown(addClip(), { key: 'Enter', repeat: true })).toBe(false)
  })
})
