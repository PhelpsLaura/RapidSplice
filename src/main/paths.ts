import { isAbsolute, resolve } from 'path'
import type { AbsolutePath } from '../shared/types'

// The only place an AbsolutePath is created. Returns null for a relative path,
// one containing a NUL byte, or one starting with two separators. That last
// rule blocks Windows UNC and device paths (\\server\share, \\?\, \\.\), whose
// SMB connection can leak NTLM credentials; it applies on every platform so the
// tests cover it everywhere. Normalizes only `.`, `..` and repeated
// separators; where symlinks or letter case matter (export output vs.
// sources), compare `fs.realpath` results instead.
export function toAbsolutePath(path: string): AbsolutePath | null {
  if (path.includes('\0') || /^[\\/]{2}/.test(path) || !isAbsolute(path)) return null
  return resolve(path) as AbsolutePath
}
