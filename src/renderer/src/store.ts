import { create } from 'zustand'
import type { AbsolutePath, FfmpegCheckResult } from '../../shared/types'

// The editor's state. Later subtasks add their fields here until it matches
// the parent spec's Data Model.
export interface EditorState {
  ffmpeg: FfmpegCheckResult | null // null until the first check finishes
  // null until the first file is opened
  player: {
    sourceFile: AbsolutePath
    duration: number // from <video> loadedmetadata
    inPoint: number // pending clip; reset to 0 on file load and after Add Clip
    outPoint: number // pending clip; reset to duration on file load and after Add Clip
  } | null
}

interface Actions {
  // Resolves once the check has finished; never rejects
  runFfmpegCheck: () => Promise<void>
  // Replaces the file in the player and resets In/Out. Clips keep their own
  // sourceFile. The current playback time stays out of the store.
  loadFile: (sourceFile: AbsolutePath, duration: number) => void
}

export const useStore = create<EditorState & Actions>()((set) => {
  // Checks can overlap (StrictMode's double mount, Check again during a slow
  // check). A result is stored unless a newer check's result already is, so a
  // slow old check can't overwrite a newer one, but still lands if the newer
  // one fails.
  let lastStarted = 0
  let lastStored = 0

  return {
    ffmpeg: null,
    player: null,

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
    }
  }
})
