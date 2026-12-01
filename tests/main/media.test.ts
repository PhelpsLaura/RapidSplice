// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import type { AbsolutePath } from '../../src/shared/types'
import { toMediaUrl } from '../../src/shared/media'
import { handleMediaRequest, parseRange } from '../../src/main/media'
import { allowOpenedPath, resetOpenedFiles } from '../../src/main/openedFiles'
import { toAbsolutePath } from '../../src/main/paths'

// The real module is the path to the Electron binary; only scheme registration
// uses `protocol`, and these tests don't
vi.mock('electron', () => ({ protocol: {} }))

describe('parseRange', () => {
  it('sends the whole file with no header', () => {
    expect(parseRange(null, 100)).toEqual({ kind: 'whole' })
  })

  it('reads a range to the end', () => {
    expect(parseRange('bytes=0-', 100)).toEqual({ kind: 'partial', start: 0, end: 99 })
  })

  it('reads a closed range', () => {
    expect(parseRange('bytes=10-19', 100)).toEqual({ kind: 'partial', start: 10, end: 19 })
  })

  it('clamps an end past the file', () => {
    expect(parseRange('bytes=90-500', 100)).toEqual({ kind: 'partial', start: 90, end: 99 })
  })

  it('reads a suffix range', () => {
    expect(parseRange('bytes=-5', 100)).toEqual({ kind: 'partial', start: 95, end: 99 })
  })

  it('reads a suffix longer than the file as the whole file', () => {
    expect(parseRange('bytes=-500', 100)).toEqual({ kind: 'partial', start: 0, end: 99 })
  })

  it('rejects a start at or past the end', () => {
    expect(parseRange('bytes=100-', 100)).toEqual({ kind: 'unsatisfiable' })
    expect(parseRange('bytes=150-200', 100)).toEqual({ kind: 'unsatisfiable' })
  })

  it('rejects an empty suffix', () => {
    expect(parseRange('bytes=-0', 100)).toEqual({ kind: 'unsatisfiable' })
  })

  it('rejects any range on an empty file', () => {
    expect(parseRange('bytes=0-', 0)).toEqual({ kind: 'unsatisfiable' })
    expect(parseRange('bytes=-5', 0)).toEqual({ kind: 'unsatisfiable' })
  })

  it('ignores ranges it does not support', () => {
    expect(parseRange('bytes=0-1, 5-6', 100)).toEqual({ kind: 'whole' })
    expect(parseRange('items=0-1', 100)).toEqual({ kind: 'whole' })
    expect(parseRange('bytes=a-b', 100)).toEqual({ kind: 'whole' })
    expect(parseRange('bytes=-', 100)).toEqual({ kind: 'whole' })
    expect(parseRange('bytes=1.5-2', 100)).toEqual({ kind: 'whole' })
    expect(parseRange('bytes=20-10', 100)).toEqual({ kind: 'whole' })
  })
})

describe('handleMediaRequest', () => {
  // 0x00..0x63: each byte's value is its offset, so slices are easy to check
  const BYTES = Uint8Array.from({ length: 100 }, (_, i) => i)
  let dir: string
  let video: AbsolutePath
  let other: AbsolutePath

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'media-test-'))
    video = toAbsolutePath(join(dir, 'allowed', 'clip.mp4'))!
    other = toAbsolutePath(join(dir, 'secret.txt'))!
    mkdirSync(join(dir, 'allowed'))
    writeFileSync(video, BYTES)
    writeFileSync(other, 'secret')
  })

  afterAll(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  beforeEach(() => {
    resetOpenedFiles()
  })

  function get(url: string, range?: string): Promise<Response> {
    return handleMediaRequest(new Request(url, range ? { headers: { Range: range } } : {}))
  }

  async function bytes(response: Response): Promise<number[]> {
    return [...new Uint8Array(await response.arrayBuffer())]
  }

  it('sends the whole file with no Range', async () => {
    allowOpenedPath(video)
    const response = await get(toMediaUrl(video))
    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Length')).toBe('100')
    expect(response.headers.get('Accept-Ranges')).toBe('bytes')
    expect(response.headers.get('Content-Type')).toBe('video/mp4')
    expect(response.headers.get('Content-Range')).toBeNull()
    expect(await bytes(response)).toEqual([...BYTES])
  })

  it('sends a range to the end', async () => {
    allowOpenedPath(video)
    const response = await get(toMediaUrl(video), 'bytes=0-')
    expect(response.status).toBe(206)
    expect(response.headers.get('Content-Range')).toBe('bytes 0-99/100')
    expect(response.headers.get('Content-Length')).toBe('100')
    expect(response.headers.get('Accept-Ranges')).toBe('bytes')
    expect(response.headers.get('Content-Type')).toBe('video/mp4')
    expect(await bytes(response)).toEqual([...BYTES])
  })

  it('sends a middle range', async () => {
    allowOpenedPath(video)
    const response = await get(toMediaUrl(video), 'bytes=10-19')
    expect(response.status).toBe(206)
    expect(response.headers.get('Content-Range')).toBe('bytes 10-19/100')
    expect(response.headers.get('Content-Length')).toBe('10')
    expect(await bytes(response)).toEqual([...BYTES.slice(10, 20)])
  })

  it('sends a suffix range', async () => {
    allowOpenedPath(video)
    const response = await get(toMediaUrl(video), 'bytes=-5')
    expect(response.status).toBe(206)
    expect(response.headers.get('Content-Range')).toBe('bytes 95-99/100')
    expect(response.headers.get('Content-Length')).toBe('5')
    expect(await bytes(response)).toEqual([...BYTES.slice(95)])
  })

  it('answers an unsatisfiable range with 416 and no body', async () => {
    allowOpenedPath(video)
    const response = await get(toMediaUrl(video), 'bytes=100-')
    expect(response.status).toBe(416)
    expect(response.headers.get('Content-Range')).toBe('bytes */100')
    expect(response.body).toBeNull()
  })

  it('refuses a file that was not opened', async () => {
    allowOpenedPath(video)
    expect((await get(toMediaUrl(other))).status).toBe(403)
  })

  it('refuses a path that climbs out of an allowed folder', async () => {
    const allowedDir = toAbsolutePath(join(dir, 'allowed'))!
    allowOpenedPath(allowedDir)
    allowOpenedPath(video)
    const climbing = `${allowedDir}/../secret.txt`
    expect((await get(`media://local/${encodeURIComponent(climbing)}`)).status).toBe(403)
  })

  it('returns 404 for another host', async () => {
    allowOpenedPath(video)
    expect((await get(`media://elsewhere/${encodeURIComponent(video)}`)).status).toBe(404)
  })

  it('returns 404 for more than one path segment', async () => {
    allowOpenedPath(video)
    expect((await get(`media://local/a/${encodeURIComponent(video)}`)).status).toBe(404)
  })

  it('returns 404 for a malformed escape', async () => {
    expect((await get('media://local/%E0%A4%A')).status).toBe(404)
  })

  it('returns 404 for an allowed file that has since been deleted', async () => {
    const gone = toAbsolutePath(join(dir, 'gone.mp4'))!
    writeFileSync(gone, 'x')
    allowOpenedPath(gone)
    rmSync(gone)
    expect((await get(toMediaUrl(gone))).status).toBe(404)
  })

  it('returns 404 for an allowed path that is a folder, not a file', async () => {
    const folder = toAbsolutePath(join(dir, 'allowed'))!
    allowOpenedPath(folder)
    expect((await get(toMediaUrl(folder))).status).toBe(404)
  })

  it('sends application/octet-stream for an unknown extension', async () => {
    allowOpenedPath(other)
    const response = await get(toMediaUrl(other))
    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Type')).toBe('application/octet-stream')
    await response.arrayBuffer()
  })
})
