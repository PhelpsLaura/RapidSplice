import type { AbsolutePath } from '../shared/types'

// Output paths the user has chosen in the save dialog. `ffmpeg:export` writes
// only to these, so the renderer can't write anywhere the user didn't choose.
// Compared as exact strings, as in `openedFiles.ts`.
const chosenOutputs = new Set<AbsolutePath>()

// Files this session has exported. `shell:show-in-folder` reveals only these.
const exportedFiles = new Set<AbsolutePath>()

export function allowOutput(path: AbsolutePath): void {
  chosenOutputs.add(path)
}

export function isAllowedOutput(path: AbsolutePath): boolean {
  return chosenOutputs.has(path)
}

export function addExportedFile(path: AbsolutePath): void {
  exportedFiles.add(path)
}

export function isExportedFile(path: AbsolutePath): boolean {
  return exportedFiles.has(path)
}

// For tests only
export function resetExportOutputs(): void {
  chosenOutputs.clear()
  exportedFiles.clear()
}
