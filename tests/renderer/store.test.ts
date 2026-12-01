import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import type {
  AbsolutePath,
  Clip,
  ClipId,
  ElectronAPI,
  ExportFailure,
  ExportJob,
  ExportProgress,
  ExportResult,
  FfmpegCheckResult,
  JpegBytes
} from '../../src/shared/types'
import { useStore, type Direction, type ExportState } from '../../src/renderer/src/store'

// The rejection paths log on purpose, so they're tested here rather than in
// the component tests, which fail on any console.error
const missing: FfmpegCheckResult = { ffmpeg: { found: false }, ffprobe: false }
const bothFound: FfmpegCheckResult = { ffmpeg: { found: true, version: '9.0.2' }, ffprobe: true }

const checkFfmpeg = vi.fn<ElectronAPI['checkFfmpeg']>()
const requestThumbnail = vi.fn<ElectronAPI['requestThumbnail']>()
const cancelThumbnail = vi.fn<ElectronAPI['cancelThumbnail']>()
const saveFile = vi.fn<ElectronAPI['saveFile']>()
const exportVideo = vi.fn<ElectronAPI['exportVideo']>()
const cancelExport = vi.fn<ElectronAPI['cancelExport']>()
const onExportProgress = vi.fn<ElectronAPI['onExportProgress']>()
const showInFolder = vi.fn<ElectronAPI['showInFolder']>()
const unsubscribe = vi.fn()
// The progress callback the store last subscribed
let pushProgress: (progress: ExportProgress) => void = () => {}

beforeEach(() => {
  // clearMocks keeps implementations, so one test's mock would leak into the next
  checkFfmpeg.mockReset()
  requestThumbnail.mockReset()
  cancelThumbnail.mockReset()
  // Pending unless a test says otherwise
  requestThumbnail.mockReturnValue(new Promise(() => {}))
  cancelThumbnail.mockResolvedValue(undefined)
  saveFile.mockReset()
  exportVideo.mockReset()
  cancelExport.mockReset()
  cancelExport.mockResolvedValue(undefined)
  showInFolder.mockReset()
  showInFolder.mockResolvedValue(undefined)
  unsubscribe.mockReset()
  onExportProgress.mockReset()
  pushProgress = () => {}
  onExportProgress.mockImplementation((listener) => {
    pushProgress = listener
    return unsubscribe
  })
  const api: Pick<
    ElectronAPI,
    | 'checkFfmpeg'
    | 'requestThumbnail'
    | 'cancelThumbnail'
    | 'saveFile'
    | 'exportVideo'
    | 'cancelExport'
    | 'onExportProgress'
    | 'showInFolder'
    | 'platform'
  > = {
    checkFfmpeg,
    requestThumbnail,
    cancelThumbnail,
    saveFile,
    exportVideo,
    cancelExport,
    onExportProgress,
    showInFolder,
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
    expect(clips[0]!.id).not.toBe('')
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

  it.each([
    ['In is below 0', -1, 60],
    ['Out is past the duration', 30, 121]
  ])('adds nothing when %s', (_, inPoint, outPoint) => {
    useStore.getState().loadFile(first, 120)
    setMarks(inPoint, outPoint)
    const { clips, thumbnails } = useStore.getState()
    useStore.getState().addClip()
    expect(useStore.getState().clips).toBe(clips)
    expect(useStore.getState().thumbnails).toBe(thumbnails)
    expect(requestThumbnail).not.toHaveBeenCalled()
  })

  it('adds a clip exactly from 0 to the duration', () => {
    useStore.getState().loadFile(first, 120)
    setMarks(0, 120)
    useStore.getState().addClip()
    expect(useStore.getState().clips).toEqual([
      expect.objectContaining({ startTime: 0, endTime: 120 })
    ])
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
    expect(a!.id).not.toBe(b!.id)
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
    ['In is less than 10 ms after Out', 30.005, 30],
    ['the swapped Out would be past the duration', 121, 10]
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
    return clips[clips.length - 1]!.id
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
    expect(requestThumbnail).toHaveBeenCalledTimes(1)
    expect(requestThumbnail).toHaveBeenCalledWith(id, first, 30)
  })

  it('becomes ready with a Blob URL of the JPEG bytes', async () => {
    requestThumbnail.mockResolvedValueOnce(JPEG)
    const id = addClipAt(30, 60)
    await flush()
    expect(useStore.getState().thumbnails[id]).toEqual({ status: 'ready', url: 'blob:test-1' })
    const blob = vi.mocked(URL.createObjectURL).mock.calls[0]![0] as Blob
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
    requestThumbnail.mockResolvedValueOnce(null)
    const id = addClipAt(30, 60)
    await flush()
    expect(useStore.getState().thumbnails[id]).toEqual({ status: 'failed' })
  })

  it('becomes failed and logs when the request rejects', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    requestThumbnail.mockRejectedValueOnce(new Error('IPC failed'))
    const id = addClipAt(30, 60)
    await flush()
    expect(useStore.getState().thumbnails[id]).toEqual({ status: 'failed' })
    expect(consoleError).toHaveBeenCalledTimes(1)
  })

  it('becomes failed and logs when the request throws, without addClip throwing', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    requestThumbnail.mockImplementationOnce(() => {
      throw new Error('requestThumbnail is not a function')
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
    expect(requestThumbnail).not.toHaveBeenCalled()
  })

  it('removes the clip and its entry, revoking a ready Blob URL without cancelling', async () => {
    requestThumbnail.mockResolvedValue(JPEG)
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
    requestThumbnail.mockResolvedValueOnce(null)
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
    requestThumbnail.mockReturnValueOnce(pending.promise)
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
    requestThumbnail.mockReturnValueOnce(pending.promise)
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

    it('swaps a clip with its left neighbor', () => {
      useStore.getState().moveClip(ids[1]!, -1)
      expect(order()).toEqual([ids[1], ids[0], ids[2]])
    })

    it('swaps a clip with its right neighbor', () => {
      useStore.getState().moveClip(ids[1]!, 1)
      expect(order()).toEqual([ids[0], ids[2], ids[1]])
    })

    it.each<[string, number, Direction]>([
      ['the first clip left', 0, -1],
      ['the last clip right', 2, 1]
    ])('changes nothing moving %s', (_, index, direction) => {
      const before = useStore.getState().clips
      useStore.getState().moveClip(ids[index]!, direction)
      expect(useStore.getState().clips).toBe(before)
    })

    it('changes nothing for an unknown id', () => {
      const before = useStore.getState().clips
      useStore.getState().moveClip('unknown' as ClipId, 1)
      expect(useStore.getState().clips).toBe(before)
    })

    it('leaves thumbnails alone', () => {
      const before = useStore.getState().thumbnails
      useStore.getState().moveClip(ids[0]!, 1)
      expect(useStore.getState().thumbnails).toBe(before)
    })
  })
})

describe('export', () => {
  const A = '/Users/me/a.mp4' as AbsolutePath
  const B = '/Users/me/b.mp4' as AbsolutePath
  const OUT = '/Users/me/out.mp4' as AbsolutePath
  const CLIP_A: Clip = { id: 'a' as ClipId, sourceFile: A, startTime: 1, endTime: 2 }
  const CLIP_B: Clip = { id: 'b' as ClipId, sourceFile: B, startTime: 3, endTime: 5 }
  const FAILURE: ExportFailure = {
    reason: 'ffmpeg error while joining clips',
    detail: 'Non-monotonous DTS',
    tempDir: '/tmp/rapidsplice-x' as AbsolutePath
  }
  const ERROR_RESULT: ExportResult = { kind: 'error', ...FAILURE }
  const ERROR: ExportState = { status: 'error', ...FAILURE }

  // A promise the test settles by hand
  function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
    let resolve!: (value: T) => void
    const promise = new Promise<T>((res) => (resolve = res))
    return { promise, resolve }
  }

  const exportState = (): ReturnType<typeof useStore.getState>['export'] =>
    useStore.getState().export

  beforeEach(() => {
    useStore.setState({ clips: [CLIP_A, CLIP_B] })
  })

  // Starts an export through a chosen output; exportVideo stays pending
  async function startRunning(): Promise<{
    done: Promise<void>
    finish: (result: ExportResult) => void
    fail: (error: Error) => void
  }> {
    saveFile.mockResolvedValue(OUT)
    let finish: (result: ExportResult) => void = () => {}
    let fail: (error: Error) => void = () => {}
    exportVideo.mockReturnValue(
      new Promise<ExportResult>((resolve, reject) => {
        finish = resolve
        fail = reject
      })
    )
    const done = useStore.getState().startExport()
    await vi.waitFor(() => expect(exportState().status).toBe('running'))
    return { done, finish, fail }
  }

  it('starts idle', () => {
    expect(useStore.getInitialState().export).toEqual({ status: 'idle' })
  })

  it('does nothing with no clips', async () => {
    useStore.setState({ clips: [] })
    await useStore.getState().startExport()
    expect(saveFile).not.toHaveBeenCalled()
    expect(exportState()).toEqual({ status: 'idle' })
  })

  it("opens the save dialog with the first clip's source", async () => {
    saveFile.mockResolvedValue(null)
    await useStore.getState().startExport()
    expect(saveFile).toHaveBeenCalledExactlyOnceWith(A)
  })

  it.each([
    ['idle', { status: 'idle' }],
    ['success', { status: 'success', clips: [CLIP_A], outputPath: OUT }],
    ['error', ERROR]
  ] as [string, ExportState][])(
    'leaves %s unchanged when the dialog is cancelled',
    async (_name, state) => {
      useStore.setState({ export: state })
      saveFile.mockResolvedValue(null)
      await useStore.getState().startExport()
      expect(exportState()).toBe(state)
      expect(exportVideo).not.toHaveBeenCalled()
      expect(onExportProgress).not.toHaveBeenCalled()
    }
  )

  it('runs the export of a snapshot, unchanged by moving or removing clips', async () => {
    await startRunning()
    const job: ExportJob = { clips: [CLIP_A, CLIP_B], outputPath: OUT }
    expect(exportVideo).toHaveBeenCalledExactlyOnceWith(job)
    expect(exportState()).toEqual({ status: 'running', clips: [CLIP_A, CLIP_B], progress: null })

    useStore.getState().moveClip(CLIP_B.id, -1)
    useStore.getState().removeClip(CLIP_A.id)
    expect(exportState()).toEqual({ status: 'running', clips: [CLIP_A, CLIP_B], progress: null })
  })

  it('sets progress from events while running', async () => {
    await startRunning()
    pushProgress({ status: 'checking-formats' })
    expect(exportState()).toMatchObject({ progress: { status: 'checking-formats' } })
    pushProgress({ status: 'cutting-clips', clipIndex: 1 })
    expect(exportState()).toMatchObject({ progress: { status: 'cutting-clips', clipIndex: 1 } })
  })

  it.each([
    [
      'success',
      { kind: 'success', outputPath: OUT },
      { status: 'success', clips: [CLIP_A, CLIP_B], outputPath: OUT }
    ],
    ['cancelled', { kind: 'cancelled' }, { status: 'idle' }],
    ['error', ERROR_RESULT, ERROR]
  ] as [string, ExportResult, ExportState][])(
    'gives the %s state, unsubscribes, and ignores a late progress event',
    async (_name, result, state) => {
      const { done, finish } = await startRunning()
      finish(result)
      await done
      expect(exportState()).toEqual(state)
      expect(unsubscribe).toHaveBeenCalledTimes(1)
      pushProgress({ status: 'joining-clips' })
      expect(exportState()).toEqual(state)
    }
  )

  it('gives Lost contact… and unsubscribes when exportVideo rejects', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { done, fail } = await startRunning()
    fail(new Error('IPC failed'))
    await expect(done).resolves.toBeUndefined()
    expect(exportState()).toEqual({
      status: 'error',
      reason: 'Lost contact with the export process.',
      detail: 'IPC failed',
      tempDir: null
    })
    expect(unsubscribe).toHaveBeenCalledTimes(1)
    expect(consoleError).toHaveBeenCalledTimes(1)
  })

  it('gives Lost contact… when saveFile rejects', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    saveFile.mockRejectedValue(new Error('IPC failed'))
    await expect(useStore.getState().startExport()).resolves.toBeUndefined()
    expect(exportState()).toMatchObject({
      status: 'error',
      reason: 'Lost contact with the export process.',
      detail: 'IPC failed'
    })
    expect(exportVideo).not.toHaveBeenCalled()
  })

  it('does nothing while running', async () => {
    await startRunning()
    await useStore.getState().startExport()
    expect(saveFile).toHaveBeenCalledTimes(1)
    expect(exportVideo).toHaveBeenCalledTimes(1)
  })

  it('does nothing while cancelling', async () => {
    useStore.setState({ export: { status: 'cancelling' } })
    await useStore.getState().startExport()
    expect(saveFile).not.toHaveBeenCalled()
  })

  it('does nothing while the save dialog is open, and allows a new start once it closes', async () => {
    const dialog = deferred<AbsolutePath | null>()
    saveFile.mockReturnValueOnce(dialog.promise)
    const first = useStore.getState().startExport()
    await useStore.getState().startExport()
    expect(saveFile).toHaveBeenCalledTimes(1)

    dialog.resolve(null)
    await first
    saveFile.mockResolvedValueOnce(null)
    await useStore.getState().startExport()
    expect(saveFile).toHaveBeenCalledTimes(2)
  })

  it('starts again straight from success and from error', async () => {
    for (const state of [
      { status: 'success', clips: [CLIP_A], outputPath: OUT },
      ERROR
    ] as ExportState[]) {
      useStore.setState({ export: state })
      saveFile.mockResolvedValueOnce(OUT)
      exportVideo.mockResolvedValueOnce({ kind: 'cancelled' })
      await useStore.getState().startExport()
      expect(exportState()).toEqual({ status: 'idle' })
    }
    expect(exportVideo).toHaveBeenCalledTimes(2)
  })

  describe('cancelExport', () => {
    it('moves running to cancelling and calls cancelExport once', async () => {
      await startRunning()
      useStore.getState().cancelExport()
      expect(exportState()).toEqual({ status: 'cancelling' })
      useStore.getState().cancelExport()
      expect(cancelExport).toHaveBeenCalledTimes(1)
    })

    it.each([
      ['idle', { status: 'idle' }],
      ['cancelling', { status: 'cancelling' }],
      ['success', { status: 'success', clips: [CLIP_A], outputPath: OUT }],
      ['error', ERROR]
    ] as [string, ExportState][])('does nothing in %s', (_name, state) => {
      useStore.setState({ export: state })
      useStore.getState().cancelExport()
      expect(exportState()).toBe(state)
      expect(cancelExport).not.toHaveBeenCalled()
    })

    it('stays cancelling on a progress event', async () => {
      await startRunning()
      useStore.getState().cancelExport()
      pushProgress({ status: 'joining-clips' })
      expect(exportState()).toEqual({ status: 'cancelling' })
    })

    it.each([
      ['cancelled', { kind: 'cancelled' }, { status: 'idle' }],
      [
        'a too-late success',
        { kind: 'success', outputPath: OUT },
        { status: 'success', clips: [CLIP_A, CLIP_B], outputPath: OUT }
      ],
      ['a too-late error', ERROR_RESULT, ERROR]
    ] as [string, ExportResult, ExportState][])(
      'from cancelling, %s gives its state',
      async (_name, result, state) => {
        const { done, finish } = await startRunning()
        useStore.getState().cancelExport()
        finish(result)
        await done
        expect(exportState()).toEqual(state)
        expect(unsubscribe).toHaveBeenCalledTimes(1)
      }
    )

    it('logs a failed cancel call and stays cancelling', async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
      cancelExport.mockRejectedValue(new Error('IPC failed'))
      await startRunning()
      useStore.getState().cancelExport()
      await vi.waitFor(() => expect(consoleError).toHaveBeenCalledTimes(1))
      expect(exportState()).toEqual({ status: 'cancelling' })
    })
  })

  describe('dismissExport', () => {
    it.each([
      ['success', { status: 'success', clips: [CLIP_A], outputPath: OUT }],
      ['error', ERROR]
    ] as [string, ExportState][])('returns %s to idle', (_name, state) => {
      useStore.setState({ export: state })
      useStore.getState().dismissExport()
      expect(exportState()).toEqual({ status: 'idle' })
    })

    it.each([
      ['idle', { status: 'idle' }],
      ['running', { status: 'running', clips: [CLIP_A], progress: null }],
      ['cancelling', { status: 'cancelling' }]
    ] as [string, ExportState][])('does nothing in %s', (_name, state) => {
      useStore.setState({ export: state })
      useStore.getState().dismissExport()
      expect(exportState()).toBe(state)
    })
  })

  describe('changing the clips', () => {
    const SUCCESS: ExportState = { status: 'success', clips: [CLIP_A], outputPath: OUT }

    const changes: [string, () => void][] = [
      [
        'addClip',
        () => {
          useStore.getState().loadFile(A, 10)
          useStore.getState().addClip()
        }
      ],
      ['moveClip', () => useStore.getState().moveClip(CLIP_B.id, -1)],
      ['removeClip', () => useStore.getState().removeClip(CLIP_A.id)]
    ]

    it.each(changes)('%s dismisses success', (_name, change) => {
      useStore.setState({ export: SUCCESS })
      change()
      expect(exportState()).toEqual({ status: 'idle' })
    })

    it.each(changes)('%s leaves error as it was', (_name, change) => {
      useStore.setState({ export: ERROR })
      change()
      expect(exportState()).toBe(ERROR)
    })

    it.each([
      ['addClip with no file', () => useStore.getState().addClip()],
      ['moveClip off the end', () => useStore.getState().moveClip(CLIP_B.id, 1)],
      ['removeClip of an unknown id', () => useStore.getState().removeClip('x' as ClipId)]
    ] as [string, () => void][])('%s leaves success as it was', (_name, noChange) => {
      useStore.setState({ export: SUCCESS })
      noChange()
      expect(exportState()).toBe(SUCCESS)
    })
  })

  describe('showExportInFolder', () => {
    it('reveals the output in the success state', () => {
      useStore.setState({ export: { status: 'success', clips: [CLIP_A], outputPath: OUT } })
      useStore.getState().showExportInFolder()
      expect(showInFolder).toHaveBeenCalledExactlyOnceWith(OUT)
    })

    it.each([
      ['idle', { status: 'idle' }],
      ['running', { status: 'running', clips: [CLIP_A], progress: null }],
      ['cancelling', { status: 'cancelling' }],
      ['error', ERROR]
    ] as [string, ExportState][])('does nothing in %s', (_name, state) => {
      useStore.setState({ export: state })
      useStore.getState().showExportInFolder()
      expect(showInFolder).not.toHaveBeenCalled()
    })

    it('logs a failed call', async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
      showInFolder.mockRejectedValue(new Error('IPC failed'))
      useStore.setState({ export: { status: 'success', clips: [CLIP_A], outputPath: OUT } })
      useStore.getState().showExportInFolder()
      await vi.waitFor(() => expect(consoleError).toHaveBeenCalledTimes(1))
    })
  })
})
