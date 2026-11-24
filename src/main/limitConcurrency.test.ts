// @vitest-environment node
import { describe, it, expect, vi } from 'vitest'
import { limitConcurrency, QueueClosedError } from './limitConcurrency'

// A task the test settles by hand, recording when it starts
function controlled<T>(): {
  task: () => Promise<T>
  started: () => boolean
  resolve: (value: T) => void
  reject: (error: unknown) => void
} {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  const task = vi.fn(() => promise)
  return { task, started: () => task.mock.calls.length > 0, resolve, reject }
}

// Lets settled promises' callbacks run
function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

describe('limitConcurrency', () => {
  it('starts a third task only once one of the first two settles', async () => {
    const { run } = limitConcurrency(2)
    const [a, b, c] = [controlled<string>(), controlled<string>(), controlled<string>()]
    void run(a.task)
    void run(b.task)
    void run(c.task)
    await flush()
    expect(a.started()).toBe(true)
    expect(b.started()).toBe(true)
    expect(c.started()).toBe(false)

    b.resolve('b')
    await flush()
    expect(c.started()).toBe(true)
  })

  it('starts queued tasks in arrival order', async () => {
    const { run } = limitConcurrency(1)
    const order: string[] = []
    const tasks = ['a', 'b', 'c', 'd'].map((name) => () => {
      order.push(name)
      return Promise.resolve(name)
    })
    await Promise.all(tasks.map((task) => run(task)))
    expect(order).toEqual(['a', 'b', 'c', 'd'])
  })

  it('gives each caller its own task result', async () => {
    const { run } = limitConcurrency(2)
    const results = await Promise.all([1, 2, 3, 4].map((n) => run(() => Promise.resolve(n * 10))))
    expect(results).toEqual([10, 20, 30, 40])
  })

  it('passes a rejection to its caller and frees the slot', async () => {
    const { run } = limitConcurrency(1)
    const failing = controlled<string>()
    const next = controlled<string>()
    const failed = run(failing.task)
    const after = run(next.task)

    const error = new Error('boom')
    failing.reject(error)
    await expect(failed).rejects.toBe(error)
    await flush()
    expect(next.started()).toBe(true)
    next.resolve('ok')
    await expect(after).resolves.toBe('ok')
  })

  it('treats a task that throws synchronously like one that rejects', async () => {
    const { run } = limitConcurrency(1)
    const error = new Error('sync')
    const failed = run(() => {
      throw error
    })
    await expect(failed).rejects.toBe(error)
    await expect(run(() => Promise.resolve('next'))).resolves.toBe('next')
  })

  describe('close', () => {
    it('rejects queued tasks without starting them and leaves running ones alone', async () => {
      const { run, close } = limitConcurrency(1)
      const runningTask = controlled<string>()
      const queued = controlled<string>()
      const runningResult = run(runningTask.task)
      const queuedResult = run(queued.task)
      await flush()

      close()
      await expect(queuedResult).rejects.toBeInstanceOf(QueueClosedError)

      // The running task still settles normally, and its freed slot starts nothing
      runningTask.resolve('done')
      await expect(runningResult).resolves.toBe('done')
      await flush()
      expect(queued.started()).toBe(false)
    })

    it('rejects a later run at once without starting its task', async () => {
      const { run, close } = limitConcurrency(2)
      close()
      const task = vi.fn(() => Promise.resolve('never'))
      await expect(run(task)).rejects.toBeInstanceOf(QueueClosedError)
      expect(task).not.toHaveBeenCalled()
    })
  })
})
