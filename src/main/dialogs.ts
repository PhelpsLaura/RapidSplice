import { basename, dirname, extname, join } from 'path'
import {
  dialog,
  type BrowserWindow,
  type OpenDialogOptions,
  type SaveDialogOptions
} from 'electron'
import type { AbsolutePath } from '../shared/types'
import { allowOutput } from './exportOutputs'
import { allowFile, isAllowed } from './openedFiles'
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

// The save dialog's options. For a file the user opened, it starts in that
// file's folder, named `<name>-edited.<ext>`, filtered to its extension. For
// anything else (not a string, not absolute, never opened) it has no default,
// so the renderer can't learn about or point the dialog at other folders.
export function saveVideoDialogOptions(sourceArg: unknown): SaveDialogOptions {
  const options: SaveDialogOptions = {
    title: 'Export video',
    buttonLabel: 'Export',
    properties: ['createDirectory', 'showOverwriteConfirmation']
  }
  const source = typeof sourceArg === 'string' ? toAbsolutePath(sourceArg) : null
  if (source === null || !isAllowed(source)) return options

  const ext = extname(source)
  const name = basename(source, ext)
  return {
    ...options,
    defaultPath: join(dirname(source), `${name}-edited${ext}`),
    // A file with no extension gets no filter; an empty list would hide every file
    ...(ext === '' ? {} : { filters: [{ name: 'Video', extensions: [ext.slice(1)] }] })
  }
}

// The native save dialog, as a sheet on `window` on macOS. Returns the chosen
// path, now allowed as an export output, or null when cancelled or invalid.
// Never throws.
export async function showSaveVideoDialog(
  window: BrowserWindow | null,
  sourceArg: unknown
): Promise<AbsolutePath | null> {
  try {
    const options = saveVideoDialogOptions(sourceArg)
    const result = window
      ? await dialog.showSaveDialog(window, options)
      : await dialog.showSaveDialog(options)
    if (result.canceled || result.filePath === undefined || result.filePath === '') return null

    const path = toAbsolutePath(result.filePath)
    if (path === null) return null
    allowOutput(path)
    return path
  } catch (e) {
    console.error('save dialog failed', e)
    return null
  }
}
