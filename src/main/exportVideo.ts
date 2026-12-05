import { randomBytes } from 'crypto'
import { rmSync } from 'fs'
import { mkdtemp, realpath, rename, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { basename, dirname, extname, join } from 'path'
import type { WebContents } from 'electron'
import {
  nonEmpty,
  type AbsolutePath,
  type Clip,
  type ExportJob,
  type ExportProgress,
  type ExportResult
} from '../shared/types'
import { assertNever } from '../shared/assertNever'
import { clipDuration, isValidRange } from '../shared/clips'
import { errorMessage } from '../shared/errors'
import { allowExportedPath, exportToPathIsAllowed } from './exportOutputs'
import { ffmpegSeconds, parseClipId } from './ffmpeg'
import { sendExportProgress } from './ipc'
import { openedPathIsAllowed } from './openedFiles'
import { toAbsolutePath } from './paths'
import { runProcess, succeeded, type ProcessOutcome } from './runProcess'

// A probe only reads headers, so it should finish at once
export const PROBE_TIMEOUT_MS = 30_000

// More clips than anyone would mark by hand; keeps a bad request small
export const MAX_CLIPS = 1000

const UNEXPECTED_REASON = 'Something went wrong during the export.'

function exportError(
  reason: string,
  detail: string | null = null,
  tempDir: string | null = null
): ExportResult {
  return { kind: 'error', reason, detail, tempDir }
}

const CANCELLED: ExportResult = { kind: 'cancelled' }

// Argument Check

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseClip(value: unknown): Clip | null {
  if (!isRecord(value)) return null
  const { id, sourceFile, startTime, endTime } = value
  const clipId = parseClipId(id)
  if (clipId === null || typeof sourceFile !== 'string') return null
  if (typeof startTime !== 'number' || typeof endTime !== 'number') return null
  if (!Number.isFinite(startTime) || !Number.isFinite(endTime)) return null
  if (startTime < 0 || !isValidRange(startTime, endTime)) return null
  const source = toAbsolutePath(sourceFile)
  if (source === null || !openedPathIsAllowed(source)) return null
  return { id: clipId, sourceFile: source, startTime, endTime }
}

// The output must have been chosen in the save dialog and every clip's source
// must be an opened file. Rebuilt from the checked values, so no extra fields
// come through.
export function parseExportJob(args: unknown[]): ExportJob | null {
  if (args.length !== 1 || !isRecord(args[0])) return null
  const { clips, outputPath } = args[0]
  if (typeof outputPath !== 'string') return null
  const output = toAbsolutePath(outputPath)
  if (output === null || !exportToPathIsAllowed(output)) return null
  if (!Array.isArray(clips) || clips.length === 0 || clips.length > MAX_CLIPS) return null

  const parsed: Clip[] = []
  for (const value of clips) {
    const clip = parseClip(value)
    if (clip === null) return null
    parsed.push(clip)
  }
  const nonEmptyClips = nonEmpty(parsed)
  if (nonEmptyClips === null) return null
  return { clips: nonEmptyClips, outputPath: output }
}

// Output-Is-a-Source Guard

// The output's real path. It may not exist yet, so its folder is resolved
// instead and the name put back.
async function realOutputPath(path: AbsolutePath): Promise<string> {
  try {
    return await realpath(path)
  } catch {
    try {
      return join(await realpath(dirname(path)), basename(path))
    } catch {
      return path
    }
  }
}

// Differs from realOutputPath because a source must already exist
async function realSourcePath(path: AbsolutePath): Promise<string> {
  try {
    return await realpath(path)
  } catch {
    return path
  }
}

// macOS and Windows filesystems are case-insensitive by default, and APFS is
// also insensitive to Unicode normalization (`é` as one code point or two)
function comparisonKey(path: string, platform: NodeJS.Platform): string {
  const normalized = path.normalize('NFC')
  return platform === 'darwin' || platform === 'win32' ? normalized.toLowerCase() : normalized
}

// The first source the output would overwrite, or null. Compares real paths,
// so a symlink, a different letter case or Unicode form can't hide a match.
export async function findSourceAtOutput(
  outputPath: AbsolutePath,
  sources: AbsolutePath[],
  platform: NodeJS.Platform = process.platform
): Promise<AbsolutePath | null> {
  const output = comparisonKey(await realOutputPath(outputPath), platform)
  for (const source of sources) {
    if (comparisonKey(await realSourcePath(source), platform) === output) return source
  }
  return null
}

// Format Check

// A missing field, or one of the wrong type, is 'unknown'
export interface SourceFormat {
  video: {
    codec: string
    profile: string
    resolution: string
    pixelFormat: string
    frameRate: string
  }
  // Every audio stream, in order
  audio: { codec: string; sampleRate: string; channels: string }[]
}

const UNKNOWN = 'unknown'

function stringField(stream: Record<string, unknown>, key: string): string {
  const value = stream[key]
  return typeof value === 'string' ? value : UNKNOWN
}

// ffprobe writes width, height and channels as JSON numbers
function numberField(stream: Record<string, unknown>, key: string): string {
  const value = stream[key]
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : UNKNOWN
}

export function parseProbeOutput(stdout: string): SourceFormat | 'invalid' | 'no-video' {
  let parsed: unknown
  try {
    parsed = JSON.parse(stdout)
  } catch {
    return 'invalid'
  }
  if (!isRecord(parsed) || !Array.isArray(parsed['streams'])) return 'invalid'
  const streams = parsed['streams'].filter(isRecord)

  const video = streams.find((s) => s['codec_type'] === 'video')
  if (video === undefined) return 'no-video'
  const width = numberField(video, 'width')
  const height = numberField(video, 'height')

  return {
    video: {
      codec: stringField(video, 'codec_name'),
      profile: stringField(video, 'profile'),
      resolution: width === UNKNOWN || height === UNKNOWN ? UNKNOWN : `${width}×${height}`,
      pixelFormat: stringField(video, 'pix_fmt'),
      frameRate: stringField(video, 'r_frame_rate')
    },
    audio: streams
      .filter((s) => s['codec_type'] === 'audio')
      .map((stream) => ({
        codec: stringField(stream, 'codec_name'),
        sampleRate: stringField(stream, 'sample_rate'),
        channels: numberField(stream, 'channels')
      }))
  }
}

// -v error: writes only errors to stderr.
// -show_entries stream=…: reports only these fields of each stream, the ones
//   SourceFormat reads.
// -of json: writes the report as JSON.
// <path>: the input.
export function probeArgs(path: AbsolutePath): string[] {
  return [
    '-v',
    'error',
    '-show_entries',
    'stream=codec_type,codec_name,profile,width,height,pix_fmt,r_frame_rate,sample_rate,channels',
    '-of',
    'json',
    path
  ]
}

export type ProbeResult =
  | { kind: 'success'; format: SourceFormat }
  | { kind: 'error'; reason: string; detail: string | null }

// The source's format, or why it couldn't be read. A cancelled probe also
// fails here; the runner checks the signal first and reports a cancel instead.
export async function probeSource(path: AbsolutePath, signal: AbortSignal): Promise<ProbeResult> {
  const outcome = await runProcess('ffprobe', probeArgs(path), {
    timeoutMs: PROBE_TIMEOUT_MS,
    signal
  }).done
  const cantRead = `Couldn't read ${basename(path)}.`
  if (!succeeded(outcome)) {
    return { kind: 'error', reason: cantRead, detail: outcomeDetail('ffprobe', outcome) }
  }
  const format = parseProbeOutput(outcome.stdout.toString('utf8'))
  if (format === 'invalid') {
    return { kind: 'error', reason: cantRead, detail: stderrDetail(outcome.stderr) }
  }
  if (format === 'no-video') {
    return { kind: 'error', reason: `${basename(path)} has no video stream.`, detail: null }
  }
  return { kind: 'success', format }
}

// `30/1` → `30 fps`, `30000/1001` → `29.97 fps`. Anything else is shown as is.
export function formatFrameRate(rate: string): string {
  const match = /^(\d+)\/(\d+)$/.exec(rate)
  if (match === null || Number(match[2]) === 0) return rate
  const framesPerSecond = Number(match[1]) / Number(match[2])
  return `${Number(framesPerSecond.toFixed(2))} fps`
}

interface Property {
  label: string
  value: (format: SourceFormat) => string
  display: ((value: string) => string) | null
}

const VIDEO_PROPERTIES: Property[] = [
  { label: 'Video codec', value: (f) => f.video.codec, display: null },
  { label: 'Video profile', value: (f) => f.video.profile, display: null },
  { label: 'Resolution', value: (f) => f.video.resolution, display: null },
  { label: 'Pixel format', value: (f) => f.video.pixelFormat, display: null },
  { label: 'Frame rate', value: (f) => f.video.frameRate, display: formatFrameRate },
  { label: 'Audio tracks', value: (f) => String(f.audio.length), display: null }
]

function audioProperties(count: number): Property[] {
  const properties: Property[] = []
  for (let i = 0; i < count; i++) {
    const trackNumber = i + 1
    properties.push(
      {
        label: `Audio ${trackNumber} codec`,
        value: (f) => f.audio[i]?.codec ?? UNKNOWN,
        display: null
      },
      {
        label: `Audio ${trackNumber} sample rate`,
        value: (f) => f.audio[i]?.sampleRate ?? UNKNOWN,
        display: null
      },
      {
        label: `Audio ${trackNumber} channels`,
        value: (f) => f.audio[i]?.channels ?? UNKNOWN,
        display: null
      }
    )
  }
  return properties
}

// Null when every source matches, else one block per differing property: the
// label, then each source's filename and value, in padded columns
//   Resolution   recording.mp4  1920×1080
//                b-roll.mp4     1280×720
// Each track's properties are compared only when every source has the same
// number of audio tracks.
export function compareFormats(formats: Map<AbsolutePath, SourceFormat>): string | null {
  const entries = [...formats]
  if (entries.length < 2) return null

  const trackCounts = new Set(entries.map(([, f]) => f.audio.length))
  const [trackCount] = trackCounts
  const properties =
    trackCounts.size === 1 && trackCount !== undefined
      ? [...VIDEO_PROPERTIES, ...audioProperties(trackCount)]
      : VIDEO_PROPERTIES
  const differing = properties.filter((p) => new Set(entries.map(([, f]) => p.value(f))).size > 1)
  if (differing.length === 0) return null

  const rows = entries.map(([path, format]) => ({ name: basename(path), format }))
  const labelWidth = Math.max(...differing.map((p) => p.label.length)) + 3
  const nameWidth = Math.max(...rows.map((row) => row.name.length)) + 2
  const lines: string[] = []
  for (const property of differing) {
    rows.forEach(({ name, format }, i) => {
      const label = i === 0 ? property.label : ''
      const value = property.value(format)
      const shown = property.display === null ? value : property.display(value)
      lines.push(`${label.padEnd(labelWidth)}${name.padEnd(nameWidth)}${shown}`)
    })
  }
  return lines.join('\n')
}

const MISMATCH_REASON =
  "Source files use different formats and can't be joined without re-encoding."

// Cutting and Joining

// -nostdin: never reads stdin for interactive commands.
// -loglevel error: writes only errors to stderr.
// -ss <start> before -i: seeks the input to the keyframe at or before the
//   clip's start.
// -i <sourceFile>: the input.
// -t <duration>: stops writing after the clip's length.
// -map 0:v:0: keeps the input's first video stream.
// -map 0:a?: keeps every audio stream; the `?` lets a source with no audio
//   through. Subtitle, data and timecode streams are left out, since they
//   often can't be stream-copied into another container.
// -c copy: copies the streams without re-encoding.
// -avoid_negative_ts make_zero: starts each cut at timestamp 0, so the join's
//   timestamps don't jump.
// -y: overwrites an existing file at the output path.
// <outPath>: the output; its extension picks the container.
export function cutArgs(clip: Clip, outPath: string): string[] {
  return [
    '-nostdin',
    '-loglevel',
    'error',
    '-ss',
    ffmpegSeconds(clip.startTime),
    '-i',
    clip.sourceFile,
    '-t',
    ffmpegSeconds(clipDuration(clip)),
    '-map',
    '0:v:0',
    '-map',
    '0:a?',
    '-c',
    'copy',
    '-avoid_negative_ts',
    'make_zero',
    '-y',
    outPath
  ]
}

// -nostdin, -loglevel error: as in cutArgs.
// -f concat: reads the input with the concat demuxer, which plays the list's
//   files one after another as a single input.
// -safe 0: allows the list's absolute paths.
// -i <listPath>: the list file, in concatList's format.
// -map 0: keeps every stream the cuts kept.
// -c copy, -y: as in cutArgs.
// <outPath>: the output; its extension picks the container.
export function joinArgs(listPath: string, outPath: string): string[] {
  return [
    '-nostdin',
    '-loglevel',
    'error',
    '-f',
    'concat',
    '-safe',
    '0',
    '-i',
    listPath,
    '-map',
    '0',
    '-c',
    'copy',
    '-y',
    outPath
  ]
}

// The concat demuxer's list: one `file '<path>'` line per cut. Inside single
// quotes, a `'` is written by closing the quote, adding an escaped `'` and
// opening it again.
export function concatList(paths: string[]): string {
  return paths.map((p) => `file '${p.replaceAll("'", "'\\''")}'\n`).join('')
}

// `clip-001.mp4`: the output's extension, so a container that can't hold the
// codecs fails at the first cut
export function cutFileName(index: number, extension: string): string {
  return `clip-${String(index + 1).padStart(3, '0')}${extension}`
}

// A hidden file next to the output, renamed over it only on success.
// The output's extension stays last, so ffmpeg picks the container from it.
export function partialPathFor(outputPath: AbsolutePath): string {
  const extension = extname(outputPath)
  const name = basename(outputPath, extension)
  const random = randomBytes(4).toString('hex')
  return join(dirname(outputPath), `.${name}.${random}.rapidsplice-partial${extension}`)
}

// Outcomes

function stderrDetail(stderr: string): string | null {
  const lines = stderr.replace(/\r\n/g, '\n').split('\n')
  while (lines[0]?.trim() === '') lines.shift()
  while (lines.at(-1)?.trim() === '') lines.pop()
  return lines.length === 0 ? null : lines.join('\n')
}

// The runner reports `cancelled` as a cancel before reaching this
function outcomeDetail(program: 'ffmpeg' | 'ffprobe', outcome: ProcessOutcome): string | null {
  switch (outcome.kind) {
    case 'exited':
      return stderrDetail(outcome.stderr)
    case 'failed-to-start':
      return `${program} couldn't be started: ${outcome.error.message}`
    case 'output-error':
      return `${program}'s output couldn't be read: ${outcome.error.message}`
    case 'kill-failed':
      return `${program} didn't stop when asked.`
    case 'timed-out':
      return `${program} didn't finish within ${PROBE_TIMEOUT_MS / 1000} seconds.`
    case 'output-too-large':
      // Only ffprobe writes to stdout
      return `${program}'s output was too large.`
    case 'cancelled':
      return null
    default:
      return assertNever(outcome)
  }
}

// The Export Runner

// The files an export has created so far, so the quit path can delete them
// without waiting for the runner
export interface ExportFiles {
  tempDir: string | null
  partialPath: string | null
}

export interface RunExportOptions {
  signal: AbortSignal
  onProgress: (progress: ExportProgress) => void
  // Filled in as the files are created
  files?: ExportFiles
}

async function deleteQuietly(path: string | null): Promise<void> {
  if (path === null) return
  try {
    await rm(path, { recursive: true, force: true })
  } catch (e) {
    console.error('delete failed', path, e)
  }
}

function distinctSources(clips: Clip[]): AbsolutePath[] {
  return [...new Set(clips.map((c) => c.sourceFile))]
}

// Guard → format check → cuts → join → rename, one process at a time
export async function runExport(job: ExportJob, options: RunExportOptions): Promise<ExportResult> {
  const files = options.files ?? { tempDir: null, partialPath: null }
  const { signal } = options

  // Called only after the running process's `done` has settled
  const cancel = async (): Promise<ExportResult> => {
    await deleteQuietly(files.partialPath)
    await deleteQuietly(files.tempDir)
    return CANCELLED
  }

  // The partial file goes; the temp folder, if any, is kept for debugging
  const fail = async (reason: string, detail: string | null): Promise<ExportResult> => {
    await deleteQuietly(files.partialPath)
    return exportError(reason, detail, files.tempDir)
  }

  try {
    return await runSteps(job, options, files, cancel, fail)
  } catch (e) {
    if (signal.aborted) return cancel()
    return fail(UNEXPECTED_REASON, errorMessage(e))
  }
}

async function runSteps(
  job: ExportJob,
  { signal, onProgress }: RunExportOptions,
  files: ExportFiles,
  cancel: () => Promise<ExportResult>,
  fail: (reason: string, detail: string | null) => Promise<ExportResult>
): Promise<ExportResult> {
  const { clips, outputPath } = job
  const sources = distinctSources(clips)

  const clash = await findSourceAtOutput(outputPath, sources)
  if (clash !== null) {
    return exportError(
      `Can't export over a source file: ${basename(clash)}. Choose a different file name.`
    )
  }

  // The format check: every distinct source, once, in clip order, even when
  // there's only one, so an unreadable source fails here and not mid-cut
  if (signal.aborted) return cancel()
  onProgress({ status: 'checking-formats' })
  const formats = new Map<AbsolutePath, SourceFormat>()
  for (const source of sources) {
    if (signal.aborted) return cancel()
    const result = await probeSource(source, signal)
    if (signal.aborted) return cancel()
    if (result.kind === 'error') return exportError(result.reason, result.detail)
    formats.set(source, result.format)
  }
  const mismatch = compareFormats(formats)
  if (mismatch !== null) return exportError(MISMATCH_REASON, mismatch)

  if (signal.aborted) return cancel()
  try {
    files.tempDir = await mkdtemp(join(tmpdir(), 'rapidsplice-'))
  } catch (e) {
    return exportError("Couldn't create a temporary folder.", errorMessage(e))
  }
  const tempDir = files.tempDir
  const partialPath = partialPathFor(outputPath)
  files.partialPath = partialPath
  const extension = extname(outputPath)

  // One clip is cut straight to the partial file
  const single = clips.length === 1
  const cuts: string[] = []
  for (const [i, clip] of clips.entries()) {
    if (signal.aborted) return cancel()
    onProgress({ status: 'cutting-clips', clipIndex: i })
    const cutPath = single ? partialPath : join(tempDir, cutFileName(i, extension))
    const outcome = await runProcess('ffmpeg', cutArgs(clip, cutPath), { signal }).done
    if (signal.aborted || outcome.kind === 'cancelled') return cancel()
    if (!succeeded(outcome)) {
      return fail(
        `ffmpeg couldn't cut clip ${i + 1} of ${clips.length}.`,
        outcomeDetail('ffmpeg', outcome)
      )
    }
    cuts.push(cutPath)
  }

  if (!single) {
    const listPath = join(tempDir, 'list.txt')
    await writeFile(listPath, concatList(cuts), 'utf8')
    if (signal.aborted) return cancel()
    onProgress({ status: 'joining-clips' })
    const outcome = await runProcess('ffmpeg', joinArgs(listPath, partialPath), { signal }).done
    if (signal.aborted || outcome.kind === 'cancelled') return cancel()
    if (!succeeded(outcome)) {
      return fail("ffmpeg couldn't join the clips.", outcomeDetail('ffmpeg', outcome))
    }
  }

  // A rename within one folder is atomic, so the file at the output path is
  // replaced only by a complete export
  if (signal.aborted) return cancel()
  try {
    await rename(partialPath, outputPath)
  } catch (e) {
    return fail(`Couldn't save ${basename(outputPath)}.`, errorMessage(e))
  }
  files.partialPath = null

  await deleteQuietly(tempDir)
  files.tempDir = null
  allowExportedPath(outputPath)
  return { kind: 'success', outputPath }
}

// One Export at a Time

interface RunningExport {
  controller: AbortController
  windowId: number
  files: ExportFiles
}

let current: RunningExport | null = null

// Set on quit: no export starts after it
let closed = false

// The `ffmpeg:export-video` handler
export async function exportVideo(sender: WebContents, args: unknown[]): Promise<ExportResult> {
  if (closed) return CANCELLED
  if (current !== null) return exportError('An export is already running.')
  const job = parseExportJob(args)
  if (job === null) return exportError('The export request was invalid.')

  const entry: RunningExport = {
    controller: new AbortController(),
    windowId: sender.id,
    files: { tempDir: null, partialPath: null }
  }
  current = entry
  try {
    return await runExport(job, {
      signal: entry.controller.signal,
      onProgress: (progress) => sendExportProgress(sender, progress),
      files: entry.files
    })
  } finally {
    if (current === entry) current = null
  }
}

export function cancelExport(): void {
  current?.controller.abort()
}

// Stops the running export if `windowId` started it, for when that window
// reloads, crashes or closes
export function cancelWindowExport(windowId: number): void {
  if (current?.windowId === windowId) current.controller.abort()
}

// Called on quit, before the process sweep: no export starts after this, and
// the running one starts no further process
export function closeExports(): void {
  closed = true
  current?.controller.abort()
}

// Called on quit, after the process sweep. Quit finishes before the runner's
// own cleanup, so the running export's files are deleted here.
export function deleteExportFilesSync(): void {
  if (current === null) return
  for (const path of [current.files.partialPath, current.files.tempDir]) {
    if (path === null) continue
    try {
      rmSync(path, { recursive: true, force: true })
    } catch {
      // Nothing more can be done on the way out
    }
  }
}

// For tests only
export function resetExports(): void {
  current = null
  closed = false
}
