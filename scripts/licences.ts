// The licences of everything on the web page, as one text file. The GPL also wants it to say where to find Pandoc's source code.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { FAMILIES } from '../src/core/fonts.ts'

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').trim()
const version = (name: string) => JSON.parse(read(`node_modules/${name}/package.json`)).version as string
/** Some have another one in their `codec` folder, for the program that they contain. */
const licenceOf = (name: string) => [`node_modules/${name}/`, `node_modules/${name}/codec/`].filter(folder => existsSync(new URL(`../${folder}`, import.meta.url)))
  .flatMap(folder => readdirSync(new URL(`../${folder}`, import.meta.url)).filter(file => /^licen[sc]e/i.test(file)).map(file => read(folder + file))).join('\n\n')
/** The versions inside the packages. A test compares them with the real ones. */
export const PANDOC = '3.14'
export const TYPST = '0.14.2'
const packages = ['pandoc-wasm', '@bjorn3/browser_wasi_shim', '@jsquash/jpeg', '@jsquash/png', '@jsquash/webp', 'fflate', 'fzstd', 'pdfjs-dist', 'svelte', 'yaml']

export const licences = () => [
  `This page is free software, under the GNU General Public License, version 3 or later.
Its source code: https://github.com/divillysausages/ebook-conversion

It uses the following programs and fonts, whose licences are below.

Pandoc ${PANDOC}, exactly as its makers built it for browsers. GNU General Public License, version 2 or later.
Its source code, with what's needed to build it: https://github.com/jgm/pandoc/tree/${PANDOC}
The source code of the libraries inside it: https://hackage.haskell.org/package/pandoc-${PANDOC}/dependencies

Typst ${TYPST}, as built for browsers by typst.ts ${version('@myriaddreamin/typst-ts-web-compiler')}. Apache License, version 2.0.
Their source code: https://github.com/typst/typst/tree/v${TYPST} and https://github.com/Myriad-Dreamin/typst.ts

${packages.map(name => `${name} ${version(name)}`).join(', ')}.
Their source code: https://www.npmjs.com/package/ followed by the name.
This software is based in part on the work of the Independent JPEG Group.

The fonts ${FAMILIES.map(({ family }) => family).join(', ')}.`,
  ...[
    ['Pandoc', read('licences/pandoc.txt')],
    ['Typst and typst.ts', read('licences/typst.txt')],
    ...packages.map(name => [name, licenceOf(name)]),
    ...FAMILIES.map(({ family, folder }) => [family, read(`fonts/${folder}/LICENSE.txt`)]),
    ['GNU General Public License, version 3', read('LICENSE')],
  ].map(([name, text]) => `${name}\n${'='.repeat(name!.length)}\n\n${text}`),
].join('\n\n\n') + '\n'
