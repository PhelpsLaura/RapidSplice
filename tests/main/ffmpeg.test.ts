// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { AbsolutePath, ClipId } from '../../src/shared/types'
import {
  CHECK_TIMEOUT_MS,
  THUMBNAIL_TIMEOUT_MS,
  cancelThumbnail,
  cancelWindowThumbnails,
  checkFfmpeg,
  closeThumbnailQueue,
  extractThumbnail,
  ffmpegSeconds,
  parseClipId,
  parseFfmpegVersion,
  parseThumbnailArgs,
  queueThumbnail,
  requestThumbnail,
  resetThumbnailQueue,
  withMacInstallDirs
} from '../../src/main/ffmpeg'
import { allowOpenedPath, resetOpenedFiles } from '../../src/main/openedFiles'
import { runProcess, type ProcessOutcome, type RunningProcess } from '../../src/main/runProcess'

// Only runProcess is stubbed; succeeded stays real
vi.mock('../../src/main/runProcess', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/main/runProcess')>()),
  runProcess: vi.fn()
}))

// clearMocks keeps implementations, so one test's outcomes would otherwise
// leak into a later test that forgets to set its own. The opened files and
// the thumbnail queue are module state.
beforeEach(() => {
  vi.mocked(runProcess).mockReset()
  resetOpenedFiles()
  resetThumbnailQueue()
})

const RELEASE_LINE = 'ffmpeg version 9.0.2 Copyright (c) 2000-2026 the FFmpeg developers'

function exited(code: number, stdout = ''): ProcessOutcome {
  return { kind: 'exited', code, signal: null, stdout: Buffer.from(stdout), stderr: '' }
}

const notOnPath: ProcessOutcome = {
  kind: 'failed-to-start',
  error: Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' })
}

// A process that has already finished
function running(outcome: ProcessOutcome): RunningProcess {
  return { done: Promise.resolve(outcome), kill: () => {} }
}

function mockOutcomes(ffmpeg: ProcessOutcome, ffprobe: ProcessOutcome): void {
  vi.mocked(runProcess).mockImplementation((command) =>
    running(command === 'ffmpeg' ? ffmpeg : ffprobe)
  )
}

describe('checkFfmpeg', () => {
  it('reports both found, with the ffmpeg version', async () => {
    mockOutcomes(exited(0, `${RELEASE_LINE}\nbuilt with clang`), exited(0))
    expect(await checkFfmpeg()).toEqual({
      ffmpeg: { found: true, version: '9.0.2' },
      ffprobe: true
    })
    expect(runProcess).toHaveBeenCalledWith('ffmpeg', ['-version'], {
      timeoutMs: CHECK_TIMEOUT_MS
    })
    expect(runProcess).toHaveBeenCalledWith('ffprobe', ['-version'], {
      timeoutMs: CHECK_TIMEOUT_MS
    })
  })

  it('reports ffmpeg missing and ffprobe found', async () => {
    mockOutcomes(notOnPath, exited(0))
    expect(await checkFfmpeg()).toEqual({ ffmpeg: { found: false }, ffprobe: true })
  })

  it('reports ffmpeg found and ffprobe missing', async () => {
    mockOutcomes(exited(0, RELEASE_LINE), notOnPath)
    expect(await checkFfmpeg()).toEqual({
      ffmpeg: { found: true, version: '9.0.2' },
      ffprobe: false
    })
  })

  it('reports both missing', async () => {
    mockOutcomes(notOnPath, notOnPath)
    expect(await checkFfmpeg()).toEqual({ ffmpeg: { found: false }, ffprobe: false })
  })

  it('counts a non-zero exit as missing', async () => {
    mockOutcomes(exited(1, RELEASE_LINE), exited(1))
    expect(await checkFfmpeg()).toEqual({ ffmpeg: { found: false }, ffprobe: false })
  })

  it('counts a timed-out binary as missing', async () => {
    mockOutcomes({ kind: 'timed-out' }, exited(0))
    expect(await checkFfmpeg()).toEqual({ ffmpeg: { found: false }, ffprobe: true })
  })
})

describe('parseFfmpegVersion', () => {
  it('reads a release build', () => {
    expect(parseFfmpegVersion(`${RELEASE_LINE}\nbuilt with Apple clang`)).toBe('9.0.2')
  })

  it('reads a git build', () => {
    expect(
      parseFfmpegVersion(
        'ffmpeg version N-118000-g1234abcd Copyright (c) 2000-2026 the FFmpeg developers'
      )
    ).toBe('N-118000-g1234abcd')
  })

  it("returns 'unknown' for an unrecognized line", () => {
    expect(parseFfmpegVersion('something else entirely')).toBe('unknown')
    expect(parseFfmpegVersion('')).toBe('unknown')
  })
})

describe('withMacInstallDirs', () => {
  it("appends the install folders to launchd's PATH", () => {
    expect(withMacInstallDirs('/usr/bin:/bin:/usr/sbin:/sbin')).toBe(
      '/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin:/opt/local/bin'
    )
  })

  it('keeps folders already on PATH where they are', () => {
    expect(withMacInstallDirs('/usr/local/bin:/usr/bin:/opt/homebrew/bin')).toBe(
      '/usr/local/bin:/usr/bin:/opt/homebrew/bin:/opt/local/bin'
    )
  })

  it('handles a missing or empty PATH', () => {
    const all = '/opt/homebrew/bin:/usr/local/bin:/opt/local/bin'
    expect(withMacInstallDirs(undefined)).toBe(all)
    expect(withMacInstallDirs('')).toBe(all)
  })
})

describe('ffmpegSeconds', () => {
  it('writes a tiny time in decimal, not exponent form', () => {
    expect(ffmpegSeconds(9e-7)).toBe('0.000001')
  })
})

describe('extractThumbnail', () => {
  const VIDEO = '/Users/me/My Videos/take "1".mp4' as AbsolutePath
  const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9])

  function mockOutcome(outcome: ProcessOutcome): void {
    vi.mocked(runProcess).mockReturnValue(running(outcome))
  }

  function jpegExit(code: number, stdout: Buffer): ProcessOutcome {
    return { kind: 'exited', code, signal: null, stdout, stderr: '' }
  }

  it('runs the thumbnail command with the path and time as their own arguments', async () => {
    mockOutcome(jpegExit(0, JPEG))
    await extractThumbnail(VIDEO, 5.25)
    expect(runProcess).toHaveBeenCalledTimes(1)
    expect(runProcess).toHaveBeenCalledWith(
      'ffmpeg',
      [
        '-nostdin',
        '-loglevel',
        'error',
        '-ss',
        '5.250000',
        '-i',
        VIDEO,
        '-frames:v',
        '1',
        '-vf',
        'scale=320:-1:reset_sar=1',
        '-f',
        'image2pipe',
        '-c:v',
        'mjpeg',
        '-'
      ],
      { timeoutMs: THUMBNAIL_TIMEOUT_MS, signal: undefined }
    )
    expect(THUMBNAIL_TIMEOUT_MS).toBe(15_000)
  })

  it('passes the abort signal on to runProcess', async () => {
    mockOutcome(jpegExit(0, JPEG))
    const { signal } = new AbortController()
    await extractThumbnail(VIDEO, 1, signal)
    expect(vi.mocked(runProcess).mock.calls[0]![2]).toEqual({
      timeoutMs: THUMBNAIL_TIMEOUT_MS,
      signal
    })
  })

  it('writes a tiny time in fixed decimals, never in exponent form', async () => {
    mockOutcome(jpegExit(0, JPEG))
    await extractThumbnail(VIDEO, 1e-7)
    const args = vi.mocked(runProcess).mock.calls[0]![1]
    expect(args[args.indexOf('-ss') + 1]).toBe('0.000000')
  })

  it('returns the JPEG bytes in an array of their own', async () => {
    // A view into a larger buffer, as Node's pooled Buffers can be
    const pooled = Buffer.concat([Buffer.from('before'), JPEG, Buffer.from('after')])
    const view = pooled.subarray(6, 6 + JPEG.length)
    mockOutcome(jpegExit(0, view))
    const bytes = await extractThumbnail(VIDEO, 1)
    expect(bytes).toBeInstanceOf(Uint8Array)
    expect(Buffer.from(bytes!)).toEqual(JPEG)
    // IPC sends the whole underlying buffer, so it must hold only the JPEG
    expect(bytes!.buffer.byteLength).toBe(JPEG.length)
  })

  it.each<[string, ProcessOutcome]>([
    ['a non-zero exit with no output (time past the last frame)', jpegExit(234, Buffer.alloc(0))],
    ['a non-zero exit with output', jpegExit(1, JPEG)],
    ['exit 0 with no output', jpegExit(0, Buffer.alloc(0))],
    [
      'a signal',
      { kind: 'exited', code: null, signal: 'SIGKILL', stdout: Buffer.alloc(0), stderr: '' }
    ],
    ['failed-to-start', notOnPath],
    ['timed-out', { kind: 'timed-out' }],
    ['output-too-large', { kind: 'output-too-large' }],
    ['output-error', { kind: 'output-error', error: new Error('EPIPE') }],
    ['cancelled', { kind: 'cancelled' }],
    ['kill-failed', { kind: 'kill-failed' }]
  ])('returns null for %s', async (_, outcome) => {
    mockOutcome(outcome)
    expect(await extractThumbnail(VIDEO, 1)).toBeNull()
  })
})

describe('parseClipId', () => {
  it('accepts a nanoid', () => {
    expect(parseClipId('V1StGXR8_Z5jdHi6B-myT')).toBe('V1StGXR8_Z5jdHi6B-myT')
  })

  it.each<[string, unknown]>([
    ['an empty string', ''],
    ['a string over 64 characters', 'a'.repeat(65)],
    ['other characters', 'a/b'],
    ['a number', 42],
    ['undefined', undefined]
  ])('rejects %s', (_, value) => {
    expect(parseClipId(value)).toBeNull()
  })
})

describe('parseThumbnailArgs', () => {
  const OPENED = '/Users/me/first.mp4'
  const ID = 'clip-1'
  beforeEach(() => {
    allowOpenedPath(OPENED as AbsolutePath)
  })

  it('accepts a clip id, an opened file and time 0', () => {
    expect(parseThumbnailArgs([ID, OPENED, 0])).toEqual({
      clipId: ID,
      sourceFile: OPENED,
      time: 0
    })
  })

  it('accepts an opened file named with a path that normalizes to it', () => {
    expect(parseThumbnailArgs([ID, '/Users/me/../me/first.mp4', 12.5])).toEqual({
      clipId: ID,
      sourceFile: OPENED,
      time: 12.5
    })
  })

  it.each<[string, unknown[]]>([
    ['a bad clip id', ['a/b', OPENED, 1]],
    ['a non-string clip id', [1, OPENED, 1]],
    ['a file that was not opened', [ID, '/Users/me/other.mp4', 1]],
    ['a relative path', [ID, 'first.mp4', 1]],
    ['a non-string path', [ID, 42, 1]],
    ['a negative time', [ID, OPENED, -1]],
    ['a NaN time', [ID, OPENED, NaN]],
    ['an infinite time', [ID, OPENED, Infinity]],
    ['a string time', [ID, OPENED, '1']],
    ['no arguments', []],
    ['the old two arguments', [OPENED, 1]],
    ['four arguments', [ID, OPENED, 1, 2]]
  ])('rejects %s', (_, args) => {
    expect(parseThumbnailArgs(args)).toBeNull()
  })
})

describe('queueThumbnail', () => {
  const VIDEO = '/Users/me/first.mp4' as AbsolutePath

  it('extracts through the queue', async () => {
    vi.mocked(runProcess).mockReturnValue(running(exited(0, 'jpeg')))
    expect(Buffer.from((await queueThumbnail(VIDEO, 1))!)).toEqual(Buffer.from('jpeg'))
  })

  it('returns null without starting ffmpeg when aborted while queued', async () => {
    untilAborted()
    void queueThumbnail(VIDEO, 1)
    void queueThumbnail(VIDEO, 2)
    const controller = new AbortController()
    const queued = queueThumbnail(VIDEO, 3, controller.signal)
    controller.abort()
    expect(await queued).toBeNull()
    expect(runProcess).toHaveBeenCalledTimes(2)
  })

  it('returns null without starting ffmpeg once the queue is closed', async () => {
    closeThumbnailQueue()
    expect(await queueThumbnail(VIDEO, 1)).toBeNull()
    expect(runProcess).not.toHaveBeenCalled()
  })

  // Only a broken extractThumbnail contract reaches this; the error
  // propagates rather than becoming a silent null
  it('rejects with any other error from the extraction', async () => {
    const error = new Error('unexpected')
    vi.mocked(runProcess).mockImplementation(() => {
      throw error
    })
    await expect(queueThumbnail(VIDEO, 1)).rejects.toBe(error)
  })
})

// Each ffmpeg runs until its abort signal fires, then ends `cancelled`
function untilAborted(): void {
  vi.mocked(runProcess).mockImplementation((_command, _args, options) => ({
    done: new Promise<ProcessOutcome>((resolve) => {
      options?.signal?.addEventListener('abort', () => resolve({ kind: 'cancelled' }))
    }),
    kill: () => {}
  }))
}

// Lets settled promises' callbacks run
function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

describe('requestThumbnail', () => {
  const VIDEO = '/Users/me/first.mp4' as AbsolutePath
  const times = (): unknown[] =>
    vi.mocked(runProcess).mock.calls.map(([, args]) => args[args.indexOf('-ss') + 1])

  beforeEach(() => {
    untilAborted()
  })

  it('extracts the frame', async () => {
    vi.mocked(runProcess).mockReturnValue(running(exited(0, 'jpeg')))
    expect(Buffer.from((await requestThumbnail(1, 'a' as ClipId, VIDEO, 1))!)).toEqual(
      Buffer.from('jpeg')
    )
  })

  it("cancelThumbnail kills a running request's ffmpeg, which frees its slot", async () => {
    const a = requestThumbnail(1, 'a' as ClipId, VIDEO, 1)
    void requestThumbnail(1, 'b' as ClipId, VIDEO, 2)
    void requestThumbnail(1, 'c' as ClipId, VIDEO, 3)
    await flush()
    expect(times()).toEqual(['1.000000', '2.000000'])

    cancelThumbnail(1, 'a' as ClipId)
    expect(await a).toBeNull()
    await flush()
    expect(times()).toEqual(['1.000000', '2.000000', '3.000000'])
  })

  it('cancelThumbnail takes a queued request out without starting ffmpeg', async () => {
    void requestThumbnail(1, 'a' as ClipId, VIDEO, 1)
    void requestThumbnail(1, 'b' as ClipId, VIDEO, 2)
    const c = requestThumbnail(1, 'c' as ClipId, VIDEO, 3)
    void requestThumbnail(1, 'd' as ClipId, VIDEO, 4)
    await flush()

    cancelThumbnail(1, 'c' as ClipId)
    expect(await c).toBeNull()
    cancelThumbnail(1, 'a' as ClipId)
    await flush()
    expect(times()).toEqual(['1.000000', '2.000000', '4.000000'])
  })

  it("cancelThumbnail only stops that window's request for that clip", async () => {
    vi.mocked(runProcess).mockReturnValue(running(exited(0, 'jpeg')))
    const sameClipOtherWindow = requestThumbnail(2, 'a' as ClipId, VIDEO, 1)
    const otherClip = requestThumbnail(1, 'b' as ClipId, VIDEO, 2)
    cancelThumbnail(1, 'a' as ClipId)
    expect(await sameClipOtherWindow).not.toBeNull()
    expect(await otherClip).not.toBeNull()
  })

  it("cancelWindowThumbnails stops all of one window's requests, running and queued", async () => {
    const one = [1, 2, 3].map((t) => requestThumbnail(1, `c${t}` as ClipId, VIDEO, t))
    const two = requestThumbnail(2, 'c9' as ClipId, VIDEO, 9)
    await flush()

    cancelWindowThumbnails(1)
    expect(await Promise.all(one)).toEqual([null, null, null])
    await flush()
    // Window 2's request takes a freed slot; window 1's queued one never ran
    expect(times()).toEqual(['1.000000', '2.000000', '9.000000'])
    cancelWindowThumbnails(2)
    expect(await two).toBeNull()
  })

  it('a second request for the same clip cancels the first', async () => {
    const first = requestThumbnail(1, 'a' as ClipId, VIDEO, 1)
    const second = requestThumbnail(1, 'a' as ClipId, VIDEO, 2)
    expect(await first).toBeNull()
    // The first's cleanup doesn't remove the second, so it can still be cancelled
    await flush()
    cancelThumbnail(1, 'a' as ClipId)
    expect(await second).toBeNull()
  })

  it('cancelling an unknown or finished request does nothing', async () => {
    vi.mocked(runProcess).mockReturnValue(running(exited(0, 'jpeg')))
    await requestThumbnail(1, 'a' as ClipId, VIDEO, 1)
    expect(() => cancelThumbnail(1, 'a' as ClipId)).not.toThrow()
    expect(() => cancelThumbnail(3, 'zzz' as ClipId)).not.toThrow()
    expect(() => cancelWindowThumbnails(3)).not.toThrow()
  })
})
