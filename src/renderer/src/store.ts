import { nanoid } from 'nanoid'
import { create } from 'zustand'
import {
  nonEmpty,
  type AbsolutePath,
  type Clip,
  type ClipId,
  type ExportFailure,
  type ExportProgress,
  type ExportResult,
  type FfmpegCheckResult,
  type JpegBytes,
  type NonEmpty
} from '../../shared/types'
import { assertNever } from '../../shared/assertNever'
import { errorMessage } from '../../shared/errors'
import { canAddClip, canSwap } from './marks'

// A clip's thumbnail, keyed by clip id in `thumbnails`. `url` is a Blob URL
// for the JPEG bytes, made when they arrive and revoked when the clip is removed.
export type Thumbnail =
  { status: 'loading' } | { status: 'ready'; url: string } | { status: 'failed' }

// The export bar's state. `running` and `success` keep the snapshot of clips
// the export was started with, so the status and success lines describe what
// was exported even after the clip list is edited. `cancelling` lasts from
// Cancel until main has stopped ffmpeg and deleted the files.
export type ExportState =
  | { status: 'idle' }
  | { status: 'running'; clips: NonEmpty<Clip>; progress: ExportProgress | null } // null until the first progress event
  | { status: 'cancelling' }
  | { status: 'success'; clips: NonEmpty<Clip>; outputPath: AbsolutePath } // until Dismiss or the next change to the clips
  | ({ status: 'error' } & ExportFailure) // until Dismiss or the next export

export interface EditorState {
  ffmpeg: FfmpegCheckResult | null // null until the first check finishes
  // null until the first file is opened
  player: {
    sourceFile: AbsolutePath
    duration: number // read once by loadDuration's hidden probe <video>
    inPoint: number // pending clip; reset to 0 on file load, kept after Add Clip
    outPoint: number // pending clip; reset to duration on file load, kept after Add Clip
  } | null
  clips: Clip[] // order = export order
  // Exactly one entry per clip, added with it and removed with it
  thumbnails: Record<ClipId, Thumbnail>
  export: ExportState
}

// A neighbor's side: left (-1) or right (1)
export type Direction = -1 | 1

interface Actions {
  // Resolves once the check has finished
  runFfmpegCheck: () => Promise<void>
  // Replaces the file in the player and resets In/Out. Clips keep their own
  // sourceFile.
  loadFile: (sourceFile: AbsolutePath, duration: number) => void
  // Stores the time as given: In >= Out, or Out less than 10 ms after In, is a
  // legitimate state, shown as invalid
  setInPoint: (time: number) => void
  setOutPoint: (time: number) => void
  // Exchanges In and Out when that gives a valid range (In at least 10 ms
  // after Out)
  swapMarks: () => void
  // addClip, moveClip and removeClip each dismiss a success state when they
  // change the clips, since it no longer describes the list on screen.
  // Appends the pending clip when its range is valid. In/Out are kept, so the
  // user can see what was just added and mark a nearby clip from there. Adds a
  // `loading` thumbnail with the clip and requests the frame at its start time
  // in the background.
  addClip: () => void
  // Swaps the clip with its neighbor in `direction`
  moveClip: (id: ClipId, direction: Direction) => void
  // Removes the clip and its thumbnail. A loading thumbnail's request is
  // cancelled; a ready one's Blob URL is revoked.
  removeClip: (id: ClipId) => void
  // Opens the save dialog, then exports a snapshot of the clips. Resolves when
  // the export has finished.
  startExport: () => Promise<void>
  // Running → cancelling, and asks main to stop
  cancelExport: () => void
  dismissExport: () => void
  showExportInFolder: () => void
}

// The renderer's only way to make a ClipId. nanoid's 21 URL-safe characters
// pass `parseClipId`.
function newClipId(): ClipId {
  return nanoid() as ClipId
}

export const useStore = create<EditorState & Actions>()((set, get) => {
  // Checks can overlap (StrictMode's double mount, Check again during a slow
  // check). A result is stored unless a newer check's result already is, so a
  // slow old check can't overwrite a newer one, but still lands if the newer
  // one fails.
  let lastStarted = 0
  let lastStored = 0

  // Sets a clip's thumbnail only while the clip still has an entry, so a clip
  // removed while its thumbnail was loading stays without one. The Blob URL is
  // made only then, so removeClip can revoke every one.
  const settleThumbnail = (id: ClipId, bytes: JpegBytes | null): void => {
    const { thumbnails } = get()
    if (!(id in thumbnails)) return
    const thumbnail: Thumbnail =
      bytes === null
        ? { status: 'failed' }
        : { status: 'ready', url: URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' })) }
    set({ thumbnails: { ...thumbnails, [id]: thumbnail } })
  }

  // The `try` also catches a synchronous throw (e.g. requestThumbnail missing from
  // window.api), so every failure settles the entry as `failed`
  const requestThumbnail = async (clip: Clip): Promise<void> => {
    try {
      const bytes = await window.api.requestThumbnail(clip.id, clip.sourceFile, clip.startTime)
      settleThumbnail(clip.id, bytes)
    } catch (e) {
      // Only an IPC failure lands here
      console.error('thumbnail request failed', e)
      settleThumbnail(clip.id, null)
    }
  }

  // Frees the queue slot or ffmpeg process a removed clip's thumbnail holds.
  // Nothing waits on it; a failure only leaves the extraction to finish, and
  // its result is dropped by settleThumbnail.
  const cancelThumbnail = async (id: ClipId): Promise<void> => {
    try {
      await window.api.cancelThumbnail(id)
    } catch (e) {
      console.error('thumbnail cancel failed', e)
    }
  }

  // The export state after a change to the clips: success is dismissed, and
  // every other state is kept (running keeps its snapshot; an error stays
  // until Dismiss or the next export)
  const exportAfterClipChange = (): ExportState => {
    const current = get().export
    return current.status === 'success' ? { status: 'idle' } : current
  }

  // For calls nothing waits on. The `try` also catches a synchronous throw.
  const callWithoutWaiting = async (what: string, call: () => Promise<void>): Promise<void> => {
    try {
      await call()
    } catch (e) {
      console.error(`${what} failed`, e)
    }
  }

  // True while the save dialog is open, so a second click is ignored
  let saveDialogOpen = false

  // The state an export's result leads to. Applied from running or
  // cancelling: a result that arrives after Cancel (too late to stop it)
  // still shows.
  const settleExport = (clips: NonEmpty<Clip>, result: ExportResult): void => {
    const { status } = get().export
    if (status !== 'running' && status !== 'cancelling') return
    switch (result.kind) {
      case 'success':
        set({ export: { status: 'success', clips, outputPath: result.outputPath } })
        return
      case 'cancelled':
        set({ export: { status: 'idle' } })
        return
      case 'error':
        set({
          export: {
            status: 'error',
            reason: result.reason,
            detail: result.detail,
            tempDir: result.tempDir
          }
        })
        return
      default:
        return assertNever(result)
    }
  }

  const lostContact = (what: string, e: unknown): void => {
    // Only an IPC failure lands here
    console.error(`${what} failed`, e)
    set({
      export: {
        status: 'error',
        reason: 'Lost contact with the export process.',
        detail: errorMessage(e),
        tempDir: null
      }
    })
  }

  return {
    ffmpeg: null,
    player: null,
    clips: [],
    thumbnails: {},
    export: { status: 'idle' },

    // `ffmpeg` keeps its last value while a re-check runs, so the modal stays up
    runFfmpegCheck: async () => {
      const check = ++lastStarted
      try {
        const result = await window.api.checkFfmpeg()
        if (check > lastStored) {
          lastStored = check
          set({ ffmpeg: result })
        }
      } catch (e) {
        // Only an IPC failure lands here; the last result is kept
        console.error('ffmpeg check failed', e)
      }
    },

    loadFile: (sourceFile, duration) => {
      set({ player: { sourceFile, duration, inPoint: 0, outPoint: duration } })
    },

    setInPoint: (time) => {
      const { player } = get()
      if (player !== null) set({ player: { ...player, inPoint: time } })
    },

    setOutPoint: (time) => {
      const { player } = get()
      if (player !== null) set({ player: { ...player, outPoint: time } })
    },

    swapMarks: () => {
      const { player } = get()
      if (player !== null && canSwap(player.inPoint, player.outPoint, player.duration)) {
        set({ player: { ...player, inPoint: player.outPoint, outPoint: player.inPoint } })
      }
    },

    addClip: () => {
      const { player, clips, thumbnails } = get()
      if (player === null || !canAddClip(player.inPoint, player.outPoint, player.duration)) return
      const clip: Clip = {
        id: newClipId(),
        sourceFile: player.sourceFile,
        startTime: player.inPoint,
        endTime: player.outPoint
      }
      set({
        clips: [...clips, clip],
        thumbnails: { ...thumbnails, [clip.id]: { status: 'loading' } },
        export: exportAfterClipChange()
      })
      void requestThumbnail(clip)
    },

    moveClip: (id, direction) => {
      const { clips } = get()
      const from = clips.findIndex((c) => c.id === id)
      const to = from + direction
      const moving = clips[from]
      const neighbor = clips[to]
      if (moving === undefined || neighbor === undefined) return
      const next = [...clips]
      next[from] = neighbor
      next[to] = moving
      set({ clips: next, export: exportAfterClipChange() })
    },

    removeClip: (id) => {
      const { clips, thumbnails } = get()
      if (!clips.some((c) => c.id === id)) return
      const thumbnail = thumbnails[id]
      // A copy, so zustand sees a new object
      const rest = { ...thumbnails }
      delete rest[id]
      set({
        clips: clips.filter((c) => c.id !== id),
        thumbnails: rest,
        export: exportAfterClipChange()
      })
      if (thumbnail?.status === 'loading') void cancelThumbnail(id)
      if (thumbnail?.status === 'ready') URL.revokeObjectURL(thumbnail.url)
    },

    startExport: async () => {
      const { clips, export: current } = get()
      if (current.status === 'running' || current.status === 'cancelling') return
      const snapshot = nonEmpty(clips)
      if (saveDialogOpen || snapshot === null) return

      let outputPath: AbsolutePath | null
      saveDialogOpen = true
      try {
        outputPath = await window.api.saveFile(snapshot[0].sourceFile)
      } catch (e) {
        lostContact('save dialog', e)
        return
      } finally {
        saveDialogOpen = false
      }
      if (outputPath === null) return

      set({ export: { status: 'running', clips: snapshot, progress: null } })
      let unsubscribe: (() => void) | null = null
      try {
        // Applied only while running, so a late event after Cancel is dropped
        unsubscribe = window.api.onExportProgress((progress) => {
          const state = get().export
          if (state.status === 'running') set({ export: { ...state, progress } })
        })
        const result = await window.api.exportVideo({ clips: snapshot, outputPath })
        settleExport(snapshot, result)
      } catch (e) {
        lostContact('export', e)
      } finally {
        unsubscribe?.()
      }
    },

    cancelExport: () => {
      if (get().export.status !== 'running') return
      set({ export: { status: 'cancelling' } })
      // The state leaves `cancelling` when exportVideo resolves
      void callWithoutWaiting('export cancel', () => window.api.cancelExport())
    },

    dismissExport: () => {
      const { status } = get().export
      if (status === 'success' || status === 'error') set({ export: { status: 'idle' } })
    },

    showExportInFolder: () => {
      const state = get().export
      if (state.status !== 'success') return
      void callWithoutWaiting('show in folder', () => window.api.showInFolder(state.outputPath))
    }
  }
})
