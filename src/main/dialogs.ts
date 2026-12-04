import { basename, dirname, extname, join } from 'path'
import {
  dialog,
  type BrowserWindow,
  type OpenDialogOptions,
  type SaveDialogOptions
} from 'electron'
import type { AbsolutePath } from '../shared/types'
import { allowExportToPath } from './exportOutputs'
import { allowOpenedPath, openedPathIsAllowed } from './openedFiles'
import { toAbsolutePath } from './paths'

const OPEN_VIDEO_OPTIONS: OpenDialogOptions = {
  properties: ['openFile'],
  filters: [
    { name: 'Videos', extensions: ['mp4', 'mov', 'm4v', 'mkv', 'webm'] },
    { name: 'All files', extensions: ['*'] }
  ]
}

// The native open dialog, as a sheet on `window` on macOS. Returns the chosen
// path, now allowed over `media://`, or null when cancelled or invalid.
export async function showOpenVideoDialog(
  window: BrowserWindow | null
): Promise<AbsolutePath | null> {
  try {
    const result =
      window === null
        ? await dialog.showOpenDialog(OPEN_VIDEO_OPTIONS)
        : await dialog.showOpenDialog(window, OPEN_VIDEO_OPTIONS)
    const chosen = result.filePaths[0]
    if (result.canceled || chosen === undefined) return null

    const path = toAbsolutePath(chosen)
    if (path === null) return null
    allowOpenedPath(path)
    return path
  } catch (e) {
    console.error('open dialog failed', e)
    return null
  }
}

// The save dialog's options. For a file the user opened, it starts in that
// file's folder, named `<name>-edited.<ext>`, filtered to its extension. Any
// other argument gets the bare options, so the renderer can only point the
// dialog at the folder of a file the user opened.
export function saveVideoDialogOptions(sourceArg: unknown): SaveDialogOptions {
  const options: SaveDialogOptions = {
    title: 'Export Video',
    buttonLabel: 'Export',
    properties: ['createDirectory', 'showOverwriteConfirmation']
  }
  const source = typeof sourceArg === 'string' ? toAbsolutePath(sourceArg) : null
  if (source === null || !openedPathIsAllowed(source)) return options

  const extension = extname(source)
  const name = basename(source, extension)
  return {
    ...options,
    defaultPath: join(dirname(source), `${name}-edited${extension}`),
    // A file with no extension gets no filter; an empty list would hide every file
    ...(extension === '' ? {} : { filters: [{ name: 'Video', extensions: [extension.slice(1)] }] })
  }
}

// The native save dialog, as a sheet on `window` on macOS. Returns the chosen
// path, now allowed as an export output, or null when cancelled or invalid.
export async function showSaveVideoDialog(
  window: BrowserWindow | null,
  sourceArg: unknown
): Promise<AbsolutePath | null> {
  try {
    const options = saveVideoDialogOptions(sourceArg)
    const result =
      window === null
        ? await dialog.showSaveDialog(options)
        : await dialog.showSaveDialog(window, options)
    if (result.canceled || result.filePath === undefined || result.filePath === '') return null

    const path = toAbsolutePath(result.filePath)
    if (path === null) return null
    allowExportToPath(path)
    return path
  } catch (e) {
    console.error('save dialog failed', e)
    return null
  }
}
