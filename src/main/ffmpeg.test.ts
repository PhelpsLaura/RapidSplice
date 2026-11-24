// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { AbsolutePath } from '../shared/types'
import {
  CHECK_TIMEOUT_MS,
  THUMBNAIL_TIMEOUT_MS,
  checkFfmpeg,
  closeThumbnailQueue,
  extractThumbnail,
  parseFfmpegVersion,
  parseThumbnailArgs,
  queueThumbnail,
  resetThumbnailQueue,
  withMacInstallDirs
} from './ffmpeg'
import { allowFile, resetOpenedFiles } from './openedFiles'
import { runProcess, type ProcessOutcome, type RunningProcess } from './runProcess'

vi.mock('./runProcess')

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

// A process that has already finished; checkFfmpeg never kills it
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
      { timeoutMs: THUMBNAIL_TIMEOUT_MS }
    )
    expect(THUMBNAIL_TIMEOUT_MS).toBe(15_000)
  })

  it('writes a tiny time in fixed decimals, never in exponent form', async () => {
    mockOutcome(jpegExit(0, JPEG))
    await extractThumbnail(VIDEO, 1e-7)
    const args = vi.mocked(runProcess).mock.calls[0][1]
    expect(args[args.indexOf('-ss') + 1]).toBe('0.000000')
  })

  it('returns the JPEG bytes as a data URL', async () => {
    mockOutcome(jpegExit(0, JPEG))
    expect(await extractThumbnail(VIDEO, 1)).toBe(
      `data:image/jpeg;base64,${JPEG.toString('base64')}`
    )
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

describe('parseThumbnailArgs', () => {
  const OPENED = '/Users/me/first.mp4'
  beforeEach(() => {
    allowFile(OPENED as AbsolutePath)
  })

  it('accepts an opened file and time 0', () => {
    expect(parseThumbnailArgs([OPENED, 0])).toEqual({ sourceFile: OPENED, time: 0 })
  })

  it('accepts an opened file named with a path that normalizes to it', () => {
    expect(parseThumbnailArgs(['/Users/me/../me/first.mp4', 12.5])).toEqual({
      sourceFile: OPENED,
      time: 12.5
    })
  })

  it.each<[string, unknown[]]>([
    ['a file that was not opened', ['/Users/me/other.mp4', 1]],
    ['a relative path', ['first.mp4', 1]],
    ['a non-string path', [42, 1]],
    ['a negative time', [OPENED, -1]],
    ['a NaN time', [OPENED, NaN]],
    ['an infinite time', [OPENED, Infinity]],
    ['a string time', [OPENED, '1']],
    ['no arguments', []],
    ['one argument', [OPENED]],
    ['three arguments', [OPENED, 1, 2]]
  ])('rejects %s', (_, args) => {
    expect(parseThumbnailArgs(args)).toBeNull()
  })
})

describe('queueThumbnail', () => {
  const VIDEO = '/Users/me/first.mp4' as AbsolutePath

  it('extracts through the queue', async () => {
    vi.mocked(runProcess).mockReturnValue(running(exited(0, 'jpeg')))
    expect(await queueThumbnail(VIDEO, 1)).toBe(
      `data:image/jpeg;base64,${Buffer.from('jpeg').toString('base64')}`
    )
  })

  it('returns null without starting ffmpeg once the queue is closed', async () => {
    closeThumbnailQueue()
    expect(await queueThumbnail(VIDEO, 1)).toBeNull()
    expect(runProcess).not.toHaveBeenCalled()
  })
})
