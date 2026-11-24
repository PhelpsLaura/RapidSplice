// Thrown to every queued task when the queue is closed, and to every task
// passed to `run` afterwards
export class QueueClosedError extends Error {
  constructor() {
    super('Queue closed')
    this.name = 'QueueClosedError'
  }
}

// Thrown to a task whose signal aborts while it is queued, or had already
// aborted when it was passed to `run`
export class TaskAbortedError extends Error {
  constructor() {
    super('Task aborted')
    this.name = 'TaskAbortedError'
  }
}

export interface ConcurrencyLimit {
  // Runs `task` once fewer than `max` tasks are running; tasks start in the
  // order `run` was called. Settles with the task's own result or rejection.
  // If `signal` aborts while the task is queued, the task is taken out of the
  // queue without starting and the call rejects with TaskAbortedError. Once
  // the task has started, the queue ignores the signal: stopping it is up to
  // the task (e.g. by passing the same signal on).
  run: <T>(task: () => Promise<T>, options?: { signal?: AbortSignal }) => Promise<T>
  // Rejects every queued task with QueueClosedError without starting it, and
  // every later `run` the same way at once. Running tasks are left alone.
  close: () => void
}

interface Queued {
  start: () => void
  reject: (error: QueueClosedError) => void
}

// At most `max` tasks run at once. A task is only called when its slot is
// free, so anything it starts (a process, a timeout) starts then, not when
// it's queued.
export function limitConcurrency(max: number): ConcurrencyLimit {
  const queue: Queued[] = []
  let running = 0
  let closed = false

  const next = (): void => {
    if (closed || running >= max) return
    queue.shift()?.start()
  }

  const run = <T>(task: () => Promise<T>, options: { signal?: AbortSignal } = {}): Promise<T> => {
    const { signal } = options
    if (closed) return Promise.reject(new QueueClosedError())
    if (signal?.aborted) return Promise.reject(new TaskAbortedError())
    return new Promise<T>((resolve, reject) => {
      // Only while queued: `start` and `reject` remove it
      const onAbort = (): void => {
        const index = queue.indexOf(queued)
        if (index === -1) return
        queue.splice(index, 1)
        reject(new TaskAbortedError())
      }
      const queued: Queued = {
        start: () => {
          signal?.removeEventListener('abort', onAbort)
          running++
          // A task that throws synchronously rejects like one that rejects.
          // The slot is freed however it ends.
          void (async () => {
            try {
              resolve(await task())
            } catch (e) {
              reject(e)
            } finally {
              running--
              next()
            }
          })()
        },
        reject: (error) => {
          signal?.removeEventListener('abort', onAbort)
          reject(error)
        }
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      queue.push(queued)
      next()
    })
  }

  const close = (): void => {
    closed = true
    for (const queued of queue.splice(0)) queued.reject(new QueueClosedError())
  }

  return { run, close }
}
