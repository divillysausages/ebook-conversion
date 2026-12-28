#!/usr/bin/env node
// The command: a folder or some files in, an EPUB and PDFs out.
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve, sep } from 'node:path'
import { parseArgs } from 'node:util'
import { CONTENTS_PAGE, fileName, isIgnored, isText, isUseful, orderChapters, type Source } from '../core/files.ts'
import { createConverter } from '../core/index.ts'
import { findBookFile, readBookFile, writeBookFile, type BookFile } from '../core/settings.ts'
import { host } from './host.ts'

const HELP = `Turns a folder of Markdown files, or Word documents, into an EPUB and a PDF.

  ebook-conversion <folder>            All the .md and .docx files in a folder
  ebook-conversion <file> [<file>...]  Just these files, in this order

  -o, --out <folder>      Where to put the book. Without it: the current folder.
      --epub              Only make the EPUB
      --pdf               Only make the PDF
      --print             Only make the PDF for print, with sharper images, and without the cover and the links
      --cover             Only make the cover for print: the back, the spine and the front
                          (use some of these together to make each of them)
      --settings <file>   Use this file rather than the book.yaml in the folder
      --init              Write a book.yaml with the chapters and the main settings, to change as you like
  -h, --help              Show this
`

/** Reads what a book can use from a folder, by its path in that folder. */
async function readFolder(folder: string): Promise<Source> {
  const files = new Map<string, Uint8Array>()
  for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
    const full = join(entry.parentPath, entry.name)
    const path = relative(folder, full).replaceAll('\\', '/')
    if (entry.isFile() && isUseful(path)) files.set(path, new Uint8Array(await readFile(full)))
  }
  return { files, name: basename(folder) }
}

/** Reads files that were named one by one, along with the images they link to. */
async function readFiles(given: string[]): Promise<Source & { order: string[] }> {
  const found = new Map<string, Uint8Array>()
  for (const path of given.map(path => resolve(path))) {
    const bytes = new Uint8Array(await readFile(path))
    found.set(path, bytes)
    if (!isText(path) || path.endsWith('.docx')) continue
    for (const [, link] of new TextDecoder().decode(bytes).matchAll(/(?:\]\(<?|\]:\s*<?|src=["'])([^)>"'\n]+\.(?:jpe?g|png|gif|svg|webp))/gi)) {
      const image = resolve(dirname(path), decodeURI(link!))
      const content = await readFile(image).catch(() => undefined) // Not there: it will be listed as skipped
      if (content) found.set(image, new Uint8Array(content))
    }
  }
  // Paths start at the folder that all of them are in
  const folders = [...found.keys()].map(path => dirname(path).split(sep))
  const shared = folders[0]!.filter((_, i) => folders.every(folder => folder.slice(0, i + 1).join(sep) === folders[0]!.slice(0, i + 1).join(sep))).length
  const local = (path: string) => path.split(sep).slice(shared).join('/')
  return {
    files: new Map([...found].map(([path, bytes]) => [local(path), bytes])),
    name: given.length === 1 ? basename(given[0]!).replace(/\.\w+$/, '') : basename(dirname(resolve(given[0]!))),
    order: given.map(path => local(resolve(path))),
  }
}

/** On GitHub, warnings show up at the top of the run. */
const warn = (message: string) => console.log(process.env.GITHUB_ACTIONS ? `::warning::${message}` : `  - ${message}`)

function list(title: string, messages: string[]) {
  if (!messages.length) return
  console.log(`\n${title}`)
  messages.forEach(warn)
}

async function run() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      out: { type: 'string', short: 'o', default: '.' }, epub: { type: 'boolean' }, pdf: { type: 'boolean' }, print: { type: 'boolean' }, cover: { type: 'boolean' },
      settings: { type: 'string' }, init: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
    },
  })
  if (values.help || !positionals.length) {
    console.log(HELP)
    return
  }

  const kinds = await Promise.all(positionals.map(path => stat(path).catch(() => {
    throw new Error(`I can't find ${path}.`)
  })))
  if (positionals.length > 1 && kinds.some(kind => kind.isDirectory())) throw new Error('Give me one folder, or some files, but not both.')
  const isFolder = kinds[0]!.isDirectory()
  const source: Source & { order?: string[] } = isFolder ? await readFolder(resolve(positionals[0]!)) : await readFiles(positionals)

  const found = values.settings ? { path: values.settings, ...readBookFile(await readFile(values.settings, 'utf8')) } : findBookFile(source.files)
  const bookFile: BookFile = found?.book ?? { settings: {} }
  // Files that are named one by one are in the order they should be
  if (source.order && source.order.length > 1) bookFile.chapters ??= source.order.filter(isText).map(file => ({ file }))

  const converter = createConverter(host)
  const book = await converter.read(source, bookFile)

  if (values.init) {
    if (!isFolder) throw new Error('--init needs a folder, to put the book.yaml in.')
    const path = join(positionals[0]!, 'book.yaml')
    if (found) throw new Error(`${path} already exists.`)
    const { title, author, language, look } = book.settings
    const chapters = orderChapters([...source.files.keys()].filter(path => !isIgnored(path))).exact
    const [before, after] = book.contents === undefined ? [] : [-1, 0].map(by => book.sections[book.contents! + by]?.file)
    // It can't be in the list if it's in the middle of a file
    if (before !== after) chapters.splice(chapters.findIndex(({ file }) => file === after), 0, { file: CONTENTS_PAGE })
    await writeFile(path, writeBookFile({ settings: { title, author: author || 'Your name', language, look, 'page-size': book.settings['page-size'] }, chapters }))
    console.log(`Wrote ${path}`)
    return
  }

  const now = process.env.SOURCE_DATE_EPOCH ? new Date(Number(process.env.SOURCE_DATE_EPOCH) * 1000) : new Date()
  const usual = !values.epub && !values.pdf && !values.print && !values.cover
  // Without #, as GitHub's command for making releases would take the rest of the name for a label
  const name = join(values.out, fileName(book.settings.title.replaceAll('#', '')))
  const skipped = [...book.skipped]
  const notes = [...found?.problems ?? [], ...book.notes]
  await mkdir(values.out, { recursive: true })
  const chapters = book.sections.filter(({ kind }) => kind === 'chapter').length
  console.log(`${book.settings.title}${book.settings.author ? ` by ${book.settings.author}` : ''}, ${chapters} ${chapters === 1 ? 'chapter' : 'chapters'}\n`)
  if (usual || values.epub) {
    const epub = await converter.epub(book, now)
    await writeFile(`${name}.epub`, epub)
    console.log(`  ${name}.epub  ${size(epub)}`)
  }
  for (const print of [...usual || values.pdf ? [false] : [], ...values.print ? [true] : []]) {
    const path = `${name}${print ? ' (print)' : ''}.pdf`
    const { pdf, pages, bleed, ...made } = await converter.pdf(book, now, print)
    await writeFile(path, pdf)
    skipped.push(...made.skipped)
    notes.push(...made.notes)
    console.log(`  ${path}  ${size(pdf)}, ${pages} pages${bleed ? ' with bleed' : ''}`)
  }
  if (values.cover) {
    const path = `${name} (cover).pdf`
    const { pdf, ...made } = await converter.cover(book, now)
    if (pdf) {
      await writeFile(path, pdf)
      console.log(`  ${path}  ${size(pdf)}, ${made.size}`)
    }
    skipped.push(...made.skipped)
    notes.push(...made.notes)
  }
  list('Skipped:', [...new Set(skipped)])
  list('Good to know:', [...new Set(notes)])
}

const size = (bytes: Uint8Array) => bytes.length < 1e6 ? `${Math.ceil(bytes.length / 1000)} kB` : `${(bytes.length / 1e6).toFixed(1)} MB`

try {
  await run()
} catch (error) {
  console.error(process.env.DEBUG ? error : `\n${(error as Error).message}`)
  process.exitCode = 1
}
