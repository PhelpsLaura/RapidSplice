import type { AbsolutePath } from '../shared/types'

// Output paths the user has chosen in the save dialog. `ffmpeg:export-video` writes
// only to these.
// Compared as exact strings, as in `openedFiles.ts`.
const exportToPaths = new Set<AbsolutePath>()

// Files this session has exported. `shell:show-in-folder` reveals only these.
const exportedPaths = new Set<AbsolutePath>()

export function allowExportToPath(path: AbsolutePath): void {
  exportToPaths.add(path)
}

export function exportToPathIsAllowed(path: AbsolutePath): boolean {
  return exportToPaths.has(path)
}

export function allowExportedPath(path: AbsolutePath): void {
  exportedPaths.add(path)
}

export function exportedPathIsAllowed(path: AbsolutePath): boolean {
  return exportedPaths.has(path)
}

// For tests only
export function resetExportOutputs(): void {
  exportToPaths.clear()
  exportedPaths.clear()
}
