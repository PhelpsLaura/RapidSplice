// Created with `newClipId` in the renderer and `parseClipId` in main.
export type ClipId = string & { readonly __brand: 'ClipId' }

// An absolute file path, created with `toAbsolutePath` in `src/main/paths.ts`.
// The brand is compile-time only: over IPC it arrives as a plain string, and
// the renderer could have cast anything. Main treats renderer input as
// `unknown` and validates it before it becomes an AbsolutePath.
export type AbsolutePath = string & { readonly __brand: 'AbsolutePath' }

export type JpegBytes = Uint8Array<ArrayBuffer>

// A single trimmed segment from a source file
export interface Clip {
  // nanoid, stable across reorders; keys the thumbnail map
  id: ClipId
  sourceFile: AbsolutePath
  // Seconds from start of source
  startTime: number
  // Seconds from start of source
  endTime: number
}

// Result of the startup check — reported separately so the error can name what's missing
export interface FfmpegCheckResult {
  ffmpeg: { found: true; version: string } | { found: false }
  ffprobe: boolean
}

export type NonEmpty<T> = [T, ...T[]]

export function nonEmpty<T>(items: T[]): NonEmpty<T> | null {
  if (items.length === 0) return null
  // The length check is what makes the cast hold; the type checker can't
  // connect the two
  return [...items] as NonEmpty<T>
}

export interface ExportJob {
  // Snapshot at time of export; order = export order
  clips: NonEmpty<Clip>
  // Chosen in the save dialog
  outputPath: AbsolutePath
}

// Pushed from main while an export runs. Only in-progress statuses —
// completion, failure, and cancellation arrive via ExportResult.
export type ExportProgress =
  | { status: 'checking-formats' }
  // 0-based index into job.clips
  | { status: 'cutting-clips'; clipIndex: number }
  | { status: 'joining-clips' }

// `reason` is one line. `detail` may be several (the mismatched properties,
// or ffmpeg's stderr tail); null when there's nothing more to show.
// `tempDir` is the temp folder kept for debugging, or null when there is none.
export interface ExportFailure {
  reason: string
  detail: string | null
  tempDir: string | null
}

export type ExportResult =
  | { kind: 'success'; outputPath: AbsolutePath }
  | { kind: 'cancelled' }
  | ({ kind: 'error' } & ExportFailure)

// Shape of `window.api`, exposed by the preload. Each method reports failure
// in its result, so a rejected promise means the call itself failed.
export interface ElectronAPI {
  openFile: () => Promise<AbsolutePath | null>
  saveFile: (sourceFile: AbsolutePath) => Promise<AbsolutePath | null>
  checkFfmpeg: () => Promise<FfmpegCheckResult>
  // `clipId` names the request, so cancelThumbnail can stop it
  requestThumbnail: (
    clipId: ClipId,
    sourceFile: AbsolutePath,
    time: number
  ) => Promise<JpegBytes | null>
  // Stops the clip's thumbnail request, queued or running; its requestThumbnail
  // resolves null
  cancelThumbnail: (clipId: ClipId) => Promise<void>
  exportVideo: (job: ExportJob) => Promise<ExportResult>
  cancelExport: () => Promise<void>
  onExportProgress: (listener: (progress: ExportProgress) => void) => () => void
  // Only for a file exported this session
  showInFolder: (path: AbsolutePath) => Promise<void>
  platform: NodeJS.Platform
}
