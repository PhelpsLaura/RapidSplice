// A clip's id. Branded so it can't be mixed up with other strings, like a
// file path; create one with `nanoid() as ClipId`.
export type ClipId = string & { readonly __brand: 'ClipId' }

// An absolute file path, created with `toAbsolutePath` in `src/main/paths.ts`.
// The brand is compile-time only: over IPC it arrives as a plain string, and
// the renderer could have cast anything. Main treats renderer input as
// `unknown` and validates it before it becomes an AbsolutePath.
export type AbsolutePath = string & { readonly __brand: 'AbsolutePath' }

// A clip thumbnail's JPEG file, as raw bytes. Sent over IPC as bytes, not as a
// base64 string, and shown in the renderer through a Blob URL.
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

// Passed to main process to kick off export
export interface ExportJob {
  clips: [Clip, ...Clip[]] // never empty; snapshot at time of export; order = export order
  outputPath: AbsolutePath // chosen by user
}

// Pushed from main while an export runs. Only in-progress phases —
// completion, failure, and cancellation arrive via ExportResult.
export type ExportProgress =
  | { phase: 'probing' } // ffprobe format check
  | { phase: 'trimming'; clipIndex: number } // 0-based index into job.clips
  | { phase: 'concatenating' }

// Returned from main when the export call resolves
export type ExportResult =
  | { status: 'success'; outputPath: AbsolutePath }
  | { status: 'cancelled' }
  | { status: 'error'; message: string } // message may be multi-line (mismatch detail, ffmpeg stderr tail)

// Shape of `window.api`, exposed by the preload
export interface ElectronAPI {
  openFile: () => Promise<AbsolutePath | null>
  saveFile: () => Promise<AbsolutePath | null>
  checkFfmpeg: () => Promise<FfmpegCheckResult>
  // `clipId` names the request, so cancelThumbnail can stop it
  getThumbnail: (
    clipId: ClipId,
    sourceFile: AbsolutePath,
    time: number
  ) => Promise<JpegBytes | null>
  // Stops the clip's thumbnail request, queued or running; its getThumbnail
  // resolves null. Does nothing if there is none.
  cancelThumbnail: (clipId: ClipId) => Promise<void>
  exportVideo: (job: ExportJob) => Promise<ExportResult>
  cancelExport: () => Promise<void>
  onExportProgress: (cb: (progress: ExportProgress) => void) => () => void // returns unsub fn
  showInFolder: (path: AbsolutePath) => Promise<void>
  platform: NodeJS.Platform // 'darwin' | 'win32' | 'linux' … — used only for labels like "Show in Finder"
}
