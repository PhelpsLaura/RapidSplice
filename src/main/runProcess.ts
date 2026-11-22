import { spawn, spawnSync } from 'child_process'
import { join } from 'path'

// Only the tail of stderr is ever shown (in the export error box), and a long
// export writes a lot of progress lines, so keep at most this many UTF-16 code
// units of it
export const STDERR_TAIL_CHARS = 65_536

// stdout is kept whole (a thumbnail JPEG, ffprobe JSON), so a process that
// writes more than this is killed rather than allowed to fill main's memory
export const STDOUT_MAX_BYTES = 16 * 1024 * 1024

// How long after `exit` to wait for `close`. It only takes longer when
// something the process started is still holding the pipes open.
export const CLOSE_GRACE_MS = 1_000

// How long after a kill to wait for `exit` before giving up with `kill-failed`
export const KILL_DEADLINE_MS = 5_000

// How long taskkill itself may run on Windows
export const TASKKILL_TIMEOUT_MS = 2_000

const IS_WINDOWS = process.platform === 'win32'

// Called by full path so a `taskkill` earlier on PATH can't stand in for it
const TASKKILL = join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'taskkill.exe')

// How a process ended. `done` resolves with one of these and never rejects:
// a missing binary or a non-zero exit is an expected result, not an exception.
export type ProcessOutcome =
  | {
      kind: 'exited'
      code: number | null
      signal: NodeJS.Signals | null
      stdout: Buffer
      stderr: string
    }
  | { kind: 'failed-to-start'; error: NodeJS.ErrnoException } // e.g. ENOENT when the binary isn't on PATH
  | { kind: 'output-too-large' } // stdout passed STDOUT_MAX_BYTES; the tree was killed
  | { kind: 'output-error'; error: Error } // reading stdout or stderr failed; the tree was killed
  | { kind: 'timed-out' } // ran past options.timeoutMs; the tree was killed
  | { kind: 'cancelled' } // kill() was called or options.signal aborted; the tree was killed
  | { kind: 'kill-failed' } // killed, but still hadn't exited KILL_DEADLINE_MS later

// The outcomes a stop settles with
type StopOutcome = Extract<
  ProcessOutcome,
  { kind: 'output-too-large' | 'output-error' | 'timed-out' | 'cancelled' }
>

export interface RunOptions {
  timeoutMs?: number
  signal?: AbortSignal
}

// `kill()` stops the process and everything it started, and `done` resolves
// `cancelled`. It does nothing once `done` has settled.
export interface RunningProcess {
  done: Promise<ProcessOutcome>
  kill: () => void
}

// Kills every process tree that hasn't exited yet, synchronously
type SyncKill = () => void

const running = new Set<SyncKill>()

// Kills every running process and everything it started. Called on quit: a
// child outlives its parent on macOS and Linux, so without this an export
// would keep running after the app has gone.
export function killAllProcesses(): void {
  for (const killNow of running) killNow()
  running.clear()
}

// For tests: how many processes haven't exited yet
export function runningProcessCount(): number {
  return running.size
}

// On macOS and Linux the child leads its own process group (`detached`), so
// one signal to the group reaches everything it started, including
// grandchildren whose parent has already died
function killGroup(pid: number): void {
  try {
    process.kill(-pid, 'SIGKILL')
  } catch {
    // ESRCH: the group is already gone
  }
}

// On Windows, /T ends the process and everything it started. It finds them
// through their parent's pid, so it must run while the process is alive.
function taskkill(pid: number, fallback: () => void): void {
  try {
    const killer = spawn(TASKKILL, ['/PID', String(pid), '/T', '/F'], {
      shell: false,
      windowsHide: true,
      stdio: 'ignore',
      timeout: TASKKILL_TIMEOUT_MS,
      killSignal: 'SIGKILL'
    })
    killer.on('error', fallback)
    killer.on('exit', fallback)
  } catch {
    fallback()
  }
}

function taskkillSync(pid: number): void {
  spawnSync(TASKKILL, ['/PID', String(pid), '/T', '/F'], {
    shell: false,
    windowsHide: true,
    stdio: 'ignore',
    timeout: TASKKILL_TIMEOUT_MS
  })
}

// Runs `command` with `args` passed straight to the process, never through a
// shell, so arguments with spaces or quotes need no escaping. Never throws.
export function runProcess(
  command: string,
  args: readonly string[],
  options: RunOptions = {}
): RunningProcess {
  let spawned
  try {
    spawned = spawn(command, args, {
      shell: false,
      windowsHide: true,
      // Its own process group, so it can be killed with everything it starts.
      // On Windows this would open a console instead; taskkill /T is used there.
      detached: !IS_WINDOWS,
      stdio: ['ignore', 'pipe', 'pipe']
    })
  } catch (e) {
    // spawn throws synchronously on invalid arguments, e.g. a NUL byte
    const error: NodeJS.ErrnoException = e instanceof Error ? e : new Error(String(e))
    return { done: Promise.resolve({ kind: 'failed-to-start', error }), kill: () => {} }
  }

  // A const, so the closures below see it as narrowed
  const child = spawned
  const { signal, timeoutMs } = options
  const stdoutChunks: Buffer[] = []
  let stdoutBytes = 0
  let stderr = ''
  let exit: { code: number | null; signal: NodeJS.Signals | null } | null = null
  let stopping: StopOutcome | null = null
  let settled = false
  let timeoutTimer: NodeJS.Timeout | undefined
  let closeGraceTimer: NodeJS.Timeout | undefined
  let killDeadlineTimer: NodeJS.Timeout | undefined
  let resolveDone: (outcome: ProcessOutcome) => void = () => {}
  const done = new Promise<ProcessOutcome>((resolve) => (resolveDone = resolve))

  // A process that has exited might share its pid with an unrelated one by
  // now. A process group can't be reused while any member is alive, so the
  // group kill stays safe; taskkill by pid doesn't, so it's skipped.
  const killTree = (): void => {
    const pid = child.pid
    if (pid === undefined) return
    if (!IS_WINDOWS) killGroup(pid)
    else if (exit === null) taskkill(pid, () => child.kill('SIGKILL'))
  }

  // The quit sweep's stop: the same as stop() but synchronous, since
  // nothing asynchronous runs once the app is quitting
  const killTreeSync: SyncKill = () => {
    const pid = child.pid
    if (pid === undefined || exit !== null) return
    if (IS_WINDOWS) taskkillSync(pid)
    else killGroup(pid)
    if (settled || stopping !== null) return
    stopping = { kind: 'cancelled' }
    stdoutChunks.length = 0
    startKillDeadline()
  }

  const destroyPipes = (): void => {
    child.stdout.destroy()
    child.stderr.destroy()
  }

  // Leaves the registry only once the process has exited, so one that ended
  // `kill-failed` is still killed on quit
  const leaveRegistryIfGone = (): void => {
    if (exit !== null || child.pid === undefined) running.delete(killTreeSync)
  }

  const onAbort = (): void => stop({ kind: 'cancelled' })

  const settle = (outcome: ProcessOutcome): void => {
    if (settled) return
    settled = true
    clearTimeout(timeoutTimer)
    clearTimeout(closeGraceTimer)
    clearTimeout(killDeadlineTimer)
    signal?.removeEventListener('abort', onAbort)
    leaveRegistryIfGone()
    resolveDone(outcome)
  }

  // What `done` resolves with once the process is gone
  const finalOutcome = (): ProcessOutcome =>
    stopping ?? {
      kind: 'exited',
      code: exit?.code ?? null,
      signal: exit?.signal ?? null,
      stdout: Buffer.concat(stdoutChunks),
      stderr: stderr.slice(-STDERR_TAIL_CHARS)
    }

  // A process stuck in an uninterruptible system call can't be killed until
  // the call returns; settle anyway rather than leave `done` pending
  const startKillDeadline = (): void => {
    killDeadlineTimer = setTimeout(() => {
      destroyPipes()
      settle(exit === null ? { kind: 'kill-failed' } : finalOutcome())
    }, KILL_DEADLINE_MS)
  }

  // Every way of stopping a process comes through here; the first reason wins.
  // `done` settles once the process has exited, so a caller that deletes
  // files after it never deletes one the process still has open.
  const stop = (outcome: StopOutcome): void => {
    if (settled || stopping !== null) return
    stopping = outcome
    stdoutChunks.length = 0
    clearTimeout(timeoutTimer)
    killTree()
    if (exit !== null) {
      // Stopped during the close grace: the process is gone, and the kill
      // above took whatever was still holding the pipes
      destroyPipes()
      settle(outcome)
      return
    }
    startKillDeadline()
  }

  running.add(killTreeSync)

  child.stdout.on('data', (chunk: Buffer) => {
    if (settled || stopping !== null) return
    stdoutBytes += chunk.length
    if (stdoutBytes > STDOUT_MAX_BYTES) {
      stop({ kind: 'output-too-large' })
      return
    }
    stdoutChunks.push(chunk)
  })
  // setEncoding decodes with a StringDecoder, so a multi-byte character split
  // across two chunks comes through whole
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', (chunk: string) => {
    stderr += chunk
    // Trim only once it reaches twice the cap, so a long export doesn't copy
    // 64K of text on every progress line
    if (stderr.length > STDERR_TAIL_CHARS * 2) stderr = stderr.slice(-STDERR_TAIL_CHARS)
  })

  // Without these, a pipe error is an uncaught exception that crashes main.
  // The output can no longer be trusted, so stop the process and report it.
  const onStreamError = (error: Error): void => stop({ kind: 'output-error', error })
  child.stdout.on('error', onStreamError)
  child.stderr.on('error', onStreamError)

  child.on('error', (err) => {
    // `error` also fires later if a kill fails, while the process still
    // runs; only a missing pid means it never started
    if (child.pid !== undefined) return
    const error: NodeJS.ErrnoException = err
    settle({ kind: 'failed-to-start', error })
  })
  child.on('exit', (code, exitSignal) => {
    exit = { code, signal: exitSignal }
    clearTimeout(timeoutTimer)
    clearTimeout(killDeadlineTimer)
    leaveRegistryIfGone()
    if (settled) return // it ended `kill-failed`; the pipes are already destroyed
    // `close` waits for the pipes, which anything the process started may
    // still hold. Past the grace, kill that and settle with what we have.
    closeGraceTimer = setTimeout(() => {
      killTree()
      destroyPipes()
      settle(finalOutcome())
    }, CLOSE_GRACE_MS)
  })
  // `close`, not `exit`: it fires after stdout and stderr have ended, so no
  // output is lost
  child.on('close', (code, closeSignal) => {
    exit ??= { code, signal: closeSignal }
    leaveRegistryIfGone()
    settle(finalOutcome())
  })

  if (timeoutMs !== undefined) {
    timeoutTimer = setTimeout(() => stop({ kind: 'timed-out' }), timeoutMs)
  }
  if (signal?.aborted) stop({ kind: 'cancelled' })
  else signal?.addEventListener('abort', onAbort, { once: true })

  return { done, kill: () => stop({ kind: 'cancelled' }) }
}
