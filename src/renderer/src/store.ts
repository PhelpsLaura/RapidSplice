import { create } from 'zustand'
import type { FfmpegCheckResult } from '../../shared/types'

// The editor's state. Later subtasks add their fields here until it matches
// the parent spec's Data Model.
export interface EditorState {
  ffmpeg: FfmpegCheckResult | null // null until the first check finishes
}

interface Actions {
  // Resolves once the check has finished; never rejects
  runFfmpegCheck: () => Promise<void>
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
    }
  }
})
