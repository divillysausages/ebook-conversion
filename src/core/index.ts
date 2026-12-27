// The way in, for the command line, the GitHub Action and the web page. They only differ in where the files and the
// two engines come from.
import { makeEpub } from './epub.ts'
import { baseName, folderOf, type Files } from './files.ts'
import { builtIn, FALLBACK, fontFiles } from './fonts.ts'
import { loadPandoc, type Pandoc } from './pandoc.ts'
import { makePdf, type Pdf } from './pdf.ts'
import { assemble, chapterFiles, parseFile, type Book, type Parsed, type Source } from './read.ts'
import { complete, readBookFile, type BookFile } from './settings.ts'
import { loadTypst, type Typst } from './typst.ts'

export interface Host {
  pandoc(): Promise<WebAssembly.Module>
  typst(): Promise<WebAssembly.Module>
  /** A file from the `fonts` folder. */
  font(path: string): Promise<Uint8Array>
}

export function createConverter(host: Host) {
  let pandoc: Promise<Pandoc> | undefined
  let typst: { fonts: string, engine: Promise<Typst> } | undefined
  // What Pandoc made of each file, so that a change to the settings doesn't mean reading everything again
  const parsed = new WeakMap<Uint8Array, Map<string, Parsed>>()

  const loadedPandoc = () => pandoc ??= host.pandoc().then(loadPandoc)

  /** Typst with the fonts of this book. */
  function typstFor({ settings, fonts }: Book): Promise<Typst> {
    const wanted = [...new Set([settings.font, settings['chapter-font'], settings['drop-cap-font']])].filter(Boolean)
    const own = fonts.filter(({ family }) => wanted.includes(family))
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
      return assemble(source, bookFile, read)
    },
    epub: async (book: Book, now: Date): Promise<Uint8Array> => makeEpub(await loadedPandoc(), book, now),
    pdf: async (book: Book, now: Date): Promise<Pdf> => makePdf(await typstFor(book), book, now),
  }
}

/** Files that all sit in one folder, as when a folder is dropped or zipped, lose that folder. It names the book. */
export function withoutRoot(files: Files): Source {
  const roots = new Set([...files.keys()].map(path => path.split('/')[0]!))
  const [root] = roots
  if (root === undefined || roots.size > 1 || files.has(root)) return { files, name: files.size === 1 ? baseName([...files.keys()][0]!).replace(/\.\w+$/, '') : '' }
  return { files: new Map([...files].map(([path, bytes]) => [path.slice(root.length + 1), bytes])), name: root }
}

/** The settings in the folder's book.yaml, if it has one. */
export function findBookFile(files: Files): { path: string, book: BookFile, problems: string[] } | undefined {
  const path = [...files.keys()].find(path => /^book\.ya?ml$/i.test(baseName(path)) && !folderOf(path))
  return path === undefined ? undefined : { path, ...readBookFile(new TextDecoder().decode(files.get(path))) }
}

/** "The Lighthouse: A Novel" becomes "The Lighthouse - A Novel", which every system accepts as a file name. */
export const fileName = (title: string) => title.replace(/\s*:\s*/g, ' - ').replace(/[\\/*?"<>|\u0000-\u001F]+/g, '').replace(/\s+/g, ' ').trim().replace(/\.+$/, '').slice(0, 100) || 'book'
