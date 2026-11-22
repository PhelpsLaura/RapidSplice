// @vitest-environment node
import { ChildProcess } from 'child_process'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { CHECK_TIMEOUT_MS, checkFfmpeg, parseFfmpegVersion } from './ffmpeg'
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

// A process that has already finished is never killed, so it needs no child
function running(outcome: ProcessOutcome): RunningProcess {
  return { child: null, done: Promise.resolve(outcome) }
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
    expect(runProcess).toHaveBeenCalledWith('ffmpeg', ['-version'])
    expect(runProcess).toHaveBeenCalledWith('ffprobe', ['-version'])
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

  describe('timeout', () => {
    // A real ChildProcess that was never spawned, so the test can watch
    // kill() without a cast; the spy stops it touching any real process
    function fakeChild(): { child: ChildProcess; kill: ReturnType<typeof vi.fn> } {
      const child = new ChildProcess()
      const kill = vi.spyOn(child, 'kill').mockReturnValue(true)
      return { child, kill }
    }

    // Lets a test see whether checkFfmpeg has settled without awaiting it
    function track<T>(promise: Promise<T>): { settled: () => boolean } {
      let settled = false
      void promise.finally(() => (settled = true))
      return { settled: () => settled }
    }

    beforeEach(() => {
      vi.useFakeTimers()
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    it('kills a hung binary with SIGKILL and counts it as missing at CHECK_TIMEOUT_MS', async () => {
      const { child, kill } = fakeChild()
      vi.mocked(runProcess).mockImplementation((command) =>
        command === 'ffmpeg'
          ? { child, done: new Promise<ProcessOutcome>(() => {}) }
          : running(exited(0))
      )

      const result = checkFfmpeg()
      const tracked = track(result)
      await vi.advanceTimersByTimeAsync(CHECK_TIMEOUT_MS - 1)
      expect(tracked.settled()).toBe(false)
      expect(kill).not.toHaveBeenCalled()

      await vi.advanceTimersByTimeAsync(1)
      expect(await result).toEqual({ ffmpeg: { found: false }, ffprobe: true })
      expect(kill).toHaveBeenCalledExactlyOnceWith('SIGKILL')
    })

    it("doesn't kill a binary that finishes just before the timeout", async () => {
      const { child, kill } = fakeChild()
      let finish: (outcome: ProcessOutcome) => void = () => {}
      vi.mocked(runProcess).mockImplementation((command) =>
        command === 'ffmpeg'
          ? { child, done: new Promise<ProcessOutcome>((resolve) => (finish = resolve)) }
          : running(exited(0))
      )

      const result = checkFfmpeg()
      await vi.advanceTimersByTimeAsync(CHECK_TIMEOUT_MS - 1)
      finish(exited(0, RELEASE_LINE))
      await vi.advanceTimersByTimeAsync(CHECK_TIMEOUT_MS)
      expect(await result).toEqual({ ffmpeg: { found: true, version: '9.0.2' }, ffprobe: true })
      expect(kill).not.toHaveBeenCalled()
    })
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
