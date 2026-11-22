import type { FfmpegCheckResult } from '../shared/types'
import { runProcess, type ProcessOutcome } from './runProcess'

// `-version` returns at once, but a hung binary or shim on PATH would otherwise
// leave the check, and the app, waiting forever with no modal. Generous, since
// macOS can take a few seconds to scan a binary on its first run.
export const CHECK_TIMEOUT_MS = 10_000

// Where ffmpeg is usually installed on macOS: Homebrew on Apple silicon, then
// Homebrew on Intel (and manual installs), then MacPorts
const MAC_INSTALL_DIRS = ['/opt/homebrew/bin', '/usr/local/bin', '/opt/local/bin']

// `path` with MAC_INSTALL_DIRS appended, skipping any already on it. An app
// launched from Finder or the Dock gets launchd's PATH (/usr/bin:/bin:/usr/sbin:/sbin),
// which has none of them. Appended, so a folder the user put first still wins.
export function withMacInstallDirs(path: string | undefined): string {
  const dirs = (path ?? '').split(':').filter((dir) => dir !== '')
  const missing = MAC_INSTALL_DIRS.filter((dir) => !dirs.includes(dir))
  return [...dirs, ...missing].join(':')
}

// Found means "ran and exited 0", so a broken or hung install counts as missing
function succeeded(
  outcome: ProcessOutcome
): outcome is Extract<ProcessOutcome, { kind: 'exited' }> {
  return outcome.kind === 'exited' && outcome.code === 0
}

export async function checkFfmpeg(): Promise<FfmpegCheckResult> {
  const [ffmpeg, ffprobe] = await Promise.all([
    runProcess('ffmpeg', ['-version'], { timeoutMs: CHECK_TIMEOUT_MS }).done,
    runProcess('ffprobe', ['-version'], { timeoutMs: CHECK_TIMEOUT_MS }).done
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
