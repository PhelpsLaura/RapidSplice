import type { AbsolutePath } from '../shared/types'

// Files the user has picked in the open dialog. Only these are served over
// `media://` (and, from subtask 6, thumbnailed). Paths are compared as exact
// strings; `toAbsolutePath` has already normalized them. The set only grows:
// clips keep referring to a file after another one is opened.
const openedFiles = new Set<AbsolutePath>()

export function allowFile(path: AbsolutePath): void {
  openedFiles.add(path)
}

export function isAllowed(path: AbsolutePath): boolean {
  return openedFiles.has(path)
}

// For tests only
export function resetOpenedFiles(): void {
  openedFiles.clear()
}
