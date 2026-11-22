import { dialog, type BrowserWindow, type OpenDialogOptions } from 'electron'
import type { AbsolutePath } from '../shared/types'
import { allowFile } from './openedFiles'
import { toAbsolutePath } from './paths'

const OPEN_VIDEO_OPTIONS: OpenDialogOptions = {
  properties: ['openFile'],
  filters: [
    { name: 'Videos', extensions: ['mp4', 'mov', 'm4v', 'mkv', 'webm'] },
    { name: 'All Files', extensions: ['*'] }
  ]
}

// The native open dialog, as a sheet on `window` on macOS. Returns the chosen
// path, now allowed over `media://`, or null when cancelled or invalid. Never
// throws.
export async function showOpenVideoDialog(
  window: BrowserWindow | null
): Promise<AbsolutePath | null> {
  try {
    const result = window
      ? await dialog.showOpenDialog(window, OPEN_VIDEO_OPTIONS)
      : await dialog.showOpenDialog(OPEN_VIDEO_OPTIONS)
    const chosen = result.filePaths[0]
    if (result.canceled || chosen === undefined) return null

    const path = toAbsolutePath(chosen)
    if (path === null) return null
    allowFile(path)
    return path
  } catch (e) {
    console.error('open dialog failed', e)
    return null
  }
}
