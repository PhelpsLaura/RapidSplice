import type { AbsolutePath, FfmpegCheckResult, JpegBytes } from '../shared/types'
import { limitConcurrency, QueueClosedError, TaskAbortedError } from './limitConcurrency'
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

// The frame at `time` as a 320px-wide JPEG, or null if anything went wrong
// or `signal` aborted (which kills ffmpeg). Never throws or rejects.
//   -nostdin: runProcess gives it no stdin anyway; this makes that explicit.
//   -loglevel error: stderr isn't shown, but keeps the collected tail small.
//   reset_sar=1: uses the display aspect ratio, so a non-square-pixel source
//     isn't squashed (<img> ignores the JPEG's sample aspect ratio).
//   toFixed(6): String() would write tiny times as `5e-7`, which -ss rejects.
export async function extractThumbnail(
  sourceFile: AbsolutePath,
  time: number,
  signal?: AbortSignal
): Promise<JpegBytes | null> {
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
    { timeoutMs: THUMBNAIL_TIMEOUT_MS, signal }
  ).done
  // A time past the last frame gives no frame. ffmpeg exits non-zero then,
  // but that isn't documented, so an empty exit 0 is a failure too.
  if (!succeeded(outcome) || outcome.stdout.length === 0) return null
  // A copy into its own ArrayBuffer: IPC sends a typed array's whole
  // underlying buffer, and a Buffer may be a view into a larger shared one
  return new Uint8Array(outcome.stdout)
}

// A clip id sent by the renderer, or null unless it looks like one. Only used
// as a key for thumbnail requests, so the check just keeps it short and plain.
export function parseClipId(value: unknown): string | null {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value) ? value : null
}

// The renderer's `getThumbnail` arguments, or null unless they are a clip id,
// a file the user opened this session and a finite time >= 0. The allow list
// keeps the renderer from reading frames of files the user never opened.
export function parseThumbnailArgs(
  args: unknown[]
): { clipId: string; sourceFile: AbsolutePath; time: number } | null {
  if (args.length !== 3) return null
  const [id, path, time] = args
  const clipId = parseClipId(id)
  if (clipId === null || typeof path !== 'string' || typeof time !== 'number') return null
  if (!Number.isFinite(time) || time < 0) return null
  const sourceFile = toAbsolutePath(path)
  if (sourceFile === null || !isAllowed(sourceFile)) return null
  return { clipId, sourceFile, time }
}

let thumbnailQueue = limitConcurrency(THUMBNAIL_CONCURRENCY)

// extractThumbnail through the queue. Null once the queue is closed, or when
// `signal` aborts: a queued request leaves the queue without starting, and a
// running one has its ffmpeg killed, so either way its slot is freed at once.
export async function queueThumbnail(
  sourceFile: AbsolutePath,
  time: number,
  signal?: AbortSignal
): Promise<JpegBytes | null> {
  try {
    return await thumbnailQueue.run(() => extractThumbnail(sourceFile, time, signal), { signal })
  } catch (e) {
    if (e instanceof QueueClosedError || e instanceof TaskAbortedError) return null
    throw e
  }
}

// Thumbnail requests not yet settled (queued or running), by the id of the
// window that sent them and then by clip id, so a deleted clip or a reloaded
// or closed window can stop its own requests
const thumbnailRequests = new Map<number, Map<string, AbortController>>()

// queueThumbnail for a clip in a window, cancellable with cancelThumbnail and
// cancelWindowThumbnails. A second request for the same clip cancels the first.
export async function requestThumbnail(
  windowId: number,
  clipId: string,
  sourceFile: AbsolutePath,
  time: number
): Promise<JpegBytes | null> {
  cancelThumbnail(windowId, clipId)
  const controller = new AbortController()
  let byClip = thumbnailRequests.get(windowId)
  if (byClip === undefined) {
    byClip = new Map()
    thumbnailRequests.set(windowId, byClip)
  }
  byClip.set(clipId, controller)
  try {
    return await queueThumbnail(sourceFile, time, controller.signal)
  } finally {
    // Unless a newer request for the clip has taken its place
    if (byClip.get(clipId) === controller) byClip.delete(clipId)
    if (byClip.size === 0 && thumbnailRequests.get(windowId) === byClip) {
      thumbnailRequests.delete(windowId)
    }
  }
}

// Stops the clip's request; it resolves null. Does nothing if there is none.
export function cancelThumbnail(windowId: number, clipId: string): void {
  thumbnailRequests.get(windowId)?.get(clipId)?.abort()
}

// Stops every request from the window, for when it reloads or closes: the
// page that asked is gone, so nothing would use the results
export function cancelWindowThumbnails(windowId: number): void {
  for (const controller of thumbnailRequests.get(windowId)?.values() ?? []) controller.abort()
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
  thumbnailRequests.clear()
}
