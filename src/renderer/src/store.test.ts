import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import type { ElectronAPI, FfmpegCheckResult } from '../../shared/types'
import { useStore } from './store'

// The rejection paths log on purpose, so they're tested here rather than in
// the component tests, which fail on any console.error
const missing: FfmpegCheckResult = { ffmpeg: { found: false }, ffprobe: false }
const bothFound: FfmpegCheckResult = { ffmpeg: { found: true, version: '9.0.2' }, ffprobe: true }

const checkFfmpeg = vi.fn<ElectronAPI['checkFfmpeg']>()

beforeEach(() => {
  // clearMocks keeps implementations, so one test's mock would leak into the next
  checkFfmpeg.mockReset()
  const api: Pick<ElectronAPI, 'checkFfmpeg' | 'platform'> = { checkFfmpeg, platform: 'darwin' }
  window.api = api as ElectronAPI
  useStore.setState(useStore.getInitialState(), true)
})

// Restores the console.error spies even when a test's assertion fails, so a
// silenced console can't hide errors in later tests
afterEach(() => {
  vi.restoreAllMocks()
})

describe('runFfmpegCheck', () => {
  it('keeps the previous result while a re-check is pending', async () => {
    checkFfmpeg.mockResolvedValueOnce(missing)
    await useStore.getState().runFfmpegCheck()

    checkFfmpeg.mockReturnValueOnce(new Promise(() => {}))
    void useStore.getState().runFfmpegCheck()
    expect(useStore.getState().ffmpeg).toEqual(missing)
  })

  it('keeps the previous result, resolves and logs once when a re-check rejects', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    checkFfmpeg.mockResolvedValueOnce(missing)
    await useStore.getState().runFfmpegCheck()

    checkFfmpeg.mockRejectedValueOnce(new Error('IPC failed'))
    await expect(useStore.getState().runFfmpegCheck()).resolves.toBeUndefined()
    expect(useStore.getState().ffmpeg).toEqual(missing)
    expect(consoleError).toHaveBeenCalledTimes(1)
  })

  it('leaves ffmpeg null when the first check rejects', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    checkFfmpeg.mockRejectedValueOnce(new Error('IPC failed'))
    await useStore.getState().runFfmpegCheck()
    expect(useStore.getState().ffmpeg).toBeNull()
  })

  it('ignores a check that finishes after a newer one', async () => {
    let finishOld: (result: FfmpegCheckResult) => void = () => {}
    checkFfmpeg
      .mockReturnValueOnce(new Promise((resolve) => (finishOld = resolve)))
      .mockResolvedValueOnce(bothFound)

    const old = useStore.getState().runFfmpegCheck()
    await useStore.getState().runFfmpegCheck()
    finishOld(missing)
    await old
    expect(useStore.getState().ffmpeg).toEqual(bothFound)
  })

  it('stores an older check that finishes when a newer one rejects', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    let finishOld: (result: FfmpegCheckResult) => void = () => {}
    checkFfmpeg
      .mockReturnValueOnce(new Promise((resolve) => (finishOld = resolve)))
      .mockRejectedValueOnce(new Error('IPC failed'))

    const old = useStore.getState().runFfmpegCheck()
    await useStore.getState().runFfmpegCheck()
    finishOld(missing)
    await old
    expect(useStore.getState().ffmpeg).toEqual(missing)
  })
})
