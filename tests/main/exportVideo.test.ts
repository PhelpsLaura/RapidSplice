// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'fs'
import { writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { basename, dirname, join } from 'path'
import type { WebContents } from 'electron'
import type {
  AbsolutePath,
  Clip,
  ClipId,
  ExportJob,
  ExportProgress,
  ExportResult,
  NonEmpty
} from '../../src/shared/types'
import {
  MAX_CLIPS,
  PROBE_TIMEOUT_MS,
  cancelExport,
  cancelWindowExport,
  closeExports,
  compareFormats,
  concatList,
  cutArgs,
  findSourceAtOutput,
  joinArgs,
  parseExportJob,
  parseProbeOutput,
  probeArgs,
  probeSource,
  deleteExportFilesSync,
  resetExports,
  runExport,
  exportVideo,
  type ExportFiles,
  type SourceFormat
} from '../../src/main/exportVideo'
import {
  allowExportToPath,
  exportedPathIsAllowed,
  resetExportOutputs
} from '../../src/main/exportOutputs'
import { sendExportProgress } from '../../src/main/ipc'
import { allowOpenedPath, resetOpenedFiles } from '../../src/main/openedFiles'
import { runProcess, type ProcessOutcome, type RunOptions } from '../../src/main/runProcess'

// Only runProcess is stubbed; succeeded stays real
vi.mock('../../src/main/runProcess', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/main/runProcess')>()),
  runProcess: vi.fn()
}))
vi.mock('../../src/main/ipc', () => ({ sendExportProgress: vi.fn() }))

// Real `ffprobe -v error -show_entries stream=… -of json` output (ffprobe
// 9.0.2) for a 1080p30 H.264 file with two mono AAC tracks. width, height and
// channels are numbers.
const PROBE_JSON = `{
    "programs": [

    ],
    "stream_groups": [

    ],
    "streams": [
        {
            "codec_name": "h264",
            "profile": "High",
            "codec_type": "video",
            "width": 1920,
            "height": 1080,
            "pix_fmt": "yuv420p",
            "r_frame_rate": "30/1"
        },
        {
            "codec_name": "aac",
            "profile": "LC",
            "codec_type": "audio",
            "sample_rate": "48000",
            "channels": 1,
            "r_frame_rate": "0/0"
        },
        {
            "codec_name": "aac",
            "profile": "LC",
            "codec_type": "audio",
            "sample_rate": "48000",
            "channels": 1,
            "r_frame_rate": "0/0"
        }
    ]
}
`

const FIXTURE_FORMAT: SourceFormat = {
  video: {
    codec: 'h264',
    profile: 'High',
    resolution: '1920×1080',
    pixelFormat: 'yuv420p',
    frameRate: '30/1'
  },
  audio: [
    { codec: 'aac', sampleRate: '48000', channels: '1' },
    { codec: 'aac', sampleRate: '48000', channels: '1' }
  ]
}

function exited(code: number, stdout = '', stderr = ''): ProcessOutcome {
  return { kind: 'exited', code, signal: null, stdout: Buffer.from(stdout), stderr }
}

// ─── The fake runProcess ──────────────────────────────────────────────────

type Script = (
  command: string,
  args: readonly string[],
  options: RunOptions | undefined
) => ProcessOutcome | Promise<ProcessOutcome>

interface Call {
  command: string
  args: string[]
  options: RunOptions | undefined
}

let calls: Call[]
let script: Script

// ffprobe answers with the fixture; ffmpeg writes its output file (the last
// argument) and exits 0
const defaultScript: Script = async (command, args) => {
  if (command === 'ffprobe') return exited(0, PROBE_JSON)
  await writeFile(args[args.length - 1]!, `${command} output`)
  return exited(0)
}

// A process the test finishes by hand. `started` resolves when it starts.
function gate(): {
  started: Promise<void>
  finish: (outcome: ProcessOutcome) => void
  run: () => Promise<ProcessOutcome>
} {
  let markStarted: () => void = () => {}
  const started = new Promise<void>((resolve) => (markStarted = resolve))
  let finish: (outcome: ProcessOutcome) => void = () => {}
  const outcome = new Promise<ProcessOutcome>((resolve) => (finish = resolve))
  return {
    started,
    finish,
    run: () => {
      markStarted()
      return outcome
    }
  }
}

// Lets pending promise callbacks and fs calls run
function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 20))
}

let root: string
let made: string[]

beforeEach(() => {
  vi.mocked(runProcess).mockReset()
  resetOpenedFiles()
  resetExportOutputs()
  resetExports()
  calls = []
  script = defaultScript
  vi.mocked(runProcess).mockImplementation((command, args, options) => {
    calls.push({ command, args: [...args], options })
    return { done: Promise.resolve().then(() => script(command, args, options)), kill: () => {} }
  })
  // Real paths, so the guard's realpath doesn't change them (macOS's tmpdir
  // is behind a symlink)
  root = realpathSync(mkdtempSync(join(tmpdir(), 'rapidsplice-test-')))
  made = []
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
  vi.restoreAllMocks()
})

function path(...parts: string[]): AbsolutePath {
  return join(root, ...parts) as AbsolutePath
}

// A source file that exists and was opened
function source(name: string): AbsolutePath {
  const p = path(name)
  mkdirSync(dirname(p), { recursive: true })
  writeFileSync(p, 'source')
  allowOpenedPath(p)
  return p
}

function output(name = 'out.mp4'): AbsolutePath {
  const p = path(name)
  mkdirSync(dirname(p), { recursive: true })
  allowExportToPath(p)
  return p
}

let nextId = 0
function clip(sourceFile: AbsolutePath, startTime: number, endTime: number): Clip {
  return { id: `clip-${++nextId}` as ClipId, sourceFile, startTime, endTime }
}

function job(clips: NonEmpty<Clip>, outputPath: AbsolutePath): ExportJob {
  return { clips, outputPath }
}

interface Run {
  result: Promise<ExportResult>
  controller: AbortController
  progress: ExportProgress[]
  files: ExportFiles
}

function start(j: ExportJob): Run {
  const controller = new AbortController()
  const progress: ExportProgress[] = []
  const files: ExportFiles = { tempDir: null, partialPath: null }
  const result = runExport(j, {
    signal: controller.signal,
    onProgress: (p) => progress.push(p),
    files
  })
  // Record every temp folder, so afterEach deletes one a failure kept
  void result.finally(() => {
    if (files.tempDir) made.push(files.tempDir)
  })
  return { result, controller, progress, files }
}

function partialFiles(dir: string = root): string[] {
  return readdirSync(dir).filter((name) => name.includes('.rapidsplice-partial'))
}

function rapidspliceTempDirs(): Set<string> {
  return new Set(readdirSync(tmpdir()).filter((name) => name.startsWith('rapidsplice-')))
}

// ─── parseExportJob ───────────────────────────────────────────────────────

describe('parseExportJob', () => {
  function valid(): { clips: unknown[]; outputPath: string } {
    const a = source('a.mp4')
    return {
      clips: [{ id: 'abc_DEF-1', sourceFile: a, startTime: 1, endTime: 2.5 }],
      outputPath: output()
    }
  }

  it('accepts a valid job', () => {
    const input = valid()
    expect(parseExportJob([input])).toEqual(input)
  })

  it("doesn't let extra fields through", () => {
    const input = valid()
    const withExtras = {
      ...input,
      extra: 1,
      clips: [{ ...(input.clips[0] as object), thumbnail: 'x' }]
    }
    expect(parseExportJob([withExtras])).toEqual(input)
  })

  it.each([
    ['no arguments', () => []],
    ['two arguments', () => [valid(), valid()]],
    ['a non-object', () => ['job']],
    ['null', () => [null]],
    ['an array', () => [[valid()]]]
  ])('rejects %s', (_name, args) => {
    expect(parseExportJob(args())).toBeNull()
  })

  it('rejects an output not chosen in the dialog', () => {
    expect(parseExportJob([{ ...valid(), outputPath: path('elsewhere.mp4') }])).toBeNull()
  })

  it('rejects a relative output', () => {
    allowExportToPath('out.mp4' as AbsolutePath)
    expect(parseExportJob([{ ...valid(), outputPath: 'out.mp4' }])).toBeNull()
  })

  it('rejects a non-string output', () => {
    expect(parseExportJob([{ ...valid(), outputPath: 42 }])).toBeNull()
  })

  it('rejects empty clips and non-array clips', () => {
    expect(parseExportJob([{ ...valid(), clips: [] }])).toBeNull()
    expect(parseExportJob([{ ...valid(), clips: 'clips' }])).toBeNull()
  })

  it('rejects more than MAX_CLIPS clips and accepts exactly MAX_CLIPS', () => {
    const input = valid()
    const many = Array.from({ length: MAX_CLIPS }, () => input.clips[0])
    expect(parseExportJob([{ ...input, clips: many }])).not.toBeNull()
    expect(parseExportJob([{ ...input, clips: [...many, input.clips[0]] }])).toBeNull()
  })

  function withClip(change: Record<string, unknown>): unknown[] {
    const input = valid()
    return [{ ...input, clips: [{ ...(input.clips[0] as object), ...change }] }]
  }

  it('rejects a clip from a file that was never opened', () => {
    const unopened = path('unopened.mp4')
    writeFileSync(unopened, 'x')
    expect(parseExportJob(withClip({ sourceFile: unopened }))).toBeNull()
  })

  it.each([
    ['a bad id', { id: 'bad id!' }],
    ['a missing id', { id: undefined }],
    ['a relative source', { sourceFile: 'a.mp4' }],
    ['a negative start', { startTime: -1, endTime: 2 }],
    ['a non-finite start', { startTime: NaN }],
    ['a non-finite end', { endTime: Infinity }],
    ['a string time', { startTime: '1' }],
    ['a clip under 10 ms', { startTime: 1, endTime: 1.009 }],
    ['an end before the start', { startTime: 2, endTime: 1 }]
  ])('rejects %s', (_name, change) => {
    expect(parseExportJob(withClip(change))).toBeNull()
  })

  it('accepts a clip of exactly 10 ms', () => {
    expect(parseExportJob(withClip({ startTime: 0, endTime: 0.01 }))).not.toBeNull()
  })

  it('accepts a 10 ms clip despite floating-point error', () => {
    expect(parseExportJob(withClip({ startTime: 10, endTime: 10.01 }))).not.toBeNull()
    expect(parseExportJob(withClip({ startTime: 0.1, endTime: 0.11 }))).not.toBeNull()
  })

  it('rejects a non-object clip', () => {
    expect(parseExportJob([{ ...valid(), clips: ['clip'] }])).toBeNull()
  })
})

// ─── findSourceAtOutput ───────────────────────────────────────────────────

describe('findSourceAtOutput', () => {
  // Paths in a folder that doesn't exist, so realpath fails and the strings
  // are compared as given, whatever the host filesystem
  const MISSING = '/rapidsplice-no-such-folder'

  it('finds the same path', async () => {
    const a = source('a.mp4')
    expect(await findSourceAtOutput(a, [path('b.mp4'), a])).toBe(a)
  })

  it.each([
    ['darwin', true],
    ['win32', true],
    ['linux', false]
  ] as const)('matches a differently-cased path on %s: %s', async (platform, matches) => {
    const src = `${MISSING}/Recording.MP4` as AbsolutePath
    const out = `${MISSING}/recording.mp4` as AbsolutePath
    expect(await findSourceAtOutput(out, [src], platform)).toBe(matches ? src : null)
  })

  it('matches an NFD name against an NFC one', async () => {
    const nfc = `${MISSING}/caf\u00e9.mp4` as AbsolutePath
    const nfd = `${MISSING}/cafe\u0301.mp4` as AbsolutePath
    expect(await findSourceAtOutput(nfd, [nfc], 'linux')).toBe(nfc)
  })

  it('matches a path through a symlinked folder', async () => {
    const a = source('real/a.mp4')
    symlinkSync(path('real'), path('link'))
    expect(await findSourceAtOutput(path('link', 'a.mp4'), [a])).toBe(a)
  })

  it('matches a source given through a symlinked folder', async () => {
    source('real/a.mp4')
    symlinkSync(path('real'), path('link'))
    const viaLink = path('link', 'a.mp4')
    expect(await findSourceAtOutput(path('real', 'a.mp4'), [viaLink])).toBe(viaLink)
  })

  it('matches an output that is a symlink to a source', async () => {
    const a = source('a.mp4')
    symlinkSync(a, path('out.mp4'))
    expect(await findSourceAtOutput(path('out.mp4'), [a])).toBe(a)
  })

  it('finds no match for an output in a missing folder', async () => {
    const a = source('a.mp4')
    expect(await findSourceAtOutput(path('missing', 'a.mp4'), [a])).toBeNull()
  })

  it('finds no match for a different file', async () => {
    const a = source('a.mp4')
    expect(await findSourceAtOutput(path('out.mp4'), [a])).toBeNull()
  })
})

// ─── Format check ─────────────────────────────────────────────────────────

describe('parseProbeOutput', () => {
  it('reads real ffprobe output into strings', () => {
    expect(parseProbeOutput(PROBE_JSON)).toEqual(FIXTURE_FORMAT)
  })

  it('reads missing fields, and fields of the wrong type, as unknown', () => {
    const json = JSON.stringify({
      streams: [
        { codec_type: 'video', width: '1920', height: 1080, profile: 5 },
        { codec_type: 'audio', channels: '2' }
      ]
    })
    expect(parseProbeOutput(json)).toEqual({
      video: {
        codec: 'unknown',
        profile: 'unknown',
        resolution: 'unknown',
        pixelFormat: 'unknown',
        frameRate: 'unknown'
      },
      audio: [{ codec: 'unknown', sampleRate: 'unknown', channels: 'unknown' }]
    })
  })

  it('reads only the first video stream', () => {
    const json = JSON.stringify({
      streams: [
        { codec_type: 'video', codec_name: 'h264' },
        { codec_type: 'video', codec_name: 'mjpeg' }
      ]
    })
    const format = parseProbeOutput(json)
    expect(format).not.toBe('invalid')
    expect((format as SourceFormat).video.codec).toBe('h264')
    expect((format as SourceFormat).audio).toEqual([])
  })

  it('reports no video stream', () => {
    const json = JSON.stringify({ streams: [{ codec_type: 'audio', codec_name: 'aac' }] })
    expect(parseProbeOutput(json)).toBe('no-video')
  })

  it.each([
    ['not JSON', 'not json'],
    ['no streams', '{}'],
    ['streams not an array', '{"streams": {}}'],
    ['a JSON array', '[]']
  ])('reports %s as invalid', (_name, stdout) => {
    expect(parseProbeOutput(stdout)).toBe('invalid')
  })
})

describe('probeSource', () => {
  const signal = new AbortController().signal

  it('runs ffprobe with the probe arguments and a timeout', async () => {
    const a = source('a.mp4')
    expect(await probeSource(a, signal)).toEqual({ kind: 'success', format: FIXTURE_FORMAT })
    expect(runProcess).toHaveBeenCalledExactlyOnceWith('ffprobe', probeArgs(a), {
      timeoutMs: PROBE_TIMEOUT_MS,
      signal
    })
    expect(probeArgs(a)).toEqual([
      '-v',
      'error',
      '-show_entries',
      'stream=codec_type,codec_name,profile,width,height,pix_fmt,r_frame_rate,sample_rate,channels',
      '-of',
      'json',
      a
    ])
  })

  it('fails on invalid JSON with the stderr tail', async () => {
    script = () => exited(0, 'garbage', '\nsome warning\n\n')
    expect(await probeSource(source('a.mp4'), signal)).toEqual({
      kind: 'error',
      reason: "Couldn't read a.mp4.",
      detail: 'some warning'
    })
  })

  it('fails on a non-zero exit with the stderr tail, trimmed of blank lines', async () => {
    script = () => exited(1, '', '\n\na.mp4: Invalid data found when processing input\n\n')
    expect(await probeSource(source('a.mp4'), signal)).toEqual({
      kind: 'error',
      reason: "Couldn't read a.mp4.",
      detail: 'a.mp4: Invalid data found when processing input'
    })
  })

  it('fails with no detail when stderr is empty', async () => {
    script = () => exited(1)
    expect(await probeSource(source('a.mp4'), signal)).toEqual({
      kind: 'error',
      reason: "Couldn't read a.mp4.",
      detail: null
    })
  })

  it('fails on no video stream', async () => {
    script = () => exited(0, JSON.stringify({ streams: [{ codec_type: 'audio' }] }))
    expect(await probeSource(source('a.mp4'), signal)).toEqual({
      kind: 'error',
      reason: 'a.mp4 has no video stream.',
      detail: null
    })
  })

  it.each([
    ['timed-out', { kind: 'timed-out' }, "ffprobe didn't finish within 30 seconds."],
    ['output-too-large', { kind: 'output-too-large' }, "ffprobe's output was too large."],
    ['kill-failed', { kind: 'kill-failed' }, "ffprobe didn't stop when asked."],
    [
      'failed-to-start',
      { kind: 'failed-to-start', error: new Error('spawn ffprobe ENOENT') },
      "ffprobe couldn't be started: spawn ffprobe ENOENT"
    ],
    [
      'output-error',
      { kind: 'output-error', error: new Error('EPIPE') },
      "ffprobe's output couldn't be read: EPIPE"
    ]
  ] as [string, ProcessOutcome, string][])('fails on %s with its detail', async (_n, o, detail) => {
    script = () => o
    expect(await probeSource(source('a.mp4'), signal)).toEqual({
      kind: 'error',
      reason: "Couldn't read a.mp4.",
      detail
    })
  })
})

describe('compareFormats', () => {
  const A = '/videos/recording-2026-11-20.mp4' as AbsolutePath
  const B = '/videos/b-roll-extra.mp4' as AbsolutePath

  function format(change: (f: SourceFormat) => void = () => {}): SourceFormat {
    const f = structuredClone(FIXTURE_FORMAT)
    change(f)
    return f
  }

  function compare(a: SourceFormat, b: SourceFormat): string | null {
    return compareFormats(
      new Map([
        [A, a],
        [B, b]
      ])
    )
  }

  it('gives null for one source', () => {
    expect(compareFormats(new Map([[A, format()]]))).toBeNull()
  })

  it('gives null for identical sources', () => {
    expect(compare(format(), format())).toBeNull()
  })

  it('lays out blocks as in the mockup, with frame rates as fps', () => {
    const b = format((f) => {
      f.video.resolution = '1280×720'
      f.video.frameRate = '60/1'
    })
    expect(compare(format(), b)).toBe(
      [
        'Resolution   recording-2026-11-20.mp4  1920×1080',
        '             b-roll-extra.mp4          1280×720',
        'Frame rate   recording-2026-11-20.mp4  30 fps',
        '             b-roll-extra.mp4          60 fps'
      ].join('\n')
    )
  })

  it.each([
    ['Video codec', (f: SourceFormat) => (f.video.codec = 'hevc'), 'h264', 'hevc'],
    ['Video profile', (f: SourceFormat) => (f.video.profile = 'Main'), 'High', 'Main'],
    ['Resolution', (f: SourceFormat) => (f.video.resolution = '1280×720'), '1920×1080', '1280×720'],
    ['Pixel format', (f: SourceFormat) => (f.video.pixelFormat = 'yuv422p'), 'yuv420p', 'yuv422p'],
    ['Frame rate', (f: SourceFormat) => (f.video.frameRate = '30000/1001'), '30 fps', '29.97 fps'],
    ['Audio 1 codec', (f: SourceFormat) => (f.audio[0]!.codec = 'opus'), 'aac', 'opus'],
    [
      'Audio 2 sample rate',
      (f: SourceFormat) => (f.audio[1]!.sampleRate = '44100'),
      '48000',
      '44100'
    ],
    ['Audio 2 channels', (f: SourceFormat) => (f.audio[1]!.channels = '2'), '1', '2']
  ])('gives a %s block', (label, change, aValue, bValue) => {
    const detail = compare(format(), format(change))
    const pad = ' '.repeat(label.length + 3)
    expect(detail).toBe(
      `${label}   recording-2026-11-20.mp4  ${aValue}\n` +
        `${pad}b-roll-extra.mp4          ${bValue}`
    )
  })

  it('gives only the count block for a different audio track count', () => {
    const b = format((f) => {
      f.audio = [{ codec: 'opus', sampleRate: '44100', channels: '2' }]
    })
    expect(compare(format(), b)).toBe(
      'Audio tracks   recording-2026-11-20.mp4  2\n' + '               b-roll-extra.mp4          1'
    )
  })

  it('pads every block to the longest label', () => {
    const b = format((f) => {
      f.video.codec = 'hevc'
      f.audio[0]!.sampleRate = '44100'
    })
    expect(compare(format(), b)?.split('\n')).toEqual([
      'Video codec           recording-2026-11-20.mp4  h264',
      '                      b-roll-extra.mp4          hevc',
      'Audio 1 sample rate   recording-2026-11-20.mp4  48000',
      '                      b-roll-extra.mp4          44100'
    ])
  })

  it('compares frame rates as ffprobe writes them', () => {
    // 60/2 and 30/1 are the same rate, written differently
    const b = format((f) => (f.video.frameRate = '60/2'))
    expect(compare(format(), b)).toContain('Frame rate')
  })

  it('reads two sources differing only in resolution, or only in channels, as a mismatch', () => {
    const lowRes = PROBE_JSON.replace('"width": 1920', '"width": 1280').replace(
      '"height": 1080',
      '"height": 720'
    )
    const stereo = PROBE_JSON.replace('"channels": 1', '"channels": 2')
    const base = parseProbeOutput(PROBE_JSON) as SourceFormat
    expect(compare(base, parseProbeOutput(lowRes) as SourceFormat)).toContain('Resolution')
    expect(compare(base, parseProbeOutput(stereo) as SourceFormat)).toContain('Audio 1 channels')
  })
})

// ─── Arguments ────────────────────────────────────────────────────────────

describe('cut and join arguments', () => {
  it('cuts with -c copy, the first video and every audio stream, times in fixed decimals', () => {
    const src = '/My Videos/take "1".mp4' as AbsolutePath
    expect(cutArgs(clip(src, 0.25, 2.75), '/tmp/x/clip-001.mp4')).toEqual([
      '-nostdin',
      '-loglevel',
      'error',
      '-ss',
      '0.250000',
      '-i',
      src,
      '-t',
      '2.500000',
      '-map',
      '0:v:0',
      '-map',
      '0:a?',
      '-c',
      'copy',
      '-avoid_negative_ts',
      'make_zero',
      '-y',
      '/tmp/x/clip-001.mp4'
    ])
  })

  it('writes a tiny time in fixed decimals, not exponent notation', () => {
    const args = cutArgs(clip('/a.mp4' as AbsolutePath, 1e-7, 1), '/tmp/x/clip-001.mp4')
    expect(args[args.indexOf('-ss') + 1]).toBe('0.000000')
  })

  it('joins the list with -c copy and every stream', () => {
    expect(joinArgs('/tmp/x/list.txt', "/out/.my 'out'.mp4")).toEqual([
      '-nostdin',
      '-loglevel',
      'error',
      '-f',
      'concat',
      '-safe',
      '0',
      '-i',
      '/tmp/x/list.txt',
      '-map',
      '0',
      '-c',
      'copy',
      '-y',
      "/out/.my 'out'.mp4"
    ])
  })

  it("writes one line per cut and escapes a '", () => {
    expect(concatList(['/tmp/x/clip-001.mp4', "/tmp/it's/clip-002.mp4"])).toBe(
      "file '/tmp/x/clip-001.mp4'\nfile '/tmp/it'\\''s/clip-002.mp4'\n"
    )
  })
})

// ─── runExport ────────────────────────────────────────────────────────────

describe('runExport', () => {
  it('refuses an output that is a source before any process, with no detail or temp folder', async () => {
    const a = source('Rec.mp4')
    allowExportToPath(a)
    const run = start(job([clip(a, 0, 1)], a))
    expect(await run.result).toEqual({
      kind: 'error',
      reason: "Can't export over a source recording: Rec.mp4. Choose a different file name.",
      detail: null,
      tempDir: null
    })
    expect(calls).toEqual([])
    expect(run.progress).toEqual([])
    expect(readFileSync(a, 'utf8')).toBe('source')
  })

  it('probes each source once, then cuts in clip order, then joins, with progress in order', async () => {
    const a = source('a.mp4')
    const b = source('b.mp4')
    const out = output()
    const clips: NonEmpty<Clip> = [clip(a, 1, 2), clip(b, 3, 4), clip(a, 5, 6)]
    const run = start(job(clips, out))
    expect(await run.result).toEqual({ kind: 'success', outputPath: out })

    expect(calls.map((c) => c.command)).toEqual([
      'ffprobe',
      'ffprobe',
      'ffmpeg',
      'ffmpeg',
      'ffmpeg',
      'ffmpeg'
    ])
    expect(calls[0]!.args.at(-1)).toBe(a)
    expect(calls[1]!.args.at(-1)).toBe(b)
    expect(calls[2]!.args).toContain(a)
    expect(calls[3]!.args).toContain(b)
    expect(calls[2]!.args.at(-1)).toMatch(/clip-001\.mp4$/)
    expect(calls[3]!.args.at(-1)).toMatch(/clip-002\.mp4$/)
    expect(calls[4]!.args.at(-1)).toMatch(/clip-003\.mp4$/)
    // The join reads the list and writes the hidden partial file
    expect(calls[5]!.args).toContain('concat')
    expect(basename(calls[5]!.args.at(-1)!)).toMatch(
      /^\.out\.[0-9a-f]{8}\.rapidsplice-partial\.mp4$/
    )
    expect(dirname(calls[5]!.args.at(-1)!)).toBe(root)

    expect(run.progress).toEqual([
      { status: 'checking-formats' },
      { status: 'cutting-clips', clipIndex: 0 },
      { status: 'cutting-clips', clipIndex: 1 },
      { status: 'cutting-clips', clipIndex: 2 },
      { status: 'joining-clips' }
    ])
  })

  it('keeps two sources with the same filename apart', async () => {
    const jan = source(join('jan', 'Recording.mp4'))
    const feb = source(join('feb', 'Recording.mp4'))
    const run = start(job([clip(jan, 1, 2), clip(feb, 3, 4)], output()))
    expect(await run.result).toMatchObject({ kind: 'success' })

    expect(calls.map((c) => c.command)).toEqual([
      'ffprobe',
      'ffprobe',
      'ffmpeg',
      'ffmpeg',
      'ffmpeg'
    ])
    expect(calls[0]!.args.at(-1)).toBe(jan)
    expect(calls[1]!.args.at(-1)).toBe(feb)
    expect(calls[2]!.args).toContain(jan)
    expect(calls[2]!.args).not.toContain(feb)
    expect(calls[3]!.args).toContain(feb)
    expect(calls[3]!.args).not.toContain(jan)
  })

  it('writes the cuts to the list in clip order', async () => {
    const a = source('a.mp4')
    let list = ''
    script = async (command, args) => {
      if (command === 'ffmpeg' && args.includes('concat')) {
        list = readFileSync(args[args.indexOf('-i') + 1]!, 'utf8')
      }
      return defaultScript(command, args, undefined)
    }
    const run = start(job([clip(a, 0, 1), clip(a, 2, 3)], output()))
    await run.result
    expect(list).toBe(`file '${calls[1]!.args.at(-1)}'\nfile '${calls[2]!.args.at(-1)}'\n`)
  })

  it('on success renames the partial over the output, deletes the temp folder, and allows Show in Folder', async () => {
    const a = source('a.mp4')
    const out = output()
    writeFileSync(out, 'old')
    let tempDir = ''
    script = async (command, args) => {
      if (command === 'ffmpeg' && tempDir === '') tempDir = dirname(args.at(-1)!)
      return defaultScript(command, args, undefined)
    }
    const run = start(job([clip(a, 0, 1), clip(a, 2, 3)], out))
    expect(await run.result).toEqual({ kind: 'success', outputPath: out })
    expect(readFileSync(out, 'utf8')).toBe('ffmpeg output')
    expect(existsSync(tempDir)).toBe(false)
    expect(partialFiles()).toEqual([])
    expect(exportedPathIsAllowed(out)).toBe(true)
  })

  it('cuts one clip straight to the partial file, with no join and no joining-clips event', async () => {
    const a = source('a.mp4')
    const out = output()
    const run = start(job([clip(a, 0, 1)], out))
    expect(await run.result).toEqual({ kind: 'success', outputPath: out })
    expect(calls.map((c) => c.command)).toEqual(['ffprobe', 'ffmpeg'])
    expect(basename(calls[1]!.args.at(-1)!)).toMatch(/\.rapidsplice-partial\.mp4$/)
    expect(run.progress).toEqual([
      { status: 'checking-formats' },
      { status: 'cutting-clips', clipIndex: 0 }
    ])
    expect(readFileSync(out, 'utf8')).toBe('ffmpeg output')
    expect(existsSync(run.files.tempDir ?? '')).toBe(false)
  })

  it('resolves a mismatch before the temp folder is created', async () => {
    const a = source('a.mp4')
    const b = source('b.mp4')
    script = (_command, args) =>
      exited(0, args.at(-1) === b ? PROBE_JSON.replace('"30/1"', '"60/1"') : PROBE_JSON)
    const before = rapidspliceTempDirs()
    const run = start(job([clip(a, 0, 1), clip(b, 0, 1)], output()))
    const result = await run.result
    expect(result).toMatchObject({
      kind: 'error',
      reason: "Source files use different formats and can't be joined without re-encoding.",
      tempDir: null
    })
    expect(result.kind === 'error' && result.detail).toContain('Frame rate')
    expect(calls.every((c) => c.command === 'ffprobe')).toBe(true)
    expect(run.files.tempDir).toBeNull()
    expect(rapidspliceTempDirs()).toEqual(before)
  })

  it('fails a probe of a single source before cutting', async () => {
    script = () => exited(1, '', 'moov atom not found')
    const run = start(job([clip(source('a.mp4'), 0, 1)], output()))
    expect(await run.result).toEqual({
      kind: 'error',
      reason: "Couldn't read a.mp4.",
      detail: 'moov atom not found',
      tempDir: null
    })
    expect(calls.map((c) => c.command)).toEqual(['ffprobe'])
  })

  it('resolves a failed cut with its step, the stderr tail and the temp folder; no partial is left', async () => {
    const a = source('a.mp4')
    const out = output()
    writeFileSync(out, 'old')
    let cuts = 0
    script = async (command, args) => {
      if (command === 'ffmpeg' && ++cuts === 2) return exited(1, '', '\nbad cut\n')
      return defaultScript(command, args, undefined)
    }
    const run = start(job([clip(a, 0, 1), clip(a, 2, 3), clip(a, 4, 5)], out))
    const result = await run.result
    expect(result).toEqual({
      kind: 'error',
      reason: 'ffmpeg error while cutting clip 2 of 3',
      detail: 'bad cut',
      tempDir: run.files.tempDir
    })
    expect(run.files.tempDir).not.toBeNull()
    expect(existsSync(run.files.tempDir!)).toBe(true)
    expect(calls).toHaveLength(3) // probe, two cuts: the third never starts
    expect(partialFiles()).toEqual([])
    expect(readFileSync(out, 'utf8')).toBe('old')
  })

  it('deletes the partial file a failed single cut wrote, and keeps an existing output', async () => {
    const a = source('a.mp4')
    const out = output()
    writeFileSync(out, 'old')
    script = async (command, args) => {
      if (command === 'ffprobe') return exited(0, PROBE_JSON)
      await writeFile(args.at(-1)!, 'half')
      return exited(1, '', 'Could not write header')
    }
    const run = start(job([clip(a, 0, 1)], out))
    expect(await run.result).toMatchObject({
      reason: 'ffmpeg error while cutting clip 1 of 1',
      detail: 'Could not write header'
    })
    expect(partialFiles()).toEqual([])
    expect(readFileSync(out, 'utf8')).toBe('old')
  })

  it('resolves a failed join, deletes the partial and keeps an existing output and the temp folder', async () => {
    const a = source('a.mp4')
    const out = output()
    writeFileSync(out, 'old')
    script = async (command, args) => {
      if (args.includes('concat')) {
        await writeFile(args.at(-1)!, 'half')
        return exited(1, '', 'Non-monotonous DTS')
      }
      return defaultScript(command, args, undefined)
    }
    const run = start(job([clip(a, 0, 1), clip(a, 2, 3)], out))
    expect(await run.result).toEqual({
      kind: 'error',
      reason: 'ffmpeg error while joining clips',
      detail: 'Non-monotonous DTS',
      tempDir: run.files.tempDir
    })
    expect(existsSync(run.files.tempDir!)).toBe(true)
    expect(partialFiles()).toEqual([])
    expect(readFileSync(out, 'utf8')).toBe('old')
  })

  it.each([
    [
      'failed-to-start',
      { kind: 'failed-to-start', error: new Error('spawn ffmpeg ENOENT') },
      "ffmpeg couldn't be started: spawn ffmpeg ENOENT"
    ],
    [
      'output-error',
      { kind: 'output-error', error: new Error('EPIPE') },
      "ffmpeg's output couldn't be read: EPIPE"
    ],
    ['kill-failed', { kind: 'kill-failed' }, "ffmpeg didn't stop when asked."]
  ] as [string, ProcessOutcome, string][])(
    'gives the detail line for a %s cut',
    async (_name, outcome, detail) => {
      script = (command, args) =>
        command === 'ffmpeg' ? outcome : defaultScript(command, args, undefined)
      const run = start(job([clip(source('a.mp4'), 0, 1)], output()))
      expect(await run.result).toMatchObject({
        kind: 'error',
        reason: 'ffmpeg error while cutting clip 1 of 1',
        detail
      })
    }
  )

  it("resolves Couldn't save… when the rename fails, deleting the partial and keeping the temp folder", async () => {
    const a = source('a.mp4')
    // A folder with something in it can't be renamed over
    const out = output('out.mp4')
    mkdirSync(out)
    writeFileSync(join(out, 'keep'), 'x')
    const run = start(job([clip(a, 0, 1), clip(a, 2, 3)], out))
    const result = await run.result
    expect(result).toMatchObject({
      kind: 'error',
      reason: "Couldn't save out.mp4.",
      tempDir: run.files.tempDir
    })
    expect(result.kind === 'error' && result.detail).toBeTruthy()
    expect(partialFiles()).toEqual([])
    expect(existsSync(run.files.tempDir!)).toBe(true)
  })

  it("resolves Couldn't create a temporary folder. when mkdtemp fails", async () => {
    vi.stubEnv('TMPDIR', path('no-such-dir'))
    vi.stubEnv('TMP', path('no-such-dir'))
    vi.stubEnv('TEMP', path('no-such-dir'))
    try {
      const run = start(job([clip(source('a.mp4'), 0, 1)], output()))
      const result = await run.result
      expect(result).toMatchObject({
        kind: 'error',
        reason: "Couldn't create a temporary folder.",
        tempDir: null
      })
      expect(calls.map((c) => c.command)).toEqual(['ffprobe'])
    } finally {
      vi.unstubAllEnvs()
    }
  })

  describe('cancelling', () => {
    // Runs an export whose `step`th process (0-based) waits for the test.
    // Returns once that process has started.
    async function startHeld(
      clips: NonEmpty<Clip>,
      out: AbsolutePath,
      step: number
    ): Promise<{ run: Run; held: ReturnType<typeof gate> }> {
      const held = gate()
      let n = 0
      script = (command, args, options) =>
        n++ === step ? held.run() : defaultScript(command, args, options)
      const run = start(job(clips, out))
      await held.started
      return { run, held }
    }

    it.each([
      ['a probe', 0, 1],
      ['a cut', 2, 3],
      ['the join', 3, 4]
    ])(
      'during %s resolves cancelled only after done settles, starts nothing after, leaves no files',
      async (_name, step, expectedCalls) => {
        const a = source('a.mp4')
        const out = output()
        writeFileSync(out, 'old')
        const { run, held } = await startHeld([clip(a, 0, 1), clip(a, 2, 3)], out, step)

        let settled = false
        void run.result.then(() => (settled = true))
        run.controller.abort()
        await flush()
        expect(settled).toBe(false)

        held.finish({ kind: 'cancelled' })
        expect(await run.result).toEqual({ kind: 'cancelled' })
        expect(calls).toHaveLength(expectedCalls)
        if (run.files.tempDir !== null) expect(existsSync(run.files.tempDir)).toBe(false)
        expect(partialFiles()).toEqual([])
        expect(readFileSync(out, 'utf8')).toBe('old')
      }
    )

    it('treats any outcome after an abort as a cancel', async () => {
      const a = source('a.mp4')
      const { run, held } = await startHeld([clip(a, 0, 1), clip(a, 2, 3)], output(), 2)
      run.controller.abort()
      held.finish(exited(1, '', 'killed'))
      expect(await run.result).toEqual({ kind: 'cancelled' })
    })

    it('deletes the partial file a cancelled join had started', async () => {
      const a = source('a.mp4')
      const held = gate()
      script = async (command, args, options) => {
        if (args.includes('concat')) {
          await writeFile(args.at(-1)!, 'half')
          return held.run()
        }
        return defaultScript(command, args, options)
      }
      const run = start(job([clip(a, 0, 1), clip(a, 2, 3)], output()))
      await held.started
      expect(partialFiles()).toHaveLength(1)
      run.controller.abort()
      held.finish({ kind: 'cancelled' })
      expect(await run.result).toEqual({ kind: 'cancelled' })
      expect(partialFiles()).toEqual([])
    })

    it('cancels an abort that arrives after the last process but before the rename', async () => {
      const a = source('a.mp4')
      const out = output()
      let run: Run | null = null
      script = async (command, args, options) => {
        const outcome = await defaultScript(command, args, options)
        if (args.includes('concat')) run?.controller.abort()
        return outcome
      }
      run = start(job([clip(a, 0, 1), clip(a, 2, 3)], out))
      expect(await run.result).toEqual({ kind: 'cancelled' })
      expect(existsSync(out)).toBe(false)
      expect(partialFiles()).toEqual([])
      expect(existsSync(run.files.tempDir!)).toBe(false)
    })

    it('starts nothing when aborted before it begins', async () => {
      const controller = new AbortController()
      controller.abort()
      const result = await runExport(job([clip(source('a.mp4'), 0, 1)], output()), {
        signal: controller.signal,
        onProgress: () => {}
      })
      expect(result).toEqual({ kind: 'cancelled' })
      expect(calls).toEqual([])
    })
  })
})

// ─── exportVideo and the module state ─────────────────────────────────────

describe('exportVideo', () => {
  const sender = (id = 1): WebContents => ({ id }) as unknown as WebContents

  function validArgs(): unknown[] {
    return [job([clip(source('a.mp4'), 0, 1), clip(source('a.mp4'), 2, 3)], output())]
  }

  // Starts an export whose `step`th process waits for the test
  async function startHeld(
    step: number,
    from = sender()
  ): Promise<{ result: Promise<ExportResult>; held: ReturnType<typeof gate> }> {
    const held = gate()
    let n = 0
    script = (command, args, options) =>
      n++ === step ? held.run() : defaultScript(command, args, options)
    const result = exportVideo(from, validArgs())
    await held.started
    return { result, held }
  }

  it('runs the export and sends progress to the sender', async () => {
    const from = sender()
    const args = validArgs()
    const result = await exportVideo(from, args)
    expect(result).toEqual({ kind: 'success', outputPath: (args[0] as ExportJob).outputPath })
    expect(sendExportProgress).toHaveBeenCalledWith(from, { status: 'checking-formats' })
    expect(sendExportProgress).toHaveBeenLastCalledWith(from, { status: 'joining-clips' })
  })

  it('rejects invalid arguments', async () => {
    expect(await exportVideo(sender(), [{}])).toEqual({
      kind: 'error',
      reason: 'The export request was invalid.',
      detail: null,
      tempDir: null
    })
    expect(calls).toEqual([])
  })

  it('resolves already running for a second call, and starts nothing', async () => {
    const { result, held } = await startHeld(0)
    expect(await exportVideo(sender(), validArgs())).toEqual({
      kind: 'error',
      reason: 'An export is already running.',
      detail: null,
      tempDir: null
    })
    expect(calls).toHaveLength(1)

    held.finish(exited(0, PROBE_JSON))
    expect((await result).kind).toBe('success')
    // Free again once it has settled
    expect((await exportVideo(sender(), validArgs())).kind).toBe('success')
  })

  it('cancels the running export', async () => {
    const { result, held } = await startHeld(2)
    cancelExport()
    held.finish({ kind: 'cancelled' })
    expect(await result).toEqual({ kind: 'cancelled' })
  })

  it('cancelWindowExport cancels only for the window that started it', async () => {
    const { result, held } = await startHeld(2, sender(1))
    let settled = false
    void result.then(() => (settled = true))

    cancelWindowExport(2)
    await flush()
    held.finish(exited(0))
    await flush()
    // The held cut finished and the export went on
    expect(calls.length).toBeGreaterThan(3)
    await result
    expect(settled).toBe(true)
    expect(await result).toMatchObject({ kind: 'success' })
  })

  it('cancelWindowExport cancels for the window that started it', async () => {
    const { result, held } = await startHeld(2, sender(1))
    cancelWindowExport(1)
    held.finish({ kind: 'cancelled' })
    expect(await result).toEqual({ kind: 'cancelled' })
  })

  it('after closeExports, aborts the running export and starts no other', async () => {
    const { result, held } = await startHeld(2)
    closeExports()
    held.finish({ kind: 'cancelled' })
    expect(await result).toEqual({ kind: 'cancelled' })
    const count = calls.length
    expect(await exportVideo(sender(), validArgs())).toEqual({ kind: 'cancelled' })
    expect(calls).toHaveLength(count)
  })

  it("deleteExportFilesSync deletes the running export's temp folder and partial file", async () => {
    // Held in the join, after it has written part of the partial file
    const held = gate()
    let tempDir = ''
    script = async (command, args, options) => {
      if (command === 'ffmpeg' && tempDir === '') tempDir = dirname(args.at(-1)!)
      if (args.includes('concat')) {
        await writeFile(args.at(-1)!, 'half')
        return held.run()
      }
      return defaultScript(command, args, options)
    }
    const result = exportVideo(sender(), validArgs())
    await held.started
    made.push(tempDir)
    expect(existsSync(tempDir)).toBe(true)
    expect(partialFiles()).toHaveLength(1)

    closeExports()
    deleteExportFilesSync()
    expect(existsSync(tempDir)).toBe(false)
    expect(partialFiles()).toEqual([])

    held.finish({ kind: 'cancelled' })
    expect(await result).toEqual({ kind: 'cancelled' })
  })

  it('deleteExportFilesSync does nothing with no export running', () => {
    expect(() => deleteExportFilesSync()).not.toThrow()
  })
})
