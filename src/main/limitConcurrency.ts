// Thrown to every queued task when the queue is closed, and to every task
// passed to `run` afterwards
export class QueueClosedError extends Error {
  constructor() {
    super('Queue closed')
    this.name = 'QueueClosedError'
  }
}

export interface ConcurrencyLimit {
  // Runs `task` once fewer than `max` tasks are running; tasks start in the
  // order `run` was called. Settles with the task's own result or rejection.
  run: <T>(task: () => Promise<T>) => Promise<T>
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

  const run = <T>(task: () => Promise<T>): Promise<T> => {
    if (closed) return Promise.reject(new QueueClosedError())
    return new Promise<T>((resolve, reject) => {
      queue.push({
        start: () => {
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
        reject
      })
      next()
    })
  }

  const close = (): void => {
    closed = true
    for (const queued of queue.splice(0)) queued.reject(new QueueClosedError())
  }

  return { run, close }
}
