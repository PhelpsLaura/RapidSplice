import type { AbsolutePath } from './types'

// The renderer builds media URLs and main parses them, with the same constants.
// A fixed host plus the whole path as one encoded segment keeps standard-scheme
// URL normalization (lowercased hosts, Windows drive letters) off the path.
export const MEDIA_SCHEME = 'media'
export const MEDIA_HOST = 'local'

export function toMediaUrl(path: AbsolutePath): string {
  return `${MEDIA_SCHEME}://${MEDIA_HOST}/${encodeURIComponent(path)}`
}
