import { protocol } from 'electron'
import { createReadStream, promises as fs } from 'fs'
import { extname } from 'path'
import { Readable } from 'stream'
import { assertNever } from '../shared/assertNever'
import { MEDIA_HOST, MEDIA_SCHEME } from '../shared/media'
import { openedPathIsAllowed } from './openedFiles'
import { toAbsolutePath } from './paths'

// What to send for a request's Range header
export type ByteRange =
  // No Range header, or one we ignore
  | { kind: 'whole' }
  // Inclusive, end < size
  | { kind: 'partial'; start: number; end: number }
  | { kind: 'unsatisfiable' }

// Understands a single `bytes=` range: `a-b`, `a-` (to the end) or `-n` (the
// last n bytes). Anything else, including an invalid `a > b`, is `whole`:
// RFC 9110 lets a server ignore a Range it doesn't support and send the full
// body, and Chromium only ever sends a single range for media.
export function parseRange(header: string | null, size: number): ByteRange {
  const match = header === null ? null : /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (match === null) return { kind: 'whole' }
  const [, first = '', last = ''] = match

  // Suffix range: the last n bytes, or the whole file if it's shorter than n
  if (first === '') {
    const length = toInteger(last)
    if (length === null) return { kind: 'whole' }
    if (length === 0 || size === 0) return { kind: 'unsatisfiable' }
    return { kind: 'partial', start: Math.max(0, size - length), end: size - 1 }
  }

  const start = toInteger(first)
  const end = last === '' ? Infinity : toInteger(last)
  if (start === null || end === null || start > end) return { kind: 'whole' }
  if (start >= size) return { kind: 'unsatisfiable' }
  return { kind: 'partial', start, end: Math.min(end, size - 1) }
}

// A run of digits as a number, or null when it's empty or too large to be exact
function toInteger(digits: string): number | null {
  const value = Number(digits)
  return digits !== '' && Number.isSafeInteger(value) ? value : null
}

// By lower-cased extension; Chromium sniffs the content of anything else
const CONTENT_TYPES: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska'
}

function contentType(path: string): string {
  return CONTENT_TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream'
}

// Serves `media://local/<encodeURIComponent(path)>` for files the user opened.
// Errors become a 500, since a throw inside a protocol handler reaches the
// renderer as an opaque network error.
export async function handleMediaRequest(request: Request): Promise<Response> {
  try {
    const url = new URL(request.url)
    const segment = url.pathname.slice(1)
    if (url.host !== MEDIA_HOST || segment === '' || segment.includes('/')) return status(404)

    let decoded: string
    try {
      decoded = decodeURIComponent(segment)
    } catch {
      // A malformed % escape
      return status(404)
    }

    // Checked on the normalized path, so `..` segments are resolved first
    const path = toAbsolutePath(decoded)
    if (path === null || !openedPathIsAllowed(path)) return status(403)

    let size: number
    try {
      const stats = await fs.stat(path)
      if (!stats.isFile()) return status(404)
      size = stats.size
    } catch {
      return status(404)
    }

    const range = parseRange(request.headers.get('Range'), size)
    switch (range.kind) {
      case 'unsatisfiable':
        return status(416, { 'Content-Range': `bytes */${size}` })
      case 'whole':
        return withBody(path, 200, { 'Content-Length': String(size) })
      case 'partial':
        return withBody(
          path,
          206,
          {
            'Content-Range': `bytes ${range.start}-${range.end}/${size}`,
            'Content-Length': String(range.end - range.start + 1)
          },
          range
        )
      default:
        return assertNever(range)
    }
  } catch (e) {
    console.error('media:// request failed', request.url, e)
    return status(500)
  }
}

function status(code: number, headers: Record<string, string> = {}): Response {
  return new Response(null, { status: code, headers })
}

// When <video> seeks, Chromium abandons the old request. Cancelling the web
// stream destroys the file stream, which closes its file handle.
function withBody(
  path: string,
  code: number,
  headers: Record<string, string>,
  range?: { start: number; end: number }
): Response {
  const file = createReadStream(path, range)
  // toWeb's `stream/web` type and the global Response's body type are the same
  // stream at runtime, but @types/node declares them separately
  const body = Readable.toWeb(file) as ReadableStream<Uint8Array>
  return new Response(body, {
    status: code,
    headers: { ...headers, 'Accept-Ranges': 'bytes', 'Content-Type': contentType(path) }
  })
}

// Must run before `app` is ready; Electron throws otherwise.
// `standard` gives the scheme a real origin, which Chromium needs to seek
// outside the buffered range; `stream` lets <video> read the body as it arrives.
export function registerMediaScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: MEDIA_SCHEME,
      privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true }
    }
  ])
}

// Must run after `app` is ready
export function handleMediaProtocol(): void {
  protocol.handle(MEDIA_SCHEME, handleMediaRequest)
}
