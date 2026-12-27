// The page's side of worker.ts: call its functions as if they were here.
import type { Api, Reply, Request } from './worker.ts'

/** The engines crashed, so everything has to be loaded again. */
export class Crash extends Error {}

export type Client = Api & { stop(): void }

export function createClient(onReceived: (bytes: number) => void): Client {
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
  const waiting = new Map<number, { resolve: (value: unknown) => void, reject: (error: Error) => void }>()
  let count = 0
  let broken: Crash | undefined
  worker.addEventListener('message', ({ data }: MessageEvent<Reply>) => {
    if ('received' in data) return onReceived(data.received)
    const { resolve, reject } = waiting.get(data.id)!
    waiting.delete(data.id)
    if ('result' in data) resolve(data.result)
    else reject(data.broken ? new Crash(data.error) : new Error(data.error))
  })
  worker.addEventListener('error', ({ message }) => {
    broken = new Crash(message)
    for (const { reject } of waiting.values()) reject(broken)
    waiting.clear()
  })
  return new Proxy({ stop: () => worker.terminate() } as Client, {
    get: (target, name) => name in target ? target[name as keyof Client] : (...args: unknown[]) => new Promise((resolve, reject) => {
      if (broken) return reject(broken)
      const id = ++count
      waiting.set(id, { resolve, reject })
      worker.postMessage({ id, name: name as keyof Api, args } satisfies Request)
    }),
  })
}
