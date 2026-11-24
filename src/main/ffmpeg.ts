import type { AbsolutePath, FfmpegCheckResult, JpegDataUrl } from '../shared/types'
import { limitConcurrency, QueueClosedError } from './limitConcurrency'
import { isAllowed } from './openedFiles'
import { toAbsolutePath } from './paths'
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

// Seeking to a keyframe and decoding up to the time is usually well under a
// second, but a long keyframe interval, a slow disk or a cold first run can
// take longer. Counted from when ffmpeg starts, not from when it was queued.
export const THUMBNAIL_TIMEOUT_MS = 15_000

// At most this many thumbnail extractions run at once; the rest wait in order
export const THUMBNAIL_CONCURRENCY = 2

// The frame at `time` as a 320px-wide JPEG, or null if anything went wrong.
// Never throws or rejects.
//   -nostdin: runProcess gives it no stdin anyway; this makes that explicit.
//   -loglevel error: stderr isn't shown, but keeps the collected tail small.
//   reset_sar=1: uses the display aspect ratio, so a non-square-pixel source
//     isn't squashed (<img> ignores the JPEG's sample aspect ratio).
//   toFixed(6): String() would write tiny times as `5e-7`, which -ss rejects.
export async function extractThumbnail(
  sourceFile: AbsolutePath,
  time: number
): Promise<JpegDataUrl | null> {
  const outcome = await runProcess(
    'ffmpeg',
    [
      '-nostdin',
      '-loglevel',
      'error',
      '-ss',
      time.toFixed(6),
      '-i',
      sourceFile,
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
  ).done
  // A time past the last frame gives no frame. ffmpeg exits non-zero then,
  // but that isn't documented, so an empty exit 0 is a failure too.
  if (!succeeded(outcome) || outcome.stdout.length === 0) return null
  return `data:image/jpeg;base64,${outcome.stdout.toString('base64')}`
}

// The renderer's `getThumbnail` arguments, or null unless they are a file
// the user opened this session and a finite time >= 0. The allow list keeps
// the renderer from reading frames of files the user never opened.
export function parseThumbnailArgs(
  args: unknown[]
): { sourceFile: AbsolutePath; time: number } | null {
  if (args.length !== 2) return null
  const [path, time] = args
  if (typeof path !== 'string' || typeof time !== 'number') return null
  if (!Number.isFinite(time) || time < 0) return null
  const sourceFile = toAbsolutePath(path)
  if (sourceFile === null || !isAllowed(sourceFile)) return null
  return { sourceFile, time }
}

let thumbnailQueue = limitConcurrency(THUMBNAIL_CONCURRENCY)

// extractThumbnail through the queue. Null once the queue is closed.
export async function queueThumbnail(
  sourceFile: AbsolutePath,
  time: number
): Promise<JpegDataUrl | null> {
  try {
    return await thumbnailQueue.run(() => extractThumbnail(sourceFile, time))
  } catch (e) {
    if (e instanceof QueueClosedError) return null
    throw e
  }
}

// Called on quit, before the process sweep. The sweep's kills settle the
// running extractions and free their slots; with the queue closed, no queued
// request starts ffmpeg in them.
export function closeThumbnailQueue(): void {
  thumbnailQueue.close()
}

// For tests only: the queue is module state
export function resetThumbnailQueue(): void {
  thumbnailQueue = limitConcurrency(THUMBNAIL_CONCURRENCY)
}
