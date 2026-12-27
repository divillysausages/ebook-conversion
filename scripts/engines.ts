// Compresses the two engines for the web page, with Zstandard at its highest level. It takes a minute, but only once.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { constants, zstdCompress } from 'node:zlib'
import { promisify } from 'node:util'

const folder = new URL('../src/web/engines/', import.meta.url)
const version = (name: string) => JSON.parse(readFileSync(new URL(`../node_modules/${name}/package.json`, import.meta.url), 'utf8')).version as string
const engines = [
  { name: 'pandoc', file: 'pandoc-wasm/pandoc.wasm', version: version('pandoc-wasm') },
  { name: 'typst', file: '@myriaddreamin/typst-ts-web-compiler/wasm', version: version('@myriaddreamin/typst-ts-web-compiler') },
]

const about = new URL('engines.json', folder)
const wanted = engines.map(({ name, version }) => `${name} ${version}`).join()
if (!existsSync(about) || JSON.parse(readFileSync(about, 'utf8')).made !== wanted) {
  console.log('Compressing the engines...')
  mkdirSync(folder, { recursive: true })
  const sizes = await Promise.all(engines.map(async ({ name, file }) => {
    const wasm = readFileSync(new URL(import.meta.resolve(file)))
    const small = await promisify(zstdCompress)(wasm, { params: { [constants.ZSTD_c_compressionLevel]: 19 }, pledgedSrcSize: wasm.length })
    // .bin rather than .zst, as every web server knows it and the site keeps those files in Git LFS
    writeFileSync(new URL(`${name}.bin`, folder), small)
    return [name, { size: small.length, unpacked: wasm.length }]
  }))
  writeFileSync(about, JSON.stringify({ made: wanted, ...Object.fromEntries(sizes) }))
}
