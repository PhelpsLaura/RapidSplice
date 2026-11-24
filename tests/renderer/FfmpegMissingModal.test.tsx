import { describe, it, expect, beforeEach, afterEach, vi, type MockInstance } from 'vitest'
import { render, screen, fireEvent, act, cleanup } from '@testing-library/react'
import type { FfmpegCheckResult } from '../../src/shared/types'
import FfmpegMissingModal from '../../src/renderer/src/FfmpegMissingModal'

const bothMissing: FfmpegCheckResult = { ffmpeg: { found: false }, ffprobe: false }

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

// A row is split across elements; read its text with the mockup's
// non-breaking space normalized
function rowText(name: string): string {
  return (screen.getByTestId(`status-check-${name}`).textContent ?? '').replace(/\u00a0/g, ' ')
}

function renderModal(
  result: FfmpegCheckResult = bothMissing,
  platform: NodeJS.Platform = 'darwin',
  onCheckAgain: () => Promise<void> = () => Promise.resolve()
): void {
  render(<FfmpegMissingModal result={result} platform={platform} onCheckAgain={onCheckAgain} />)
}

// A promise the test settles by hand
function deferred(): { promise: Promise<void>; resolve: () => void; reject: (e: Error) => void } {
  let resolve!: () => void
  let reject!: (e: Error) => void
  const promise = new Promise<void>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('FfmpegMissingModal', () => {
  it('titles the modal for ffmpeg when ffmpeg is missing', () => {
    renderModal(bothMissing)
    expect(screen.getByRole('dialog', { name: 'ffmpeg not found' })).toBeInTheDocument()
    cleanup()
    renderModal({ ffmpeg: { found: false }, ffprobe: true })
    expect(screen.getByRole('dialog', { name: 'ffmpeg not found' })).toBeInTheDocument()
  })

  it('titles the modal for ffprobe when only ffprobe is missing', () => {
    renderModal({ ffmpeg: { found: true, version: '9.0.2' }, ffprobe: false })
    expect(screen.getByRole('dialog', { name: 'ffprobe not found' })).toBeInTheDocument()
  })

  it('marks both binaries not found', () => {
    renderModal(bothMissing)
    expect(rowText('ffmpeg')).toBe('✕ffmpeg not found')
    expect(rowText('ffprobe')).toBe('✕ffprobe not found')
  })

  it('marks only ffmpeg not found', () => {
    renderModal({ ffmpeg: { found: false }, ffprobe: true })
    expect(rowText('ffmpeg')).toBe('✕ffmpeg not found')
    expect(rowText('ffprobe')).toBe('✓ffprobe found')
  })

  it('marks only ffprobe not found', () => {
    renderModal({ ffmpeg: { found: true, version: '9.0.2' }, ffprobe: false })
    expect(rowText('ffmpeg')).toBe('✓ffmpeg found')
    expect(rowText('ffprobe')).toBe('✕ffprobe not found')
  })

  it('shows the macOS install box with its note and the download pointer', () => {
    renderModal(bothMissing, 'darwin')
    expect(screen.getByText('Install on macOS')).toBeInTheDocument()
    expect(screen.getByText('brew install ffmpeg')).toBeInTheDocument()
    expect(
      screen.getByText('Requires Homebrew (brew.sh). Other options: ffmpeg.org/download')
    ).toBeInTheDocument()
  })

  it('shows only the download pointer as the note on a platform without one', () => {
    renderModal(bothMissing, 'win32')
    expect(screen.getByText('winget install --id Gyan.FFmpeg -e')).toBeInTheDocument()
    expect(screen.getByText('Other options: ffmpeg.org/download')).toBeInTheDocument()
  })

  it('shows the download line instead of an install box for another platform', () => {
    renderModal(bothMissing, 'freebsd')
    expect(screen.queryByText(/^Install on/)).not.toBeInTheDocument()
    expect(
      screen.getByText('Download ffmpeg for your system from ffmpeg.org/download.')
    ).toBeInTheDocument()
  })

  it('hides the icon and the check marks from screen readers', () => {
    renderModal({ ffmpeg: { found: true, version: '9.0.2' }, ffprobe: false })
    expect(screen.getByText('!')).toHaveAttribute('aria-hidden', 'true')
    expect(screen.getByText('✓')).toHaveAttribute('aria-hidden', 'true')
    expect(screen.getByText('✕')).toHaveAttribute('aria-hidden', 'true')
  })

  it('focuses Check again on open', () => {
    renderModal()
    expect(screen.getByRole('button', { name: 'Check again' })).toHaveFocus()
  })

  it('disables Check again and reads Checking until the re-check resolves', async () => {
    const check = deferred()
    const onCheckAgain = vi.fn(() => check.promise)
    renderModal(bothMissing, 'darwin', onCheckAgain)

    fireEvent.click(screen.getByRole('button', { name: 'Check again' }))
    expect(onCheckAgain).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: 'Checking' })).toBeDisabled()

    await act(async () => check.resolve())
    expect(screen.getByRole('button', { name: 'Check again' })).toBeEnabled()
  })

  it('re-enables Check again when the re-check rejects', async () => {
    const check = deferred()
    renderModal(bothMissing, 'darwin', () => check.promise)

    fireEvent.click(screen.getByRole('button', { name: 'Check again' }))
    expect(screen.getByRole('button', { name: 'Checking' })).toBeDisabled()

    await act(async () => check.reject(new Error('IPC failed')))
    expect(screen.getByRole('button', { name: 'Check again' })).toBeEnabled()
  })

  // Neither has a handler today; this guards against one being added
  it('stays open on Escape and backdrop click, with only one button', () => {
    renderModal()
    const dialog = screen.getByRole('dialog')
    expect(screen.getAllByRole('button')).toHaveLength(1)

    fireEvent.keyDown(dialog, { key: 'Escape' })
    fireEvent.click(dialog.parentElement!)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })
})
