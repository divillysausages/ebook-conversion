// Runs Pandoc's WebAssembly build. Based on pandoc.js, the interface used by https://pandoc.org/app/
// (Copyright (c) 2025 Tweag I/O Limited and John MacFarlane, MIT License).
import { ConsoleStdout, Directory, File, OpenFile, PreopenDirectory, WASI } from '@bjorn3/browser_wasi_shim'

export interface PandocMessage { type: string, verbosity: string, pretty: string }

export interface PandocResult {
  stdout: string
  messages: PandocMessage[]
  /** Every file Pandoc wrote, by path. */
  files: Map<string, Uint8Array>
}

export interface Pandoc {
  version: string
  /**
   * Options use the names of Pandoc's defaults files: https://pandoc.org/MANUAL.html#defaults-files
   * `now` is the time to stamp on the result, so that the same input can give the same file.
   */
  convert(options: Record<string, unknown>, input: string | Uint8Array, files?: Map<string, Uint8Array>, now?: Date): PandocResult
}

interface PandocExports {
  memory: WebAssembly.Memory
  malloc(size: number): number
  free(pointer: number): void
  __wasm_call_ctors(): void
  hs_init_with_rtsopts(argc: number, argv: number): void
  query(options: number, length: number): void
  convert(options: number, length: number): void
}

type Entries = Map<string, File | Directory>

const encoder = new TextEncoder()
const decoder = new TextDecoder()
const STREAMS = ['stdin', 'stdout', 'stderr', 'warnings']

const REALTIME = 0

export class PandocError extends Error {}

export async function loadPandoc(module: WebAssembly.Module): Promise<Pandoc> {
  const args = ['pandoc.wasm', '+RTS', '-H64m', '-RTS']
  const env = ['LANG=C.UTF-8']
  const root: Entries = new Map()
  const wasi = new WASI(args, env, [
    new OpenFile(new File([])),
    ConsoleStdout.lineBuffered(line => console.log(line)),
    ConsoleStdout.lineBuffered(line => console.warn(line)),
    new PreopenDirectory('/', root),
  ], { debug: false })
  let time: Date | undefined
  const imports = wasi.wasiImport
  const clock = imports.clock_time_get!
  imports.clock_time_get = (id: number, precision: bigint, pointer: number) => {
    if (id !== REALTIME || !time) return clock(id, precision, pointer)
    new DataView(wasm.memory.buffer).setBigUint64(pointer, BigInt(time.getTime()) * 1_000_000n, true)
    return 0
  }
  const instance = await WebAssembly.instantiate(module, { wasi_snapshot_preview1: imports })
  wasi.initialize(instance as Parameters<WASI['initialize']>[0])
  const wasm = instance.exports as unknown as PandocExports
  wasm.__wasm_call_ctors()

  // Views are recreated every time, as growing the memory detaches the old ones
  const allocate = (bytes: Uint8Array) => {
    const pointer = wasm.malloc(bytes.length)
    new Uint8Array(wasm.memory.buffer, pointer, bytes.length).set(bytes)
    return pointer
  }
  const pointers = (values: number[]) => allocate(new Uint8Array(Uint32Array.from(values).buffer))
  const argv = pointers([...args.map(arg => allocate(encoder.encode(arg + '\0'))), 0])
  wasm.hs_init_with_rtsopts(pointers([args.length]), pointers([argv]))

  const call = (name: 'query' | 'convert', options: unknown) => {
    const bytes = encoder.encode(JSON.stringify(options))
    wasm[name](allocate(bytes), bytes.length) // Pandoc frees the options itself
  }
  const reset = () => {
    root.clear()
    for (const name of STREAMS) root.set(name, new File([]))
  }
  const read = (name: string) => decoder.decode((root.get(name) as File).data)

  reset()
  call('query', { query: 'version' })
  const version = JSON.parse(read('stdout')) as string

  return {
    version,
    convert(options, input, files = new Map(), now) {
      reset()
      time = now
      ;(root.get('stdin') as File).data = typeof input === 'string' ? encoder.encode(input) : input
      for (const [path, bytes] of files) put(root, path, new File(bytes))
      const output = options['output-file']
      if (typeof output === 'string') put(root, output, new File([]))
      call('convert', options)

      const errors = read('stderr').trim()
      if (errors) throw new PandocError(`Pandoc: ${errors}`)
      const written = new Map<string, Uint8Array>()
      collect(root, '', (path, file) => {
        if (!files.has(path) && !STREAMS.includes(path)) written.set(path, file.data)
      })
      const messages = read('warnings')
      return { stdout: read('stdout'), messages: messages ? JSON.parse(messages) : [], files: written }
    },
  }
}

/** Subfolders have to be real directories: Pandoc can't open a file that's just named "images/map.png". */
function put(root: Entries, path: string, file: File) {
  const parts = path.split('/')
  const name = parts.pop()!
  let folder = root
  for (const part of parts) {
    let next = folder.get(part)
    if (!(next instanceof Directory)) folder.set(part, next = new Directory(new Map()))
    folder = next.contents as Entries
  }
  folder.set(name, file)
}

function collect(folder: Entries, prefix: string, found: (path: string, file: File) => void) {
  for (const [name, entry] of folder) {
    if (entry instanceof Directory) collect(entry.contents as Entries, `${prefix}${name}/`, found)
    else found(prefix + name, entry)
  }
}
