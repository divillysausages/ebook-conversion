// The way in, for the command line, the GitHub Action and the web page. They only differ in where the files and the
// engines come from.
import { makeCover, type Cover } from './cover.ts'
import { makeEpub } from './epub.ts'
import { builtIn, FALLBACK, fontFiles } from './fonts.ts'
import { createImages, type Codec } from './images.ts'
import { loadPandoc, type Pandoc } from './pandoc.ts'
import { makePdf, type Pdf } from './pdf.ts'
import type { Source } from './files.ts'
import { assemble, chapterFiles, parseBlurb, parseFile, type Book, type Parsed } from './read.ts'
import { complete, type BookFile } from './settings.ts'
import { loadTypst, type Typst } from './typst.ts'

export interface Host {
  pandoc(): Promise<WebAssembly.Module>
  typst(): Promise<WebAssembly.Module>
  /** One of the small programs that read and write images. */
  codec(name: Codec): Promise<WebAssembly.Module>
  /** A file from the `fonts` folder. */
  font(path: string): Promise<Uint8Array>
}

export function createConverter(host: Host) {
  let pandoc: Promise<Pandoc> | undefined
  let typst: { fonts: string, engine: Promise<Typst> } | undefined
  // What Pandoc made of each file, so that a change to the settings doesn't mean reading everything again
  const parsed = new WeakMap<Uint8Array, Map<string, Parsed>>()
  const images = createImages(host.codec)
  /** The cover for print has to know how many pages the PDF for print has, so that's kept too. */
  const printed = new WeakMap<Book, Promise<Pdf>>()

  const loadedPandoc = () => pandoc ??= host.pandoc().then(loadPandoc)

  /** Typst with the fonts of this book. The author's own also stand in for characters that the others don't have. */
  function typstFor({ settings, fonts: own }: Book): Promise<Typst> {
    const wanted = [...new Set([settings.font, settings['chapter-font'], settings['drop-cap-font']])].filter(Boolean)
    const files = wanted.filter(name => !own.some(({ family }) => family === name)).flatMap(name => fontFiles(builtIn(name)!))
    const fallback = fontFiles(builtIn(FALLBACK)!)[0]!
    if (!files.includes(fallback)) files.push(fallback)
    const key = [...files, ...own.flatMap(({ family, files }) => files.map(({ length }) => `${family} ${length}`))].join()
    if (typst?.fonts !== key) {
      const engine = Promise.all([host.typst(), ...files.map(host.font)]).then(([module, ...bytes]) => loadTypst(module, [...bytes, ...own.flatMap(({ files }) => files)]))
      typst = { fonts: key, engine }
      engine.catch(() => typst = undefined) // To try again next time
    }
    return typst.engine
  }

  async function pdf(book: Book, now: Date, print = false): Promise<Pdf> {
    if (!print) return makePdf(await typstFor(book), images, book, now, false)
    const made = printed.get(book) ?? typstFor(book).then(typst => makePdf(typst, images, book, now, true))
    printed.set(book, made)
    made.catch(() => printed.delete(book))
    return made
  }

  return {
    /** Puts the book together from its files. */
    async read(source: Source, bookFile: BookFile, progress: (done: number, total: number) => void = () => {}): Promise<Book> {
      const { chapters } = chapterFiles(source.files, bookFile.chapters)
      if (!chapters.length) throw new Error('There are no chapters here. Chapters are Markdown (.md) or Word (.docx) files.')
      const smart = complete(bookFile.settings)['smart-quotes']
      const read = new Map<string, Parsed>()
      for (const [i, { file }] of chapters.entries()) {
        const bytes = source.files.get(file)!
        const known = parsed.get(bytes) ?? new Map<string, Parsed>()
        parsed.set(bytes, known)
        const key = `${smart} ${file}`
        if (!known.has(key)) known.set(key, parseFile(await loadedPandoc(), file, bytes, smart))
        read.set(file, known.get(key)!)
        progress(i + 1, chapters.length)
      }
      const book = assemble(source, bookFile, read)
      return { ...book, blurb: parseBlurb(await loadedPandoc(), book.settings) }
    },
    epub: async (book: Book, now: Date): Promise<Uint8Array> => makeEpub(await loadedPandoc(), book, now),
    pdf,
    /** The cover for print. */
    async cover(book: Book, now: Date): Promise<Cover> {
      const { pages } = await pdf(book, now, true)
      return makeCover(await typstFor(book), images, book, pages, now)
    },
  }
}
