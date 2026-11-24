import { nanoid } from 'nanoid'
import { create } from 'zustand'
import type { AbsolutePath, Clip, ClipId, FfmpegCheckResult, JpegDataUrl } from '../../shared/types'
import { canSwap, isValidRange } from './marks'

// A clip's thumbnail, keyed by clip id in `thumbnails`
export type Thumbnail =
  { status: 'loading' } | { status: 'ready'; url: JpegDataUrl } | { status: 'failed' }

// The editor's state. It has every field of the parent spec's Data Model
// except `export`, which a later subtask adds.
export interface EditorState {
  ffmpeg: FfmpegCheckResult | null // null until the first check finishes
  // null until the first file is opened
  player: {
    sourceFile: AbsolutePath
    duration: number // from <video> loadedmetadata
    inPoint: number // pending clip; reset to 0 on file load, kept after Add Clip
    outPoint: number // pending clip; reset to duration on file load, kept after Add Clip
  } | null
  clips: Clip[] // order = export order
  // Exactly one entry per clip, added with it and removed with it
  thumbnails: Record<ClipId, Thumbnail>
}

interface Actions {
  // Resolves once the check has finished; never rejects
  runFfmpegCheck: () => Promise<void>
  // Replaces the file in the player and resets In/Out. Clips keep their own
  // sourceFile. The current playback time stays out of the store.
  loadFile: (sourceFile: AbsolutePath, duration: number) => void
  // Store the time as given: In >= Out, or Out less than 10 ms after In, is a
  // legitimate state, shown as invalid, so neither clamps, reorders or
  // compares. No-ops with no file.
  setInPoint: (time: number) => void
  setOutPoint: (time: number) => void
  // Exchanges In and Out when that gives a valid range (In at least 10 ms
  // after Out); otherwise does nothing. The only reordering there is, and only
  // ever at the user's request.
  swapMarks: () => void
  // Appends the pending clip. In/Out are kept, so the user can see what was
  // just added and mark a nearby clip from there. Does nothing with no file or
  // when the range isn't valid, so no caller can add an invalid clip.
  // Adds a `loading` thumbnail with the clip and requests the frame at its
  // start time without waiting for it.
  addClip: () => void
  // Swaps the clip with its left (-1) or right (1) neighbour. Does nothing for
  // an unknown id or a move off either end.
  moveClip: (id: ClipId, direction: -1 | 1) => void
  // Removes the clip and its thumbnail. Does nothing for an unknown id.
  removeClip: (id: ClipId) => void
}

export const useStore = create<EditorState & Actions>()((set, get) => {
  // Checks can overlap (StrictMode's double mount, Check again during a slow
  // check). A result is stored unless a newer check's result already is, so a
  // slow old check can't overwrite a newer one, but still lands if the newer
  // one fails.
  let lastStarted = 0
  let lastStored = 0

  // Sets a clip's thumbnail only while the clip still has an entry: a clip
  // deleted while its thumbnail was loading must not get one back
  const settleThumbnail = (id: ClipId, thumbnail: Thumbnail): void => {
    const { thumbnails } = get()
    if (id in thumbnails) set({ thumbnails: { ...thumbnails, [id]: thumbnail } })
  }

  // The `try` also catches a synchronous throw (e.g. getThumbnail missing from
  // window.api), so nothing escapes addClip or leaves the entry `loading`
  const requestThumbnail = async (clip: Clip): Promise<void> => {
    try {
      const url = await window.api.getThumbnail(clip.sourceFile, clip.startTime)
      settleThumbnail(clip.id, url === null ? { status: 'failed' } : { status: 'ready', url })
    } catch (e) {
      // The handler never throws, but IPC itself can fail
      console.error('thumbnail request failed', e)
      settleThumbnail(clip.id, { status: 'failed' })
    }
  }

  return {
    ffmpeg: null,
    player: null,
    clips: [],
    thumbnails: {},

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
        // The handler never throws, but IPC itself can fail. Keep the last
        // result and leave a trace in DevTools.
        console.error('ffmpeg check failed', e)
      }
    },

    loadFile: (sourceFile, duration) => {
      set({ player: { sourceFile, duration, inPoint: 0, outPoint: duration } })
    },

    setInPoint: (time) => {
      const { player } = get()
      if (player) set({ player: { ...player, inPoint: time } })
    },

    setOutPoint: (time) => {
      const { player } = get()
      if (player) set({ player: { ...player, outPoint: time } })
    },

    swapMarks: () => {
      const { player } = get()
      if (player && canSwap(player.inPoint, player.outPoint)) {
        set({ player: { ...player, inPoint: player.outPoint, outPoint: player.inPoint } })
      }
    },

    addClip: () => {
      const { player, clips, thumbnails } = get()
      if (!player || !isValidRange(player.inPoint, player.outPoint)) return
      const clip: Clip = {
        id: nanoid() as ClipId,
        sourceFile: player.sourceFile,
        startTime: player.inPoint,
        endTime: player.outPoint
      }
      set({
        clips: [...clips, clip],
        thumbnails: { ...thumbnails, [clip.id]: { status: 'loading' } }
      })
      void requestThumbnail(clip)
    },

    moveClip: (id, direction) => {
      const { clips } = get()
      const from = clips.findIndex((c) => c.id === id)
      const to = from + direction
      if (from === -1 || to < 0 || to >= clips.length) return
      const next = [...clips]
      next[from] = clips[to]
      next[to] = clips[from]
      set({ clips: next })
    },

    removeClip: (id) => {
      const { clips, thumbnails } = get()
      if (!clips.some((c) => c.id === id)) return
      // A copy, so zustand sees a new object
      const rest = { ...thumbnails }
      delete rest[id]
      set({ clips: clips.filter((c) => c.id !== id), thumbnails: rest })
    }
  }
})
