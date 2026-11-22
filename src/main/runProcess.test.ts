// @vitest-environment node
import { once } from 'events'
import type { ChildProcess } from 'child_process'
import { describe, it, expect } from 'vitest'
import { runProcess, STDERR_TAIL_CHARS, STDOUT_MAX_BYTES, type ProcessOutcome } from './runProcess'

// The tests spawn the Node binary running Vitest, so they don't depend on
// ffmpeg being installed
function node(script: string, ...args: string[]): ReturnType<typeof runProcess> {
  return runProcess(process.execPath, ['-e', script, ...args])
}

// The signal that ended `child`, once it has ended
async function exitSignal(child: ChildProcess | null): Promise<NodeJS.Signals | null> {
  if (child === null) throw new Error('expected a child')
  if (child.exitCode === null && child.signalCode === null) await once(child, 'exit')
  return child.signalCode
}

function expectExited(outcome: ProcessOutcome): Extract<ProcessOutcome, { kind: 'exited' }> {
  if (outcome.kind !== 'exited') throw new Error(`expected exited, got ${outcome.kind}`)
  return outcome
}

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

  it('reports the signal when the child is killed', async () => {
    const running = node('setTimeout(() => {}, 60_000)')
    expect(running.child).not.toBeNull()
    running.child?.kill('SIGTERM')
    const outcome = expectExited(await running.done)
    expect(outcome.signal).toBe('SIGTERM')
  })

  it('passes an argument with spaces and quotes to the child unchanged', async () => {
    const arg = `a b "c" 'd' $HOME; e`
    const outcome = expectExited(await node('process.stdout.write(process.argv[1])', arg).done)
    expect(outcome.stdout.toString('utf8')).toBe(arg)
  })

  it('resolves with failed-to-start and a null child for an argument with a NUL byte', async () => {
    const running = node('', 'a\0b')
    expect(running.child).toBeNull()
    const outcome = await running.done
    expect(outcome.kind).toBe('failed-to-start')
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

  it('kills the child and resolves output-too-large when stdout passes STDOUT_MAX_BYTES', async () => {
    // Keeps writing until killed, so the test fails by timing out if it isn't
    const script = `
      const chunk = Buffer.alloc(1024 * 1024)
      const write = () => process.stdout.write(chunk, write)
      write()
    `
    const running = node(script)
    expect(await running.done).toEqual({ kind: 'output-too-large' })
    expect(await exitSignal(running.child)).toBe('SIGKILL')
  })

  it('kills the child and resolves output-error when a pipe emits an error', async () => {
    const running = node('setTimeout(() => {}, 60_000)')
    const error = new Error('read failed')
    running.child?.stderr?.emit('error', error)
    expect(await running.done).toEqual({ kind: 'output-error', error })
    expect(await exitSignal(running.child)).toBe('SIGKILL')
  })

  it('keeps stdout of exactly STDOUT_MAX_BYTES', async () => {
    const outcome = expectExited(
      await node(`process.stdout.write(Buffer.alloc(${STDOUT_MAX_BYTES}))`).done
    )
    expect(outcome.stdout).toHaveLength(STDOUT_MAX_BYTES)
  })
})
