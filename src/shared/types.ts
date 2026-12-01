// A clip's id. Branded so it can't be mixed up with other strings, like a
// file path. Created with `newClipId` in the renderer, and `parseClipId` for
// ids main receives.
export type ClipId = string & { readonly __brand: 'ClipId' }

// An absolute file path, created with `toAbsolutePath` in `src/main/paths.ts`.
// The brand is compile-time only: over IPC it arrives as a plain string, and
// the renderer could have cast anything. Main treats renderer input as
// `unknown` and validates it before it becomes an AbsolutePath.
export type AbsolutePath = string & { readonly __brand: 'AbsolutePath' }

// A clip thumbnail's JPEG file, as raw bytes. Shown in the renderer through a
// Blob URL.
export type JpegBytes = Uint8Array<ArrayBuffer>

// A single trimmed segment from a source file
export interface Clip {
  id: ClipId // nanoid, stable across reorders; keys the thumbnail map
  sourceFile: AbsolutePath
  startTime: number // seconds from start of source
  endTime: number // seconds from start of source
}

// Result of the startup check — reported separately so the error can name what's missing
export interface FfmpegCheckResult {
  ffmpeg: { found: true; version: string } | { found: false } // version from `ffmpeg -version`
  ffprobe: boolean
}

// An array with at least one element
export type NonEmpty<T> = [T, ...T[]]

// A copy of `items` as a NonEmpty, or null when it's empty
export function nonEmpty<T>(items: T[]): NonEmpty<T> | null {
  if (items.length === 0) return null
  // The length check is what makes the cast hold; the type checker can't
  // connect the two
  return [...items] as NonEmpty<T>
}

export interface ExportJob {
  clips: NonEmpty<Clip> // snapshot at time of export; order = export order
  outputPath: AbsolutePath // chosen in the save dialog
}

// Pushed from main while an export runs. Only in-progress statuses —
// completion, failure, and cancellation arrive via ExportResult.
export type ExportProgress =
  | { status: 'checking-formats' } // ffprobe format check
  | { status: 'cutting-clips'; clipIndex: number } // 0-based index into job.clips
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

// Shape of `window.api`, exposed by the preload
export interface ElectronAPI {
  openFile: () => Promise<AbsolutePath | null>
  // Opens in `sourceFile`'s folder, named after it, when it's a file the user
  // opened; otherwise with no default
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
  onExportProgress: (listener: (progress: ExportProgress) => void) => () => void // returns unsub fn
  // Only for a file exported this session
  showInFolder: (path: AbsolutePath) => Promise<void>
  platform: NodeJS.Platform // 'darwin' | 'win32' | 'linux' … — used only for labels like "Show in Finder"
}
