import { describe, it, expect, beforeEach, afterEach, vi, type MockInstance } from 'vitest'
import { act, render, screen, fireEvent, within } from '@testing-library/react'
import type { AbsolutePath, Clip, ClipId } from '../../src/shared/types'
import ClipSequence from '../../src/renderer/src/ClipSequence'
import { fileName } from '../../src/renderer/src/fileName'
import { useStore, type Direction, type Thumbnail } from '../../src/renderer/src/store'

// Each card calls fileName once per render, so its calls count card renders
vi.mock('../../src/renderer/src/fileName', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/renderer/src/fileName')>()
  return { fileName: vi.fn(actual.fileName) }
})

// React reports act() warnings through console.error; fail on any of them
let consoleError: MockInstance<typeof console.error>
// jsdom has no scrollIntoView
const scrollIntoView = vi.fn<Element['scrollIntoView']>()
beforeEach(() => {
  consoleError = vi.spyOn(console, 'error')
  Element.prototype.scrollIntoView = scrollIntoView
  useStore.setState(useStore.getInitialState(), true)
})
afterEach(() => {
  // Restore even when the expect fails, or every later test inherits the spy
  try {
    expect(consoleError).not.toHaveBeenCalled()
  } finally {
    consoleError.mockRestore()
  }
})

function makeClip(id: string, file: string, startTime: number, endTime: number): Clip {
  return { id: id as ClipId, sourceFile: `/Users/me/${file}` as AbsolutePath, startTime, endTime }
}

const A = makeClip('a', 'a.mp4', 12, 50) // 38s
const B = makeClip('b', 'b.mp4', 124, 200) // 1m 16s
const C = makeClip('c', 'c.mp4', 0, 20) // 20s

// Thumbnails come from the store
function setThumbnails(thumbnails: Record<string, Thumbnail>): void {
  useStore.setState({ thumbnails: thumbnails as Record<ClipId, Thumbnail> })
}

function loadingFor(clips: Clip[]): void {
  setThumbnails(Object.fromEntries(clips.map((c) => [c.id, { status: 'loading' }])))
}

function renderSequence(clips: Clip[]): {
  onMove: (id: ClipId, direction: Direction) => void
  onRemove: (id: ClipId) => void
  rerender: (clips: Clip[]) => void
} {
  const onMove = vi.fn()
  const onRemove = vi.fn()
  const element = (list: Clip[]): React.JSX.Element => (
    <ClipSequence clips={list} onMove={onMove} onRemove={onRemove} />
  )
  loadingFor(clips)
  const { rerender } = render(element(clips))
  return {
    onMove,
    onRemove,
    rerender: (list) => {
      loadingFor(list)
      rerender(element(list))
    }
  }
}

const count = (): string => document.querySelector('.sequence-count')?.textContent ?? ''
const cards = (): HTMLElement[] => Array.from(document.querySelectorAll<HTMLElement>('.clip-card'))
const filenames = (): string[] =>
  cards().map((c) => c.querySelector('.clip-filename')!.textContent!)

describe('ClipSequence', () => {
  it('shows the header and only the placeholder with no clips', () => {
    renderSequence([])
    expect(screen.getByText('Clip sequence')).toBeInTheDocument()
    expect(count()).toBe('0 clips · 0s total')
    expect(cards()).toHaveLength(0)
    const scroll = document.querySelector('.sequence-scroll')!
    expect(scroll.children).toHaveLength(1)
    expect(scroll.firstElementChild).toHaveClass('clip-card-add')
    expect(scroll.firstElementChild).toHaveTextContent('+Mark In and Out above and press Add Clip')
  })

  it('is singular for one clip', () => {
    renderSequence([A])
    expect(count()).toBe('1 clip · 38s total')
  })

  it('shows the cards in order with the total, and the placeholder last', () => {
    renderSequence([A, B, C])
    expect(count()).toBe('3 clips · 2m 14s total')
    expect(filenames()).toEqual(['a.mp4', 'b.mp4', 'c.mp4'])
    expect(document.querySelector('.sequence-scroll')!.lastElementChild).toHaveClass(
      'clip-card-add'
    )
  })

  it('totals the unrounded durations', () => {
    // 0.4s each: the cards read 0s, but the total is 1s
    renderSequence([makeClip('x', 'x.mp4', 0, 0.4), makeClip('y', 'y.mp4', 0, 0.4)])
    expect(count()).toBe('2 clips · 1s total')
  })

  it('disables ← on the first card and → on the last', () => {
    renderSequence([A, B, C])
    const [first, , last] = cards()
    expect(within(first!).getByRole('button', { name: 'Move Clip Left' })).toBeDisabled()
    expect(within(last!).getByRole('button', { name: 'Move Clip Right' })).toBeDisabled()
  })

  it('passes the id and direction of the button clicked', () => {
    const { onMove, onRemove } = renderSequence([A, B, C])
    const middle = cards()[1]
    fireEvent.click(within(middle!).getByRole('button', { name: 'Move Clip Left' }))
    expect(onMove).toHaveBeenLastCalledWith('b', -1)
    fireEvent.click(within(middle!).getByRole('button', { name: 'Move Clip Right' }))
    expect(onMove).toHaveBeenLastCalledWith('b', 1)
    fireEvent.click(within(cards()[2]!).getByRole('button', { name: 'Remove Clip' }))
    expect(onRemove).toHaveBeenCalledWith('c')
  })

  it('treats a missing thumbnail entry as loading', () => {
    render(<ClipSequence clips={[A]} onMove={vi.fn()} onRemove={vi.fn()} />)
    expect(screen.getByText('Loading…')).toBeInTheDocument()
  })

  it("shows each card's thumbnail from the store as it changes", () => {
    renderSequence([A, B])
    act(() =>
      setThumbnails({ a: { status: 'ready', url: 'blob:test-a' }, b: { status: 'failed' } })
    )
    const [first, second] = cards()
    expect(within(first!).getByRole('img')).toHaveAttribute('src', 'blob:test-a')
    expect(second).toHaveTextContent('No thumbnail available')
  })

  it('re-renders only the card whose thumbnail changed', () => {
    renderSequence([A, B, C])
    vi.mocked(fileName).mockClear()
    // As the store does: a new map, with the other entries unchanged
    act(() =>
      setThumbnails({
        ...useStore.getState().thumbnails,
        b: { status: 'ready', url: 'blob:test-b' }
      })
    )
    expect(vi.mocked(fileName).mock.calls).toEqual([[B.sourceFile]])
  })

  it('scrolls a newly added card into view', () => {
    const { rerender } = renderSequence([A])
    scrollIntoView.mockClear()
    rerender([A, B])
    expect(scrollIntoView).toHaveBeenCalledTimes(1)
    expect(scrollIntoView).toHaveBeenCalledWith({ inline: 'nearest', block: 'nearest' })
    expect(scrollIntoView.mock.contexts[0]).toBe(cards()[1])
  })

  it("doesn't scroll on the first render, a move or a removal", () => {
    const { rerender } = renderSequence([A, B, C])
    rerender([B, A, C])
    rerender([B, C])
    expect(scrollIntoView).not.toHaveBeenCalled()
  })
})
