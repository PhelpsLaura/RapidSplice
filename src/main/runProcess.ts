import { spawn, spawnSync } from 'child_process'
import { join } from 'path'
import { assertNever } from '../shared/assertNever'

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

// How a process ended. `done` resolves with one of these, including for a
// missing binary or a non-zero exit.
// The stop outcomes kill the tree if the process is still running.
export type ProcessOutcome =
  | {
      kind: 'exited'
      code: number | null
      signal: NodeJS.Signals | null
      stdout: Buffer
      stderr: string
    }
  | { kind: 'failed-to-start'; error: NodeJS.ErrnoException } // e.g. ENOENT when the binary isn't on PATH
  | { kind: 'output-too-large' } // stdout passed STDOUT_MAX_BYTES
  | { kind: 'output-error'; error: Error } // reading stdout or stderr failed
  | { kind: 'timed-out' } // ran past options.timeoutMs
  | { kind: 'cancelled' } // kill() was called or options.signal aborted
  | { kind: 'kill-failed' } // killed, but still hadn't exited KILL_DEADLINE_MS later

// Whether the process exited with code 0
export function succeeded(
  outcome: ProcessOutcome
): outcome is Extract<ProcessOutcome, { kind: 'exited' }> {
  return outcome.kind === 'exited' && outcome.code === 0
}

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

// Where a started process is in its life. Each status has at most one timer:
// the timeout while running, the kill deadline while stopping and the close
// grace while draining.
type ProcessStatus =
  | { status: 'running' }
  | { status: 'stopping'; outcome: StopOutcome } // killed; waiting for `exit`
  // Exited; waiting for `close`. `outcome` is null when it ended on its own.
  | { status: 'draining'; outcome: StopOutcome | null }
  | { status: 'settled' } // `done` has resolved; the process may still run (`kill-failed`)

// Kills one process tree synchronously, for the quit sweep
type SyncKill = () => void

// Every process that has started and not yet exited, so nothing in it can
// belong to another process by now
const running = new Set<SyncKill>()

// Kills every running process and everything it started, as far as it can.
// Called on quit, since a child outlives its parent on macOS and Linux. A
// process leaves the registry when it exits, so a later call retries a kill
// that didn't work.
export function killAllProcesses(): void {
  for (const killNow of running) killNow()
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

// Ends the process `pid` and everything it started (/T), forcibly (/F)
function taskkillArgs(pid: number): string[] {
  return ['/PID', String(pid), '/T', '/F']
}

// The options both taskkill calls use
const TASKKILL_OPTIONS = {
  shell: false,
  windowsHide: true,
  stdio: 'ignore',
  timeout: TASKKILL_TIMEOUT_MS
} as const

// On Windows, /T ends the process and everything it started. It finds them
// through their parent's pid, so it must run while the process is alive.
// `fallback` runs at most once, and only if taskkill may not have worked.
function taskkill(pid: number, fallback: () => void): void {
  let fellBack = false
  const fallBackOnce = (): void => {
    if (fellBack) return
    fellBack = true
    fallback()
  }
  try {
    const killer = spawn(TASKKILL, taskkillArgs(pid), {
      ...TASKKILL_OPTIONS,
      killSignal: 'SIGKILL'
    })
    // `error` can be followed by `exit`, hence the once
    killer.on('error', fallBackOnce)
    // 0 means the whole tree is gone. Anything else, including null when its
    // own timeout killed it, means part of it may still run.
    killer.on('exit', (code) => {
      if (code !== 0) fallBackOnce()
    })
  } catch {
    fallBackOnce()
  }
}

function taskkillSync(pid: number): void {
  spawnSync(TASKKILL, taskkillArgs(pid), TASKKILL_OPTIONS)
}

// `args` go straight to the process (shell: false), so arguments with spaces
// or quotes need no escaping.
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
      // On Windows detached opens a console, so taskkill /T is used there.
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

  // No pid means it never started (e.g. ENOENT); `error` follows
  if (child.pid === undefined) {
    const done = new Promise<ProcessOutcome>((resolve) => {
      child.once('error', (error: NodeJS.ErrnoException) => {
        resolve({ kind: 'failed-to-start', error })
      })
    })
    return { done, kill: () => {} }
  }

  const pid = child.pid
  const { signal, timeoutMs } = options
  const stdoutChunks: Buffer[] = []
  let stdoutBytes = 0
  let stderr = ''
  let exit: { code: number | null; signal: NodeJS.Signals | null } | null = null
  let current: ProcessStatus = { status: 'running' }
  let statusTimer: NodeJS.Timeout | null = null
  let resolveDone: (outcome: ProcessOutcome) => void = () => {}
  const done = new Promise<ProcessOutcome>((resolve) => (resolveDone = resolve))

  // Every status change comes through here, so no timer outlives its status
  const enter = (next: ProcessStatus, timer?: { ms: number; then: () => void }): void => {
    if (statusTimer !== null) clearTimeout(statusTimer)
    statusTimer = timer === undefined ? null : setTimeout(timer.then, timer.ms)
    current = next
  }

  // Only while running: once the process has exited, its pid or group may
  // belong to an unrelated process
  const killTree = (): void => {
    if (IS_WINDOWS) taskkill(pid, () => child.kill('SIGKILL'))
    else killGroup(pid)
  }

  const killTreeSync = (): void => {
    if (IS_WINDOWS) taskkillSync(pid)
    else killGroup(pid)
  }

  const destroyPipes = (): void => {
    child.stdout.destroy()
    child.stderr.destroy()
  }

  const onAbort = (): void => stop({ kind: 'cancelled' })

  const settle = (outcome: ProcessOutcome): void => {
    enter({ status: 'settled' })
    signal?.removeEventListener('abort', onAbort)
    resolveDone(outcome)
  }

  const exitedOutcome = (): ProcessOutcome => ({
    kind: 'exited',
    code: exit?.code ?? null,
    signal: exit?.signal ?? null,
    stdout: Buffer.concat(stdoutChunks),
    stderr: stderr.slice(-STDERR_TAIL_CHARS)
  })

  // Every way of stopping a process comes through here; the first reason wins.
  // `done` settles once the process has exited, so a caller that deletes
  // files after it never deletes one the process still has open.
  const stop = (outcome: StopOutcome, kill: () => void = killTree): void => {
    switch (current.status) {
      case 'running':
        stdoutChunks.length = 0
        kill()
        // A process stuck in an uninterruptible system call can't be killed
        // until the call returns; settle anyway rather than leave `done` pending
        enter(
          { status: 'stopping', outcome },
          {
            ms: KILL_DEADLINE_MS,
            then: () => {
              destroyPipes()
              settle({ kind: 'kill-failed' })
            }
          }
        )
        return
      case 'draining':
        // Already exited, so there's nothing to kill. Anything it started
        // that still holds the pipes is left running.
        if (current.outcome !== null) return
        destroyPipes()
        settle(outcome)
        return
      case 'stopping':
      case 'settled':
        return
      default:
        return assertNever(current)
    }
  }

  // The quit sweep. A registered process hasn't exited, so the kill is safe.
  const killNow: SyncKill = () => {
    if (current.status === 'running') stop({ kind: 'cancelled' }, killTreeSync)
    else killTreeSync() // stopping, or settled as `kill-failed`: try again
  }
  running.add(killNow)

  child.stdout.on('data', (chunk: Buffer) => {
    const collecting =
      current.status === 'running' || (current.status === 'draining' && current.outcome === null)
    if (!collecting) return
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

  // Once started, `error` only means a kill failed. The kill deadline covers
  // that; the listener stops it being thrown as uncaught.
  child.on('error', () => {})

  child.on('exit', (code, exitSignal) => {
    exit = { code, signal: exitSignal }
    running.delete(killNow)
    if (current.status !== 'running' && current.status !== 'stopping') return // settled: `kill-failed`
    // `close` waits for the pipes, which anything the process started may
    // still hold. Past the grace, settle with what we have.
    const outcome = current.status === 'stopping' ? current.outcome : null
    enter(
      { status: 'draining', outcome },
      {
        ms: CLOSE_GRACE_MS,
        then: () => {
          destroyPipes()
          settle(outcome ?? exitedOutcome())
        }
      }
    )
  })
  // `close`, not `exit`: it fires after stdout and stderr have ended, so no
  // output is lost
  child.on('close', (code, closeSignal) => {
    exit ??= { code, signal: closeSignal }
    running.delete(killNow)
    if (current.status === 'settled') return
    const outcome = current.status === 'running' ? null : current.outcome
    settle(outcome ?? exitedOutcome())
  })

  if (timeoutMs !== undefined) {
    enter({ status: 'running' }, { ms: timeoutMs, then: () => stop({ kind: 'timed-out' }) })
  }
  if (signal?.aborted) stop({ kind: 'cancelled' })
  else signal?.addEventListener('abort', onAbort, { once: true })

  return { done, kill: () => stop({ kind: 'cancelled' }) }
}
