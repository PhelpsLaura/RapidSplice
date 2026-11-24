// @vitest-environment node
import { spawn, type ChildProcess } from 'child_process'
import { mkdtempSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  CLOSE_GRACE_MS,
  KILL_DEADLINE_MS,
  STDERR_TAIL_CHARS,
  STDOUT_MAX_BYTES,
  killAllProcesses,
  runProcess,
  runningProcessCount,
  type ProcessOutcome,
  type RunOptions
} from '../../src/main/runProcess'

// The real spawn, wrapped so tests can reach the ChildProcess that
// runProcess keeps to itself
vi.mock('child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('child_process')>()
  return { ...actual, spawn: vi.fn(actual.spawn) }
})

// The tests spawn the Node binary running Vitest, so they don't depend on
// ffmpeg being installed
function node(
  script: string,
  args: string[] = [],
  options?: RunOptions
): ReturnType<typeof runProcess> {
  return runProcess(process.execPath, ['-e', script, ...args], options)
}

// The child process behind the last runProcess call
function lastChild(): ChildProcess {
  const result = vi.mocked(spawn).mock.results.at(-1)
  if (result?.type !== 'return') throw new Error('spawn was not called')
  return result.value
}

function expectExited(outcome: ProcessOutcome): Extract<ProcessOutcome, { kind: 'exited' }> {
  if (outcome.kind !== 'exited') throw new Error(`expected exited, got ${outcome.kind}`)
  return outcome
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function waitFor(condition: () => boolean, ms = 3_000): Promise<void> {
  const deadline = Date.now() + ms
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('timed out waiting')
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

// A script that starts a grandchild sharing its stdout and stderr, writes the
// grandchild's pid to the file named by its first argument, then runs `rest`
function withGrandchild(rest: string, spawnOptions = "{ stdio: 'inherit' }"): string {
  return `
    const { spawn } = require('child_process')
    const gc = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], ${spawnOptions})
    require('fs').writeFileSync(process.argv[1], String(gc.pid))
    ${rest}
  `
}

let dir: string
let pidFile: string
// Processes a test expects to outlive it; killed in afterEach
const leftovers: number[] = []

async function grandchildPid(): Promise<number> {
  let pid = NaN
  await waitFor(() => {
    try {
      pid = Number(readFileSync(pidFile, 'utf8'))
    } catch {
      return false
    }
    return pid > 0
  })
  return pid
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'sfe-run-process-'))
  pidFile = join(dir, 'grandchild.pid')
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  for (const pid of leftovers.splice(0)) {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {
      // already gone
    }
  }
  rmSync(dir, { recursive: true, force: true })
  expect(runningProcessCount()).toBe(0)
})

describe('runProcess', () => {
  it('collects stdout as a Buffer, including bytes that are not valid UTF-8', async () => {
    const outcome = expectExited(
      await node('process.stdout.write(Buffer.from([0xff, 0xd8, 0x00, 0x41]))').done
    )
    expect(outcome.code).toBe(0)
    expect(Buffer.isBuffer(outcome.stdout)).toBe(true)
    expect([...outcome.stdout]).toEqual([0xff, 0xd8, 0x00, 0x41])
  })

  it('collects stderr', async () => {
    const outcome = expectExited(await node('process.stderr.write("oops é")').done)
    expect(outcome.stderr).toBe('oops é')
  })

  it('reports a non-zero exit code', async () => {
    const outcome = expectExited(await node('process.exitCode = 3').done)
    expect(outcome.code).toBe(3)
    expect(outcome.signal).toBeNull()
  })

  it('resolves with failed-to-start and ENOENT for a missing command', async () => {
    const outcome = await runProcess('sfe-no-such-command', []).done
    expect(outcome.kind).toBe('failed-to-start')
    if (outcome.kind === 'failed-to-start') expect(outcome.error.code).toBe('ENOENT')
  })

  it('passes an argument with spaces and quotes to the child unchanged', async () => {
    const arg = `a b "c" 'd' $HOME; e`
    const outcome = expectExited(await node('process.stdout.write(process.argv[1])', [arg]).done)
    expect(outcome.stdout.toString('utf8')).toBe(arg)
  })

  it('resolves with failed-to-start for an argument with a NUL byte, and kill() does nothing', async () => {
    const running = node('', ['a\0b'])
    running.kill()
    const outcome = await running.done
    expect(outcome.kind).toBe('failed-to-start')
  })

  it('resolves with failed-to-start and an Error when spawn throws a non-Error', async () => {
    vi.mocked(spawn).mockImplementationOnce(() => {
      throw 'spawn broke'
    })
    const outcome = await node('').done
    if (outcome.kind !== 'failed-to-start')
      throw new Error(`expected failed-to-start, got ${outcome.kind}`)
    expect(outcome.error).toBeInstanceOf(Error)
    expect(outcome.error.message).toBe('spawn broke')
  })

  // Node emits `exit` before `close`; this guards the other order
  it('settles with the code from close when close comes without exit', async () => {
    const running = node('setTimeout(() => {}, 60_000)')
    const child = lastChild()
    child.emit('close', 3, null)
    const outcome = expectExited(await running.done)
    expect(outcome.code).toBe(3)
    expect(outcome.signal).toBeNull()
    expect(runningProcessCount()).toBe(0)
    child.kill('SIGKILL')
  })

  it('keeps only the last STDERR_TAIL_CHARS code units of stderr', async () => {
    // Ends on its own rather than with process.exit(), which can drop the end
    // of output still being written to the pipe
    const script = `
      process.stderr.write('x'.repeat(${STDERR_TAIL_CHARS * 2}))
      process.stderr.write('THE END')
    `
    const outcome = expectExited(await node(script).done)
    expect(outcome.stderr).toHaveLength(STDERR_TAIL_CHARS)
    expect(outcome.stderr.endsWith('THE END')).toBe(true)
  })

  it('keeps stdout of exactly STDOUT_MAX_BYTES', async () => {
    const outcome = expectExited(
      await node(`process.stdout.write(Buffer.alloc(${STDOUT_MAX_BYTES}))`).done
    )
    expect(outcome.stdout).toHaveLength(STDOUT_MAX_BYTES)
  })

  it('kills the child and resolves output-too-large when stdout passes STDOUT_MAX_BYTES', async () => {
    // Keeps writing until killed, so the test fails by timing out if it isn't
    const script = `
      const chunk = Buffer.alloc(1024 * 1024)
      const write = () => process.stdout.write(chunk, write)
      write()
    `
    const running = node(script)
    expect(await running.done).toEqual({ kind: 'output-too-large' })
    expect(lastChild().signalCode).toBe('SIGKILL')
  })

  it('kills the child and resolves output-error when a pipe emits an error', async () => {
    const running = node('setTimeout(() => {}, 60_000)')
    const error = new Error('read failed')
    lastChild().stderr?.emit('error', error)
    expect(await running.done).toEqual({ kind: 'output-error', error })
    expect(lastChild().signalCode).toBe('SIGKILL')
  })
})

describe('stopping a process', () => {
  it('kill() resolves cancelled, only once the child has exited', async () => {
    const running = node('setTimeout(() => {}, 60_000)')
    running.kill()
    expect(await running.done).toEqual({ kind: 'cancelled' })
    expect(lastChild().signalCode).toBe('SIGKILL')
  })

  it('kill() after done has settled changes nothing', async () => {
    const running = node('process.stdout.write("hi")')
    const outcome = await running.done
    running.kill()
    expect(await running.done).toBe(outcome)
    expect(expectExited(outcome).code).toBe(0)
  })

  it('resolves timed-out and kills the child after timeoutMs', async () => {
    const running = node('setTimeout(() => {}, 60_000)', [], { timeoutMs: 200 })
    expect(await running.done).toEqual({ kind: 'timed-out' })
    expect(lastChild().signalCode).toBe('SIGKILL')
  })

  it("doesn't time out a child that finishes first", async () => {
    const outcome = await node('process.stdout.write("hi")', [], { timeoutMs: 5_000 }).done
    expect(expectExited(outcome).stdout.toString()).toBe('hi')
  })

  it('kills a grandchild holding the pipes on timeout', async () => {
    const running = node(withGrandchild('setTimeout(() => {}, 60_000)'), [pidFile], {
      timeoutMs: 500
    })
    const pid = await grandchildPid()
    leftovers.push(pid)
    expect(await running.done).toEqual({ kind: 'timed-out' })
    await waitFor(() => !isAlive(pid))
  })

  it('kills a grandchild holding the pipes on kill()', async () => {
    const running = node(withGrandchild('setTimeout(() => {}, 60_000)'), [pidFile])
    const pid = await grandchildPid()
    leftovers.push(pid)
    running.kill()
    expect(await running.done).toEqual({ kind: 'cancelled' })
    await waitFor(() => !isAlive(pid))
  })

  // Accepted limit: nothing is killed once the child has exited, since its
  // pid or group may belong to an unrelated process by then
  it('settles within the close grace when the child exits but a grandchild holds the pipes, leaving the grandchild', async () => {
    const running = node(withGrandchild('gc.unref()'), [pidFile])
    const pid = await grandchildPid()
    leftovers.push(pid)
    await waitFor(() => lastChild().exitCode !== null)
    expect(runningProcessCount()).toBe(0)
    const exited = Date.now()
    expect(expectExited(await running.done).code).toBe(0)
    expect(Date.now() - exited).toBeLessThan(CLOSE_GRACE_MS + 1_000)
    expect(isAlive(pid)).toBe(true)
  })

  it('kill() during the close grace settles cancelled at once', async () => {
    const running = node(withGrandchild('gc.unref()'), [pidFile])
    leftovers.push(await grandchildPid())
    await waitFor(() => lastChild().exitCode !== null)
    const killed = Date.now()
    running.kill()
    expect(await running.done).toEqual({ kind: 'cancelled' })
    expect(Date.now() - killed).toBeLessThan(CLOSE_GRACE_MS / 2)
  })

  // The grandchild leaves the process group, so the kill doesn't reach it and
  // it holds the pipes open through the close grace
  it.skipIf(process.platform === 'win32')(
    'keeps the first reason, and ignores more output, while draining after a kill',
    async () => {
      const script = withGrandchild(
        'gc.unref(); setTimeout(() => {}, 60_000)',
        "{ stdio: 'inherit', detached: true }"
      )
      const running = node(script, [pidFile])
      leftovers.push(await grandchildPid())
      const child = lastChild()
      running.kill()
      await waitFor(() => child.signalCode !== null)
      child.stdout?.emit('data', Buffer.alloc(STDOUT_MAX_BYTES + 1))
      child.stderr?.emit('error', new Error('read failed'))
      expect(await running.done).toEqual({ kind: 'cancelled' })
    }
  )

  it('keeps the first reason when a second one comes while stopping', async () => {
    const running = node('setTimeout(() => {}, 60_000)', [], { timeoutMs: 1 })
    running.kill()
    lastChild().stderr?.emit('error', new Error('read failed'))
    expect(await running.done).toEqual({ kind: 'cancelled' })
  })

  // On Windows taskkill /T reaches a detached grandchild too, so there's
  // nothing for it to escape
  it.skipIf(process.platform === 'win32')(
    'still settles when a grandchild escapes the process group',
    async () => {
      const script = withGrandchild(
        'gc.unref(); setTimeout(() => {}, 60_000)',
        "{ stdio: 'inherit', detached: true }"
      )
      const running = node(script, [pidFile], { timeoutMs: 300 })
      const pid = await grandchildPid()
      leftovers.push(pid)
      expect(await running.done).toEqual({ kind: 'timed-out' })
      expect(isAlive(pid)).toBe(true)
    }
  )

  it('resolves cancelled when the signal aborts, and removes its listener', async () => {
    const controller = new AbortController()
    const removeListener = vi.spyOn(controller.signal, 'removeEventListener')
    const running = node('setTimeout(() => {}, 60_000)', [], { signal: controller.signal })
    controller.abort()
    expect(await running.done).toEqual({ kind: 'cancelled' })
    expect(removeListener).toHaveBeenCalledWith('abort', expect.any(Function))
  })

  it('resolves cancelled for a signal that has already aborted', async () => {
    const running = node('setTimeout(() => {}, 60_000)', [], { signal: AbortSignal.abort() })
    expect(await running.done).toEqual({ kind: 'cancelled' })
  })

  it('removes the abort listener when the child exits normally', async () => {
    const controller = new AbortController()
    const removeListener = vi.spyOn(controller.signal, 'removeEventListener')
    await node('', [], { signal: controller.signal }).done
    expect(removeListener).toHaveBeenCalledWith('abort', expect.any(Function))
  })

  it('killAllProcesses() stops every running process', async () => {
    const first = node('setTimeout(() => {}, 60_000)')
    const second = node('setTimeout(() => {}, 60_000)')
    expect(runningProcessCount()).toBe(2)
    killAllProcesses()
    expect(await first.done).toEqual({ kind: 'cancelled' })
    expect(await second.done).toEqual({ kind: 'cancelled' })
  })

  // Uses process.kill, so the first kill can be made to fail; on Windows the
  // kill goes through taskkill instead
  it.skipIf(process.platform === 'win32')(
    'a second killAllProcesses() retries a kill that had no effect',
    async () => {
      const running = node('setTimeout(() => {}, 60_000)')
      const pid = lastChild().pid
      if (pid === undefined) throw new Error('no pid')
      leftovers.push(pid)
      const kill = vi.spyOn(process, 'kill').mockReturnValue(true)
      killAllProcesses()
      kill.mockRestore()
      expect(isAlive(pid)).toBe(true)
      expect(runningProcessCount()).toBe(1)
      killAllProcesses()
      expect(await running.done).toEqual({ kind: 'cancelled' })
    }
  )

  // Uses process.kill, so the kill can be made to fail; on Windows the kill
  // goes through taskkill instead
  it.skipIf(process.platform === 'win32')(
    'resolves kill-failed if the child still runs KILL_DEADLINE_MS after the kill',
    async () => {
      const running = node('setTimeout(() => {}, 60_000)')
      const pid = lastChild().pid
      if (pid === undefined) throw new Error('no pid')
      leftovers.push(pid)
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      const kill = vi.spyOn(process, 'kill').mockReturnValue(true)
      running.kill()
      await vi.advanceTimersByTimeAsync(KILL_DEADLINE_MS)
      expect(await running.done).toEqual({ kind: 'kill-failed' })

      // It still runs, so it stays registered for the quit sweep
      expect(runningProcessCount()).toBe(1)
      kill.mockRestore()
      vi.useRealTimers()
      killAllProcesses()
      await waitFor(() => !isAlive(pid))
    }
  )
})
