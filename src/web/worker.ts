// Runs Pandoc and Typst away from the page, so that it keeps responding while they work.
import { decompress } from 'fzstd'
import { everyNode, plainText } from '../core/ast.ts'
import { isAfterContents, type Files, type Source } from '../core/files.ts'
import { createConverter } from '../core/index.ts'
import { contentsTitle, placementOf, type Book } from '../core/read.ts'
import type { BookFile, Kind, Placement, Settings } from '../core/settings.ts'
import { NO_DOWNLOAD } from './engines.ts'

/** What the page shows of a book. */
export interface Overview {
  settings: Settings
  sections: { file?: string, kind: Kind, number?: number, title: string, listed: boolean, /** Where nobody moved it, the contents page goes before the first of these. */ afterContents: boolean }[]
  /** The title of the contents page, if there is one. */
  contents?: string
  images: { path: string, placement: Placement }[]
  /** The author's own. */
  fonts: string[]
  skipped: string[]
  notes: string[]
}

const PROGRAMS = import.meta.glob<string>('./engines/*.bin', { query: '?url', import: 'default', eager: true })
const urlOf = (name: string) => new URL(PROGRAMS[`./engines/${name}.bin`]!, import.meta.url).href
/** Pandoc and Typst are too large to download without asking. The small ones, which read and write images, come along. */
const LARGE = ['pandoc', 'typst'].map(urlOf)
const ENGINES = Object.values(PROGRAMS).map(url => new URL(url, import.meta.url).href)
const FONTS = import.meta.glob<string>('../../fonts/*/*.{ttf,otf}', { query: '?url', import: 'default', eager: true })
const CACHE = 'ebook-conversion'

/** For browsers that don't let the page keep files, as in some private windows. The download then lasts until the page is closed. */
const memory = new Map<string, Blob>()

async function stored(url: string): Promise<Blob | undefined> {
  const response = await caches.match(url).catch(() => undefined)
  return memory.get(url) ?? response?.blob()
}

async function fetchOrExplain(url: string): Promise<Response> {
  const response = await fetch(url).catch(() => undefined)
  if (!response?.ok) throw new Error(NO_DOWNLOAD)
  return response
}

async function program(name: string): Promise<WebAssembly.Module> {
  const file = await stored(urlOf(name)) ?? await fetchOrExplain(urlOf(name))
  return WebAssembly.compile(decompress(new Uint8Array(await file.arrayBuffer())) as Uint8Array<ArrayBuffer>)
}

const converter = createConverter({
  pandoc: () => program('pandoc'),
  typst: () => program('typst'),
  codec: program,
  font: async path => new Uint8Array(await (await fetchOrExplain(FONTS[`../../fonts/${path}`]!)).arrayBuffer()),
})

let source: Source = { files: new Map(), name: '' }
let book: Book | undefined

function overview({ settings, sections, contents, pictures, fonts, skipped, notes }: Book): Overview {
  const placements = new Map<string, Placement>()
  for (const node of everyNode(sections.flatMap(({ before, blocks }) => [...before, ...blocks]))) {
    if (node.t === 'Image') placements.set(pictures.get(node.c[2][0])!.path, placementOf(node))
  }
  return {
    settings, skipped, notes,
    sections: sections.map(section => {
      const { file, kind, number, title, heading, listed } = section
      return { file, kind, number, title: plainText(title) || (number === undefined ? heading : ''), listed, afterContents: isAfterContents(section) }
    }),
    ...contents !== undefined && { contents: contentsTitle(settings) },
    images: [...placements].map(([path, placement]) => ({ path, placement })),
    fonts: fonts.map(({ family }) => family),
  }
}

const api = {
  async hasEngines(): Promise<boolean> {
    const here = (await Promise.all(LARGE.map(stored))).every(Boolean)
    if (here) void api.download().catch(() => {}) // The small ones weren't always there. If this fails, they're fetched when they're needed.
    return here
  },
  /** Fetches whichever engines aren't here yet. */
  async download(): Promise<void> {
    const cache = await caches.open(CACHE).catch(() => undefined)
    for (const request of await cache?.keys() ?? []) if (!ENGINES.includes(request.url)) await cache!.delete(request) // Older versions
    let received = 0
    await Promise.all(ENGINES.map(async url => {
      if (await stored(url)) return
      const reader = (await fetchOrExplain(url)).body!.getReader()
      const chunks: Uint8Array<ArrayBuffer>[] = []
      for (let part = await reader.read(); !part.done; part = await reader.read()) {
        chunks.push(part.value)
        postMessage({ received: received += part.value.length })
      }
      const file = new Blob(chunks)
      await (cache ? cache.put(url, new Response(file)) : Promise.reject(new Error())).catch(() => memory.set(url, file))
    }))
  },
  async open(files: Files, name: string): Promise<void> {
    source = { files, name }
  },
  async read(bookFile: BookFile): Promise<Overview> {
    book = await converter.read(source, bookFile)
    return overview(book)
  },
  pdf: (now: number, print: boolean) => converter.pdf(book!, new Date(now), print),
  cover: (now: number) => converter.cover(book!, new Date(now)),
  epub: async (bookFile: BookFile, now: number) => converter.epub(await converter.read(source, bookFile), new Date(now)),
  /** An image from a Word file, which only the converter has. */
  async picture(path: string): Promise<Uint8Array | undefined> {
    return [...book?.pictures.values() ?? []].find(picture => picture.path === path)?.bytes
  },
}

export type Api = typeof api
export type Request = { id: number, name: keyof Api, args: unknown[] }
export type Reply = { received: number } | { id: number, result: unknown } | { id: number, error: string, broken: boolean }

addEventListener('message', async ({ data: { id, name, args } }: MessageEvent<Request>) => {
  try {
    const result = await (api[name] as (...args: unknown[]) => Promise<unknown>)(...args)
    postMessage({ id, result } satisfies Reply)
  } catch (error) {
    // After a crash inside WebAssembly, usually for lack of memory, the engines can't be trusted any more
    postMessage({ id, error: error instanceof Error ? error.message : String(error), broken: error instanceof WebAssembly.RuntimeError || error instanceof RangeError } satisfies Reply)
  }
})
