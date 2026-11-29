import { describe, it, expect, beforeEach, afterEach, vi, type MockInstance } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import type { AbsolutePath } from '../../src/shared/types'
import { toMediaUrl } from '../../src/shared/media'
import Player from '../../src/renderer/src/Player'
import type { Marks } from '../../src/renderer/src/marks'

const FILE = '/Users/me/recording.mp4' as AbsolutePath

// React reports act() warnings through console.error; fail on any of them
let consoleError: MockInstance<typeof console.error>
let play: MockInstance<HTMLMediaElement['play']>
let pause: MockInstance<HTMLMediaElement['pause']>

beforeEach(() => {
  onSetIn.mockReset()
  onSetOut.mockReset()
  consoleError = vi.spyOn(console, 'error')
  // jsdom doesn't implement playback and reports it through console.error
  play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  // The frame loop would update state outside act() after a play event
  vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1)
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {})
})

afterEach(() => {
  // Restore even when the expect fails, or every later test inherits the spies
  try {
    expect(consoleError).not.toHaveBeenCalled()
  } finally {
    vi.restoreAllMocks()
  }
})

const onSetIn = vi.fn<(time: number) => void>()
const onSetOut = vi.fn<(time: number) => void>()

function renderPlayer(
  sourceFile: AbsolutePath | null = FILE,
  duration = 120,
  marks: Marks | null = sourceFile === null ? null : { inPoint: 0, outPoint: duration }
): HTMLVideoElement {
  const { container } = render(
    <Player
      sourceFile={sourceFile}
      duration={duration}
      shortcutsEnabled={sourceFile !== null}
      marks={marks}
      onSetIn={onSetIn}
      onSetOut={onSetOut}
      onSwap={() => {}}
      onAddClip={() => {}}
    />
  )
  return container.querySelector('video')!
}

// What the element reports; jsdom's own values never change
function setVideo(
  video: HTMLVideoElement,
  values: Partial<Record<'paused' | 'currentTime' | 'duration', number | boolean>>
): void {
  for (const [key, value] of Object.entries(values)) {
    Object.defineProperty(video, key, { value, configurable: true, writable: true })
  }
}

function playing(video: HTMLVideoElement): void {
  setVideo(video, { paused: false })
  fireEvent.play(video)
}

// The playback timestamp, not the mark buttons' times
const timestamp = (): string => document.querySelector('.timestamp')?.textContent ?? ''
const scrubber = (): HTMLElement => screen.getByRole('slider', { name: 'Seek' })
const region = (): HTMLElement | null => document.querySelector('.scrubber-region')
const layers = (): HTMLElement => document.querySelector<HTMLElement>('.scrubber-layers')!
const position = (name: string): string => layers().style.getPropertyValue(name)
const labels = (): HTMLElement[] => [
  ...document.querySelectorAll<HTMLElement>('.scrubber-region-label')
]

describe('Player', () => {
  it('disables its controls with no file', () => {
    renderPlayer(null, 0)
    expect(screen.getByRole('button', { name: 'Play' })).toBeDisabled()
    expect(scrubber()).toBeDisabled()
    expect(timestamp()).toBe('00:00:00.00')
  })

  it('plays the file from its media URL', () => {
    const video = renderPlayer()
    expect(video.getAttribute('src')).toBe(toMediaUrl(FILE))
  })

  it('plays and pauses from the button, following the element', () => {
    const video = renderPlayer()
    fireEvent.click(screen.getByRole('button', { name: 'Play' }))
    expect(play).toHaveBeenCalledTimes(1)

    playing(video)
    const button = screen.getByRole('button', { name: 'Pause' })
    expect(button).toHaveTextContent('❚❚')
    fireEvent.click(button)
    expect(pause).toHaveBeenCalledTimes(1)

    fireEvent.pause(video)
    expect(screen.getByRole('button', { name: 'Play' })).toHaveTextContent('▶')
  })

  it('seeks and shows the new time when the scrubber changes', () => {
    const video = renderPlayer()
    setVideo(video, { currentTime: 0 })
    fireEvent.change(scrubber(), { target: { value: '30.5' } })
    expect(video.currentTime).toBe(30.5)
    expect(timestamp()).toBe('00:00:30.50')
  })

  it('reads the time on timeupdate while paused', () => {
    const video = renderPlayer()
    setVideo(video, { currentTime: 12.25 })
    fireEvent.timeUpdate(video)
    expect(timestamp()).toBe('00:00:12.25')
  })

  it('reads the time on timeupdate while playing', () => {
    const video = renderPlayer()
    playing(video)
    setVideo(video, { currentTime: 45 })
    fireEvent.timeUpdate(video)
    expect(timestamp()).toBe('00:00:45.00')
  })

  it('pauses while scrubbing and resumes on release anywhere', () => {
    const video = renderPlayer()
    playing(video)
    setVideo(video, { currentTime: 10, duration: 120 })
    fireEvent.pointerDown(scrubber(), { button: 0 })
    expect(pause).toHaveBeenCalledTimes(1)

    fireEvent.pointerUp(window)
    expect(play).toHaveBeenCalledTimes(1)
  })

  it('stays paused when scrubbing while paused', () => {
    renderPlayer()
    fireEvent.pointerDown(scrubber(), { button: 0 })
    fireEvent.pointerUp(window)
    expect(pause).not.toHaveBeenCalled()
    expect(play).not.toHaveBeenCalled()
  })

  it('stays paused after a drag to the very end', () => {
    const video = renderPlayer()
    playing(video)
    setVideo(video, { duration: 120 })
    fireEvent.pointerDown(scrubber(), { button: 0 })
    setVideo(video, { currentTime: 120 })
    fireEvent.pointerUp(window)
    expect(play).not.toHaveBeenCalled()
  })

  it('does not pause for a secondary button', () => {
    const video = renderPlayer()
    playing(video)
    fireEvent.pointerDown(scrubber(), { button: 2 })
    expect(pause).not.toHaveBeenCalled()
  })

  it('draws no region box with no file', () => {
    renderPlayer(null, 0)
    expect(region()).toBeNull()
    expect(labels()).toHaveLength(0)
  })

  it('places a valid region box from In to Out', () => {
    renderPlayer(FILE, 200, { inPoint: 50, outPoint: 150 })
    expect(region()).not.toHaveClass('invalid')
    expect(position('--region-start')).toBe('25%')
    expect(position('--region-end')).toBe('75%')
    expect(position('--in-pos')).toBe('25%')
    expect(position('--out-pos')).toBe('75%')
    for (const label of labels()) expect(label).not.toHaveClass('invalid')
  })

  it('spans min to max when In is after Out, with each label at its own point', () => {
    renderPlayer(FILE, 200, { inPoint: 150, outPoint: 50 })
    expect(region()).toHaveClass('invalid')
    expect(position('--region-start')).toBe('25%')
    expect(position('--region-end')).toBe('75%')
    expect(position('--in-pos')).toBe('75%')
    expect(position('--out-pos')).toBe('25%')
    for (const label of labels()) expect(label).toHaveClass('invalid')
  })

  it.each([
    ['In is below 0', { inPoint: -1, outPoint: 150 }],
    ['Out is past the duration', { inPoint: 50, outPoint: 201 }]
  ])('draws an out-of-bounds region box as invalid when %s', (_, marks) => {
    renderPlayer(FILE, 200, marks)
    expect(region()).toHaveClass('invalid')
    for (const label of labels()) expect(label).toHaveClass('invalid')
  })

  it('sets In to the video time from the button and from I', () => {
    const video = renderPlayer()
    setVideo(video, { currentTime: 12.3456 })
    fireEvent.click(screen.getByRole('button', { name: /^In/ }))
    expect(onSetIn).toHaveBeenLastCalledWith(12.3456)

    setVideo(video, { currentTime: 20.5 })
    fireEvent.keyDown(window, { key: 'i' })
    expect(onSetIn).toHaveBeenLastCalledWith(20.5)
    expect(onSetIn).toHaveBeenCalledTimes(2)
    expect(onSetOut).not.toHaveBeenCalled()
  })

  it('sets Out to the video time from the button and from O', () => {
    const video = renderPlayer()
    setVideo(video, { currentTime: 40.25 })
    fireEvent.click(screen.getByRole('button', { name: /^Out/ }))
    expect(onSetOut).toHaveBeenLastCalledWith(40.25)

    setVideo(video, { currentTime: 55 })
    fireEvent.keyDown(window, { key: 'o' })
    expect(onSetOut).toHaveBeenLastCalledWith(55)
    expect(onSetOut).toHaveBeenCalledTimes(2)
    expect(onSetIn).not.toHaveBeenCalled()
  })

  it('keeps playing when a point is marked', () => {
    const video = renderPlayer()
    playing(video)
    fireEvent.keyDown(window, { key: 'i' })
    fireEvent.click(screen.getByRole('button', { name: /^Out/ }))
    expect(pause).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Pause' })).toBeInTheDocument()
  })

  it('does nothing on In with no file', () => {
    renderPlayer(null, 0)
    fireEvent.click(screen.getByRole('button', { name: /^In/ }))
    expect(onSetIn).not.toHaveBeenCalled()
  })

  it('shows Play again when the video ends', () => {
    const video = renderPlayer()
    playing(video)
    fireEvent.ended(video)
    expect(screen.getByRole('button', { name: 'Play' })).toHaveTextContent('▶')
  })

  // A pause or a new source interrupting play() rejects it with AbortError;
  // the element's own events already describe that
  it('ignores an interrupted play()', async () => {
    play.mockRejectedValue(new DOMException('interrupted', 'AbortError'))
    renderPlayer()
    fireEvent.click(screen.getByRole('button', { name: 'Play' }))
    await new Promise((resolve) => setTimeout(resolve, 0))
    // afterEach fails the test if anything was logged
  })

  it('logs any other play() failure', async () => {
    const error = new DOMException('not allowed', 'NotAllowedError')
    play.mockRejectedValue(error)
    consoleError.mockImplementation(() => {})
    renderPlayer()
    fireEvent.click(screen.getByRole('button', { name: 'Play' }))
    await vi.waitFor(() =>
      expect(consoleError).toHaveBeenCalledExactlyOnceWith('play failed', error)
    )
    // Expected here, so afterEach doesn't count it
    consoleError.mockClear()
  })
})
