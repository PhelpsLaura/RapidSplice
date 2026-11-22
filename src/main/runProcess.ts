import { spawn, type ChildProcess } from 'child_process'

// Only the tail of stderr is ever shown (in the export error box), and a long
// export writes a lot of progress lines, so keep at most this many UTF-16 code
// units of it
export const STDERR_TAIL_CHARS = 65_536

// stdout is kept whole (a thumbnail JPEG, ffprobe JSON), so a process that
// writes more than this is killed rather than allowed to fill main's memory
export const STDOUT_MAX_BYTES = 16 * 1024 * 1024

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
  | { kind: 'output-too-large' } // stdout passed STDOUT_MAX_BYTES; the child was killed
  | { kind: 'output-error'; error: Error } // reading stdout or stderr failed; the child was killed

// `child` is there so a caller can kill() it; it is null only when spawn threw
export interface RunningProcess {
  child: ChildProcess | null
  done: Promise<ProcessOutcome>
}

// Runs `command` with `args` passed straight to the process, never through a
// shell, so arguments with spaces or quotes need no escaping. Never throws.
export function runProcess(command: string, args: readonly string[]): RunningProcess {
  let child
  try {
    child = spawn(command, args, {
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    })
  } catch (e) {
    // spawn throws synchronously on invalid arguments, e.g. a NUL byte
    const error: NodeJS.ErrnoException = e instanceof Error ? e : new Error(String(e))
    return { child: null, done: Promise.resolve({ kind: 'failed-to-start', error }) }
  }

  const stdoutChunks: Buffer[] = []
  let stdoutBytes = 0
  let stderr = ''

  const done = new Promise<ProcessOutcome>((resolve) => {
    // A failed start emits both `error` and `close`; the first one wins
    let settled = false
    const settle = (outcome: ProcessOutcome): void => {
      if (settled) return
      settled = true
      resolve(outcome)
    }

    child.stdout.on('data', (chunk: Buffer) => {
      if (settled) return
      stdoutBytes += chunk.length
      if (stdoutBytes > STDOUT_MAX_BYTES) {
        // Settle now rather than on `close`, which never comes if the child
        // ignores the kill
        stdoutChunks.length = 0
        // SIGKILL: a runaway process may ignore SIGTERM, and nothing waits on
        // it after this to send a second signal
        child.kill('SIGKILL')
        settle({ kind: 'output-too-large' })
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
    // The output can no longer be trusted, so stop the child and report it.
    const onStreamError = (error: Error): void => {
      if (settled) return
      stdoutChunks.length = 0
      child.kill('SIGKILL')
      settle({ kind: 'output-error', error })
    }
    child.stdout.on('error', onStreamError)
    child.stderr.on('error', onStreamError)

    child.on('error', (err) => {
      // `error` also fires later if kill() fails, while the process still
      // runs; only a missing pid means it never started
      if (child.pid !== undefined) return
      const error: NodeJS.ErrnoException = err
      settle({ kind: 'failed-to-start', error })
    })
    // `close`, not `exit`: it fires after stdout and stderr have ended, so no
    // output is lost
    child.on('close', (code, signal) => {
      settle({
        kind: 'exited',
        code,
        signal,
        stdout: Buffer.concat(stdoutChunks),
        stderr: stderr.slice(-STDERR_TAIL_CHARS)
      })
    })
  })

  return { child, done }
}
