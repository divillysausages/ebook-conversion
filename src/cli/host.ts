// Where the command line finds the engines and the fonts: in node_modules, and in the fonts folder next to src.
import { readFile } from 'node:fs/promises'
import v8 from 'node:v8'
import { CODECS } from '../core/images.ts'
import type { Host } from '../core/index.ts'
import { runsPandoc } from '../core/supported.ts'

// The first versions of Node 24 have what Pandoc needs, but don't turn it on
if (!runsPandoc()) v8.setFlagsFromString('--experimental-wasm-exnref')

const compile = async (name: string) => WebAssembly.compile(await readFile(new URL(import.meta.resolve(name))))

export const host: Host = {
  pandoc: () => compile('pandoc-wasm/pandoc.wasm'),
  typst: () => compile('@myriaddreamin/typst-ts-web-compiler/wasm'),
  codec: name => compile(CODECS[name]),
  font: async path => new Uint8Array(await readFile(new URL(`../../fonts/${path}`, import.meta.url))),
}
