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

describe('clips', () => {
  const first = '/Users/me/first.mp4' as AbsolutePath
  const second = '/Users/me/second.mp4' as AbsolutePath

  function setMarks(inPoint: number, outPoint: number): void {
    useStore.getState().setInPoint(inPoint)
    useStore.getState().setOutPoint(outPoint)
  }

  it('starts empty', () => {
    expect(useStore.getState().clips).toEqual([])
  })

  it('sets In and Out as given, even when In >= Out', () => {
    useStore.getState().loadFile(first, 120)
    setMarks(30.123456, 60.5)
    expect(useStore.getState().player).toMatchObject({ inPoint: 30.123456, outPoint: 60.5 })

    setMarks(90, 10)
    expect(useStore.getState().player).toMatchObject({ inPoint: 90, outPoint: 10 })
  })

  it('ignores In and Out with no file', () => {
    setMarks(10, 20)
    expect(useStore.getState().player).toBeNull()
  })

  it('adds a valid clip and keeps In and Out', () => {
    useStore.getState().loadFile(first, 120)
    setMarks(30, 60)
    useStore.getState().addClip()

    const { clips, player } = useStore.getState()
    expect(clips).toHaveLength(1)
    expect(clips[0]).toMatchObject({ sourceFile: first, startTime: 30, endTime: 60 })
    expect(clips[0].id).not.toBe('')
    expect(player).toMatchObject({ inPoint: 30, outPoint: 60 })
  })

  it.each([
    ['In = Out', 30, 30],
    ['In > Out', 60, 30],
    ['Out < 10 ms after In', 10.001, 10.004]
  ])('adds nothing when %s', (_, inPoint, outPoint) => {
    useStore.getState().loadFile(first, 120)
    setMarks(inPoint, outPoint)
    useStore.getState().addClip()
    expect(useStore.getState().clips).toEqual([])
    expect(useStore.getState().player).toMatchObject({ inPoint, outPoint })
  })

  it('adds nothing with no file', () => {
    useStore.getState().addClip()
    expect(useStore.getState().clips).toEqual([])
    expect(useStore.getState().player).toBeNull()
  })

  it('gives each clip its own id', () => {
    useStore.getState().loadFile(first, 120)
    useStore.getState().addClip()
    useStore.getState().addClip()
    const [a, b] = useStore.getState().clips
    expect(a.id).not.toBe(b.id)
  })

  it("keeps each clip's own source file across opens", () => {
    useStore.getState().loadFile(first, 120)
    setMarks(10, 20)
    useStore.getState().addClip()

    useStore.getState().loadFile(second, 60)
    expect(useStore.getState().clips).toHaveLength(1)
    setMarks(5, 15)
    useStore.getState().addClip()

    expect(useStore.getState().clips.map((c) => c.sourceFile)).toEqual([first, second])
  })

  it('swaps In and Out when In is after Out', () => {
    useStore.getState().loadFile(first, 120)
    setMarks(90, 10)
    useStore.getState().swapMarks()
    expect(useStore.getState().player).toMatchObject({ inPoint: 10, outPoint: 90 })
  })

  it.each([
    ['In < Out', 10, 90],
    ['In = Out', 30, 30],
    ['In is less than 10 ms after Out', 30.005, 30]
  ])('does not swap when %s', (_, inPoint, outPoint) => {
    useStore.getState().loadFile(first, 120)
    setMarks(inPoint, outPoint)
    useStore.getState().swapMarks()
    expect(useStore.getState().player).toMatchObject({ inPoint, outPoint })
  })

  it('does not swap with no file', () => {
    useStore.getState().swapMarks()
    expect(useStore.getState().player).toBeNull()
  })

  it('leaves clips alone on loadFile', () => {
    useStore.getState().loadFile(first, 120)
    useStore.getState().addClip()
    const before = useStore.getState().clips
    useStore.getState().loadFile(second, 60)
    expect(useStore.getState().clips).toBe(before)
  })
})
