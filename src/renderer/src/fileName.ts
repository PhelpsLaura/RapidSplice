import type { AbsolutePath } from '../../shared/types'

// The part after the last `/` or `\`. The renderer has no `path` module, and
// a Windows path uses backslashes.
export function fileName(path: AbsolutePath): string {
  return path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1)
}
