import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import type {
  AbsolutePath,
  ClipId,
  ElectronAPI,
  FfmpegCheckResult,
  JpegBytes
} from '../../src/shared/types'
import { useStore } from '../../src/renderer/src/store'

// The rejection paths log on purpose, so they're tested here rather than in
// the component tests, which fail on any console.error
const missing: FfmpegCheckResult = { ffmpeg: { found: false }, ffprobe: false }
const bothFound: FfmpegCheckResult = { ffmpeg: { found: true, version: '9.0.2' }, ffprobe: true }

const checkFfmpeg = vi.fn<ElectronAPI['checkFfmpeg']>()
const getThumbnail = vi.fn<ElectronAPI['getThumbnail']>()
const cancelThumbnail = vi.fn<ElectronAPI['cancelThumbnail']>()

beforeEach(() => {
  // clearMocks keeps implementations, so one test's mock would leak into the next
  checkFfmpeg.mockReset()
  getThumbnail.mockReset()
  cancelThumbnail.mockReset()
  // Pending unless a test says otherwise
  getThumbnail.mockReturnValue(new Promise(() => {}))
  cancelThumbnail.mockResolvedValue(undefined)
  const api: Pick<ElectronAPI, 'checkFfmpeg' | 'getThumbnail' | 'cancelThumbnail' | 'platform'> = {
    checkFfmpeg,
    getThumbnail,
    cancelThumbnail,
    platform: 'darwin'
  }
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

describe('thumbnails', () => {
  const first = '/Users/me/first.mp4' as AbsolutePath
  const JPEG: JpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xd9])

  // A promise the test settles by hand
  function deferred<T>(): {
    promise: Promise<T>
    resolve: (value: T) => void
    reject: (error: unknown) => void
  } {
    let resolve!: (value: T) => void
    let reject!: (error: unknown) => void
    const promise = new Promise<T>((res, rej) => {
      resolve = res
      reject = rej
    })
    return { promise, resolve, reject }
  }

  // Lets the thumbnail request's callbacks run
  function flush(): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, 0))
  }

  function addClipAt(inPoint: number, outPoint: number): ClipId {
    useStore.getState().setInPoint(inPoint)
    useStore.getState().setOutPoint(outPoint)
    useStore.getState().addClip()
    const { clips } = useStore.getState()
    return clips[clips.length - 1].id
  }

  beforeEach(() => {
    useStore.getState().loadFile(first, 120)
  })

  it('starts empty', () => {
    expect(useStore.getInitialState().thumbnails).toEqual({})
  })

  it('adds a loading entry with the clip and requests the frame at its start', () => {
    const id = addClipAt(30, 60)
    expect(useStore.getState().thumbnails).toEqual({ [id]: { status: 'loading' } })
    expect(getThumbnail).toHaveBeenCalledTimes(1)
    expect(getThumbnail).toHaveBeenCalledWith(id, first, 30)
  })

  it('becomes ready with a Blob URL of the JPEG bytes', async () => {
    getThumbnail.mockResolvedValueOnce(JPEG)
    const id = addClipAt(30, 60)
    await flush()
    expect(useStore.getState().thumbnails[id]).toEqual({ status: 'ready', url: 'blob:test-1' })
    const blob = vi.mocked(URL.createObjectURL).mock.calls[0][0] as Blob
    expect(blob.type).toBe('image/jpeg')
    // jsdom's Blob has no arrayBuffer()
    const bytes = await new Promise<ArrayBuffer>((resolve) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result as ArrayBuffer)
      reader.readAsArrayBuffer(blob)
    })
    expect(new Uint8Array(bytes)).toEqual(JPEG)
  })

  it('becomes failed on null', async () => {
    getThumbnail.mockResolvedValueOnce(null)
    const id = addClipAt(30, 60)
    await flush()
    expect(useStore.getState().thumbnails[id]).toEqual({ status: 'failed' })
  })

  it('becomes failed and logs when the request rejects', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    getThumbnail.mockRejectedValueOnce(new Error('IPC failed'))
    const id = addClipAt(30, 60)
    await flush()
    expect(useStore.getState().thumbnails[id]).toEqual({ status: 'failed' })
    expect(consoleError).toHaveBeenCalledTimes(1)
  })

  it('becomes failed and logs when the request throws, without addClip throwing', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    getThumbnail.mockImplementationOnce(() => {
      throw new Error('getThumbnail is not a function')
    })
    let id: ClipId | undefined
    expect(() => (id = addClipAt(30, 60))).not.toThrow()
    await flush()
    expect(useStore.getState().thumbnails[id!]).toEqual({ status: 'failed' })
    expect(consoleError).toHaveBeenCalledTimes(1)
  })

  it('adds no entry and requests nothing for an invalid clip', () => {
    useStore.getState().setInPoint(60)
    useStore.getState().setOutPoint(30)
    useStore.getState().addClip()
    expect(useStore.getState().clips).toEqual([])
    expect(useStore.getState().thumbnails).toEqual({})
    expect(getThumbnail).not.toHaveBeenCalled()
  })

  it('removes the clip and its entry, revoking a ready Blob URL without cancelling', async () => {
    getThumbnail.mockResolvedValue(JPEG)
    const a = addClipAt(10, 20)
    const b = addClipAt(30, 40)
    await flush()
    useStore.getState().removeClip(a)
    expect(useStore.getState().clips.map((c) => c.id)).toEqual([b])
    expect(useStore.getState().thumbnails).toEqual({ [b]: { status: 'ready', url: 'blob:test-2' } })
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1)
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:test-1')
    expect(cancelThumbnail).not.toHaveBeenCalled()
  })

  it('cancels a loading thumbnail when its clip is removed', () => {
    const a = addClipAt(10, 20)
    addClipAt(30, 40)
    useStore.getState().removeClip(a)
    expect(cancelThumbnail).toHaveBeenCalledTimes(1)
    expect(cancelThumbnail).toHaveBeenCalledWith(a)
    expect(URL.revokeObjectURL).not.toHaveBeenCalled()
  })

  it('neither cancels nor revokes when removing a clip whose thumbnail failed', async () => {
    getThumbnail.mockResolvedValueOnce(null)
    const id = addClipAt(10, 20)
    await flush()
    useStore.getState().removeClip(id)
    expect(cancelThumbnail).not.toHaveBeenCalled()
    expect(URL.revokeObjectURL).not.toHaveBeenCalled()
  })

  it.each<[string, () => void]>([
    ['rejects', () => cancelThumbnail.mockRejectedValueOnce(new Error('IPC failed'))],
    [
      'throws',
      () =>
        cancelThumbnail.mockImplementationOnce(() => {
          throw new Error('cancelThumbnail is not a function')
        })
    ]
  ])('still removes the clip and logs when the cancel %s', async (_, fail) => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    fail()
    const id = addClipAt(10, 20)
    expect(() => useStore.getState().removeClip(id)).not.toThrow()
    await flush()
    expect(useStore.getState().clips).toEqual([])
    expect(useStore.getState().thumbnails).toEqual({})
    expect(consoleError).toHaveBeenCalledTimes(1)
  })

  it('adds no entry back, and makes no Blob URL, when a thumbnail arrives after its clip was removed', async () => {
    const pending = deferred<JpegBytes | null>()
    getThumbnail.mockReturnValueOnce(pending.promise)
    const id = addClipAt(10, 20)
    useStore.getState().removeClip(id)
    pending.resolve(JPEG)
    await flush()
    expect(useStore.getState().thumbnails).toEqual({})
    expect(useStore.getState().clips).toEqual([])
    expect(URL.createObjectURL).not.toHaveBeenCalled()
  })

  it('adds no entry back when a request fails after its clip was removed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const pending = deferred<JpegBytes | null>()
    getThumbnail.mockReturnValueOnce(pending.promise)
    const id = addClipAt(10, 20)
    useStore.getState().removeClip(id)
    pending.reject(new Error('IPC failed'))
    await flush()
    expect(useStore.getState().thumbnails).toEqual({})
  })

  it('changes nothing when removing an unknown id', () => {
    addClipAt(10, 20)
    const before = useStore.getState()
    useStore.getState().removeClip('unknown' as ClipId)
    expect(useStore.getState().clips).toBe(before.clips)
    expect(useStore.getState().thumbnails).toBe(before.thumbnails)
  })

  describe('moveClip', () => {
    let ids: ClipId[]
    beforeEach(() => {
      ids = [addClipAt(10, 20), addClipAt(30, 40), addClipAt(50, 60)]
    })
    const order = (): ClipId[] => useStore.getState().clips.map((c) => c.id)

    it('swaps a clip with its left neighbour', () => {
      useStore.getState().moveClip(ids[1], -1)
      expect(order()).toEqual([ids[1], ids[0], ids[2]])
    })

    it('swaps a clip with its right neighbour', () => {
      useStore.getState().moveClip(ids[1], 1)
      expect(order()).toEqual([ids[0], ids[2], ids[1]])
    })

    it.each<[string, number, -1 | 1]>([
      ['the first clip left', 0, -1],
      ['the last clip right', 2, 1]
    ])('changes nothing moving %s', (_, index, direction) => {
      const before = useStore.getState().clips
      useStore.getState().moveClip(ids[index], direction)
      expect(useStore.getState().clips).toBe(before)
    })

    it('changes nothing for an unknown id', () => {
      const before = useStore.getState().clips
      useStore.getState().moveClip('unknown' as ClipId, 1)
      expect(useStore.getState().clips).toBe(before)
    })

    it('leaves thumbnails alone', () => {
      const before = useStore.getState().thumbnails
      useStore.getState().moveClip(ids[0], 1)
      expect(useStore.getState().thumbnails).toBe(before)
    })
  })
})
