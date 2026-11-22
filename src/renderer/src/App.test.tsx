import { describe, it, expect, beforeEach, afterEach, vi, type MockInstance } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import type { ElectronAPI, FfmpegCheckResult } from '../../shared/types'
import App from './App'
import { useStore } from './store'

const bothFound: FfmpegCheckResult = { ffmpeg: { found: true, version: '9.0.2' }, ffprobe: true }
const ffmpegMissing: FfmpegCheckResult = { ffmpeg: { found: false }, ffprobe: true }

const checkFfmpeg = vi.fn<ElectronAPI['checkFfmpeg']>()

// React reports act() warnings through console.error; fail on any of them
let consoleError: MockInstance<typeof console.error>

beforeEach(() => {
  // clearMocks keeps implementations, so one test's mockReturnValue would
  // otherwise leak into the next
  checkFfmpeg.mockReset()
  consoleError = vi.spyOn(console, 'error')
  const api: Pick<ElectronAPI, 'checkFfmpeg' | 'platform'> = { checkFfmpeg, platform: 'darwin' }
  window.api = api as ElectronAPI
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

function checkFinished(): Promise<void> {
  return waitFor(() => expect(useStore.getState().ffmpeg).not.toBeNull())
}

describe('App', () => {
  it('renders the app name', async () => {
    checkFfmpeg.mockResolvedValue(bothFound)
    render(<App />)
    await checkFinished()
    expect(screen.getByText('SuperFastEditor')).toBeInTheDocument()
  })

  it('shows no modal while the check is running', () => {
    checkFfmpeg.mockReturnValue(new Promise(() => {}))
    render(<App />)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('shows the modal when a binary is missing', async () => {
    checkFfmpeg.mockResolvedValue(ffmpegMissing)
    render(<App />)
    await checkFinished()
    expect(screen.getByRole('dialog', { name: 'ffmpeg not found' })).toBeInTheDocument()
  })

  it('shows no modal when both are found', async () => {
    checkFfmpeg.mockResolvedValue(bothFound)
    render(<App />)
    await checkFinished()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('closes the modal when Check again succeeds', async () => {
    checkFfmpeg.mockResolvedValueOnce(ffmpegMissing).mockResolvedValueOnce(bothFound)
    render(<App />)
    await checkFinished()

    fireEvent.click(screen.getByRole('button', { name: 'Check again' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })
})
