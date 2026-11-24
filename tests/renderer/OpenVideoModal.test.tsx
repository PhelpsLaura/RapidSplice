import { describe, it, expect, beforeEach, afterEach, vi, type MockInstance } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import OpenVideoModal from '../../src/renderer/src/OpenVideoModal'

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

const ERROR = "Can't play notes.txt. Choose a different file."

describe('OpenVideoModal', () => {
  it('shows the title and the Open button', () => {
    render(<OpenVideoModal onOpen={() => {}} error={null} />)
    expect(screen.getByRole('dialog', { name: 'Open a video to start' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open' })).toBeInTheDocument()
  })

  it('calls onOpen when Open is clicked', () => {
    const onOpen = vi.fn()
    render(<OpenVideoModal onOpen={onOpen} error={null} />)
    fireEvent.click(screen.getByRole('button', { name: 'Open' }))
    expect(onOpen).toHaveBeenCalledTimes(1)
  })

  it('focuses Open on mount', () => {
    render(<OpenVideoModal onOpen={() => {}} error={null} />)
    expect(screen.getByRole('button', { name: 'Open' })).toHaveFocus()
  })

  it('shows the error only when there is one', () => {
    const { rerender } = render(<OpenVideoModal onOpen={() => {}} error={null} />)
    expect(screen.queryByText(ERROR)).not.toBeInTheDocument()
    rerender(<OpenVideoModal onOpen={() => {}} error={ERROR} />)
    expect(screen.getByText(ERROR)).toBeInTheDocument()
  })

  it('has one button and stays open on Escape and backdrop clicks', () => {
    const onOpen = vi.fn()
    const { container } = render(<OpenVideoModal onOpen={onOpen} error={null} />)
    expect(screen.getAllByRole('button')).toHaveLength(1)

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    fireEvent.click(container.querySelector('.modal-backdrop')!)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(onOpen).not.toHaveBeenCalled()
  })
})
