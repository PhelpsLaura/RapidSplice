import { describe, it, expect, beforeEach, afterEach, vi, type MockInstance } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import type { AbsolutePath, Clip, ClipId } from '../../src/shared/types'
import ClipCard from '../../src/renderer/src/ClipCard'
import type { Direction, Thumbnail } from '../../src/renderer/src/store'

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

const NAME = 'recording-2026-11-20-a-very-long-name.mp4'
const clip: Clip = {
  id: 'a' as ClipId,
  sourceFile: `/Users/me/Videos/${NAME}` as AbsolutePath,
  startTime: 12.4,
  endTime: 50.3
}
const URL_A = 'blob:test-a'

function renderCard(options: { thumbnail?: Thumbnail; isFirst?: boolean; isLast?: boolean } = {}): {
  onMove: (id: ClipId, direction: Direction) => void
  onRemove: (id: ClipId) => void
} {
  const callbacks = { onMove: vi.fn(), onRemove: vi.fn() }
  render(
    <ClipCard
      clip={clip}
      thumbnail={options.thumbnail ?? { status: 'loading' }}
      isFirst={options.isFirst ?? false}
      isLast={options.isLast ?? false}
      {...callbacks}
    />
  )
  return callbacks
}

const left = (): HTMLElement => screen.getByRole('button', { name: 'Move Clip Left' })
const right = (): HTMLElement => screen.getByRole('button', { name: 'Move Clip Right' })
const remove = (): HTMLElement => screen.getByRole('button', { name: 'Remove Clip' })
const thumb = (): Element => document.querySelector('.clip-thumb')!

describe('ClipCard', () => {
  it('shows a loading thumbnail', () => {
    renderCard({ thumbnail: { status: 'loading' } })
    expect(thumb()).toHaveClass('clip-thumb--loading')
    expect(thumb()).toHaveTextContent('Loading…')
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
  })

  it('shows a failed thumbnail', () => {
    renderCard({ thumbnail: { status: 'failed' } })
    expect(thumb()).not.toHaveClass('clip-thumb--loading')
    expect(thumb()).not.toHaveClass('clip-thumb--loaded')
    expect(thumb()).toHaveTextContent('No thumbnail available')
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
  })

  it('shows a loaded thumbnail as an image of the start frame', () => {
    renderCard({ thumbnail: { status: 'ready', url: URL_A } })
    expect(thumb()).toHaveClass('clip-thumb--loaded')
    const img = screen.getByRole('img', { name: 'Frame at 00:00:12' })
    expect(img).toHaveAttribute('src', URL_A)
    expect(thumb()).toContainElement(img)
  })

  it('shows the filename with its full name on hover and the duration, but no times', () => {
    renderCard()
    const filename = document.querySelector('.clip-filename')!
    expect(filename).toHaveTextContent(NAME)
    expect(filename).toHaveAttribute('title', NAME)
    expect(document.querySelector('.clip-card')).not.toHaveTextContent('00:00:50')
    expect(document.querySelector('.clip-duration')).toHaveTextContent(/^38s$/)
  })

  it('disables ← on the first card', () => {
    renderCard({ isFirst: true })
    expect(left()).toBeDisabled()
    expect(right()).toBeEnabled()
    expect(remove()).toBeEnabled()
  })

  it('disables → on the last card', () => {
    renderCard({ isLast: true })
    expect(left()).toBeEnabled()
    expect(right()).toBeDisabled()
    expect(remove()).toBeEnabled()
  })

  it('enables both arrows on a middle card', () => {
    renderCard()
    expect(left()).toBeEnabled()
    expect(right()).toBeEnabled()
    expect(remove()).toBeEnabled()
  })

  it('disables both arrows on a single card', () => {
    renderCard({ isFirst: true, isLast: true })
    expect(left()).toBeDisabled()
    expect(right()).toBeDisabled()
    expect(remove()).toBeEnabled()
  })

  it('calls back once for each button with the clip id', () => {
    const { onMove, onRemove } = renderCard()
    fireEvent.click(left())
    expect(onMove).toHaveBeenCalledTimes(1)
    expect(onMove).toHaveBeenLastCalledWith('a', -1)
    fireEvent.click(right())
    expect(onMove).toHaveBeenCalledTimes(2)
    expect(onMove).toHaveBeenLastCalledWith('a', 1)
    fireEvent.click(remove())
    expect(onRemove).toHaveBeenCalledTimes(1)
    expect(onRemove).toHaveBeenCalledWith('a')
  })
})
