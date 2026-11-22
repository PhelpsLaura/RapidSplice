import type { FfmpegCheckResult } from '../shared/types'
import { runProcess, type ProcessOutcome, type RunningProcess } from './runProcess'

// `-version` returns at once, but a hung binary or shim on PATH would otherwise
// leave the check, and the app, waiting forever with no modal. Generous, since
// macOS can take a few seconds to scan a binary on its first run.
export const CHECK_TIMEOUT_MS = 10_000

// Resolves null, and kills the child, if it hasn't finished within `ms`
function withTimeout(running: RunningProcess, ms: number): Promise<ProcessOutcome | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      // SIGKILL, not the default SIGTERM: a hung process may ignore SIGTERM,
      // and `-version` has nothing to clean up, so there's no reason to ask
      // politely first. (On Windows, kill() always terminates forcefully.)
      running.child?.kill('SIGKILL')
      resolve(null)
    }, ms)
    void running.done.then((outcome) => {
      clearTimeout(timer)
      resolve(outcome)
    })
  })
}

// Found means "ran and exited 0", so a broken or hung install counts as missing
function succeeded(
  outcome: ProcessOutcome | null
): outcome is Extract<ProcessOutcome, { kind: 'exited' }> {
  return outcome?.kind === 'exited' && outcome.code === 0
}

export async function checkFfmpeg(): Promise<FfmpegCheckResult> {
  const [ffmpeg, ffprobe] = await Promise.all([
    withTimeout(runProcess('ffmpeg', ['-version']), CHECK_TIMEOUT_MS),
    withTimeout(runProcess('ffprobe', ['-version']), CHECK_TIMEOUT_MS)
  ])
  return {
    ffmpeg: succeeded(ffmpeg)
      ? { found: true, version: parseFfmpegVersion(ffmpeg.stdout.toString('utf8')) }
      : { found: false },
    ffprobe: succeeded(ffprobe)
  }
}

// The token after "ffmpeg version " on the first line of `ffmpeg -version`:
// `9.0.2` for a release build, `N-118000-g1234abcd` for a git build.
// ffmpeg ran, so an unrecognized line still means found, with version 'unknown'.
export function parseFfmpegVersion(stdout: string): string {
  const firstLine = stdout.split(/\r?\n/, 1)[0]
  const match = /^ffmpeg version (\S+)/.exec(firstLine)
  return match ? match[1] : 'unknown'
}
