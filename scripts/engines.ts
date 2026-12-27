// Compresses the engines for the web page, with Zstandard at its highest level. That takes a minute for the two large
// ones, but only once.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { constants, zstdCompress } from 'node:zlib'
import { promisify } from 'node:util'
import { CODECS } from '../src/core/images.ts'

const folder = new URL('../src/web/engines/', import.meta.url)
const engines = { pandoc: 'pandoc-wasm/pandoc.wasm', typst: '@myriaddreamin/typst-ts-web-compiler/wasm', ...CODECS }
const versionOf = (file: string) => {
  const name = file.split('/').slice(0, file.startsWith('@') ? 2 : 1).join('/')
  return JSON.parse(readFileSync(new URL(`../node_modules/${name}/package.json`, import.meta.url), 'utf8')).version as string
}

const about = new URL('engines.json', folder)
const before = existsSync(about) ? JSON.parse(readFileSync(about, 'utf8')) : {}
mkdirSync(folder, { recursive: true })
const made = await Promise.all(Object.entries(engines).map(async ([name, file]) => {
  const version = versionOf(file)
  if (before[name]?.version === version) return [name, before[name]]
  console.log(`Compressing ${name}...`)
  const wasm = readFileSync(new URL(import.meta.resolve(file)))
  const small = await promisify(zstdCompress)(wasm, { params: { [constants.ZSTD_c_compressionLevel]: 19 }, pledgedSrcSize: wasm.length })
  // .bin rather than .zst, as every web server knows it and the site keeps those files in Git LFS
  writeFileSync(new URL(`${name}.bin`, folder), small)
  return [name, { version, size: small.length, unpacked: wasm.length }]
}))
writeFileSync(about, JSON.stringify(Object.fromEntries(made)))
