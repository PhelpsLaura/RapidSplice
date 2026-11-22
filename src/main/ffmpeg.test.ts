// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { CHECK_TIMEOUT_MS, checkFfmpeg, parseFfmpegVersion, withMacInstallDirs } from './ffmpeg'
import { runProcess, type ProcessOutcome, type RunningProcess } from './runProcess'

vi.mock('./runProcess')

// clearMocks keeps implementations, so one test's outcomes would otherwise
// leak into a later test that forgets to set its own
beforeEach(() => {
  vi.mocked(runProcess).mockReset()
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
