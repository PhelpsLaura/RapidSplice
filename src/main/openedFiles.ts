import type { AbsolutePath } from '../shared/types'

// Files the user has picked in the open dialog. Only these are served over
// `media://` and thumbnailed. Paths are compared as exact strings;
// `toAbsolutePath` has already normalized them. The set only grows:
// clips keep referring to a file after another one is opened.
const openedPaths = new Set<AbsolutePath>()

export function allowOpenedPath(path: AbsolutePath): void {
  openedPaths.add(path)
}

export function openedPathIsAllowed(path: AbsolutePath): boolean {
  return openedPaths.has(path)
}

// For tests only
export function resetOpenedFiles(): void {
  openedPaths.clear()
}
