import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import type { AbsolutePath, ElectronAPI, FfmpegCheckResult } from '../../shared/types'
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

describe('loadFile', () => {
  const first = '/Users/me/first.mp4' as AbsolutePath
  const second = '/Users/me/second.mp4' as AbsolutePath

  it('sets the player with In at 0 and Out at the duration', () => {
    useStore.getState().loadFile(first, 120)
    expect(useStore.getState().player).toEqual({
      sourceFile: first,
      duration: 120,
      inPoint: 0,
      outPoint: 120
    })
  })

  it('replaces the player and resets both points', () => {
    useStore.getState().loadFile(first, 120)
    useStore.setState({ player: { sourceFile: first, duration: 120, inPoint: 30, outPoint: 60 } })
    useStore.getState().loadFile(second, 45)
    expect(useStore.getState().player).toEqual({
      sourceFile: second,
      duration: 45,
      inPoint: 0,
      outPoint: 45
    })
  })
})
