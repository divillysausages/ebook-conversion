// Works out what's in the folder: which files are chapters and in what order, which image is the cover,
// and which file an image link means.
import type { ChapterEntry, Kind } from './settings.ts'

/** Files by path, relative to the book's folder and with forward slashes. */
export type Files = Map<string, Uint8Array>

export interface Source {
  files: Files
  /** The name of the folder, or of the file if it's just one. The title of last resort. */
  name: string
}

export const baseName = (path: string) => path.slice(path.lastIndexOf('/') + 1)
export const folderOf = (path: string) => path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''
export const extension = (path: string) => /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase() ?? ''
export const withoutExtension = (path: string) => path.replace(/\.[a-z0-9]+$/i, '')

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })

/** File name order, with 2 before 10. Folders are in between the files, by their own names. */
export function compareNames(a: string, b: string): number {
  const [left, right] = [a, b].map(path => withoutExtension(path).split('/')) as [string[], string[]]
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    const order = collator.compare(left[i]!, right[i]!)
    if (order) return order
  }
  // "part-one.md" comes before the files in "part-one"
  return left.length - right.length || (a < b ? -1 : a > b ? 1 : 0)
}

/** Left out of the book: hidden files, build output, and the readme that a repository usually has. */
export function isIgnored(path: string): boolean {
  const parts = path.split('/')
  const folders = parts.slice(0, -1)
  const name = parts.at(-1)!
  return parts.some(part => part.startsWith('.') || part === '__MACOSX')
    || folders.some(folder => /^(node_modules|bin|out|dist|build|output)$/i.test(folder))
    || name.startsWith('~$') // Word's lock files
    || /^(readme|license|licence|changelog|contributing)(\.[a-z]+)?$/i.test(name)
}

const TEXT = ['md', 'markdown', 'docx']
export const IMAGES = ['jpg', 'jpeg', 'png', 'gif', 'svg', 'webp']
export const FONTS = ['ttf', 'otf']

export const isText = (path: string) => TEXT.includes(extension(path))
export const isImage = (path: string) => IMAGES.includes(extension(path))
export const isFont = (path: string) => FONTS.includes(extension(path))

/** What a book can use from a folder. */
export const isUseful = (path: string) => !isIgnored(path) && (isText(path) || isImage(path) || isFont(path) || isBookFile(path))
export const isBookFile = (path: string) => /^book\.ya?ml$/i.test(path)

/** Files that all sit in one folder, as when a folder is dropped or zipped, lose that folder. It names the book. */
export function withoutRoot(files: Files): Source {
  const roots = new Set([...files.keys()].map(path => path.split('/')[0]!))
  const [root] = roots
  if (root === undefined || roots.size > 1 || files.has(root)) return { files, name: files.size === 1 ? withoutExtension(baseName([...files.keys()][0]!)) : '' }
  return { files: new Map([...files].map(([path, bytes]) => [path.slice(root.length + 1), bytes])), name: root }
}

/** "The Lighthouse: A Novel" becomes "The Lighthouse - A Novel", which every system accepts as a file name. */
export const fileName = (title: string) => title.replace(/\s*:\s*/g, ' - ').replace(/[\\/*?"<>|\u0000-\u001F]+/g, '').replace(/\s+/g, ' ').trim().replace(/\.+$/, '').slice(0, 100) || 'book'

const COUNT = String.raw`(\d+|[ivxlc]+|one|two|three|four|five|six|seven|eight|nine|ten)`

/** What a section is, from its file name or title. The front matter is in the order it goes in. */
const NAMES: [RegExp, Kind][] = [
  [/^(copyright( page| notice)?|colophon|imprint|legal( notice)?)$/, 'copyright'],
  [/^dedication$/, 'dedication'],
  [/^epigraph$/, 'epigraph'],
  [/^(foreword|preface|introduction|acknowledge?ments?|authors? note|(a )?note (from|to) the (author|reader)|dramatis personae|(cast|list) of characters|characters|maps?|front ?matter|praise( for .*)?)$/, 'front'],
  [/^(prologue|prelude|interlude|intermission|epilogue|coda)\b/, 'unnumbered'],
  [new RegExp(`^part ${COUNT}\\b`), 'part'],
  [/^(afterword|about( the authors?| me| us)?|thank ?you|thanks|appendix( \w+)?|glossary|(end ?)?notes|bibliography|references|index|back ?matter|coming soon)$/, 'back'],
  [/^(newsletter|insiders?|mailing list|also by\b.*|(other|more) (books|titles)\b.*|reading group\b.*|(book club|discussion) questions|(.* )?(excerpt|sample|preview|teaser)( chapter)?( \d+)?)$/, 'back'],
]

/** "03_The-Lighthouse" and "ThankYou2" become "03 the lighthouse" and "thank you 2". */
export function plainName(name: string): string {
  return name.replace(/['’]/g, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([a-zA-Z])(\d)/g, '$1 $2').replace(/[-_.\s]+/g, ' ').trim().toLowerCase()
}

export function kindFromName(name: string): Kind | undefined {
  const plain = plainName(name)
  const bare = plain.replace(/^\d+ /, '') // "00 dedication"
  return NAMES.find(([pattern]) => pattern.test(plain) || pattern.test(bare))?.[1]
}

/** "Chapter 7", "07-the-door", "ch7": a file that is plainly part of the story. */
const looksNumbered = (name: string) => /^((chapter|chap|ch|scene) )?\d+/.test(plainName(name))

export const isFront = (kind: Kind) => ['copyright', 'dedication', 'epigraph', 'front'].includes(kind)

/** Pages without a title of their own. */
export const isQuiet = (kind: Kind) => ['copyright', 'dedication', 'epigraph'].includes(kind)

export const isStory = (kind: Kind) => ['chapter', 'unnumbered', 'part'].includes(kind)

/** The line of the chapter list that isn't a file, but the place of the contents page. */
export const CONTENTS_PAGE = 'contents page'

/** If the chapter list doesn't say where the contents page goes, it's before the first of these. */
export const isAfterContents = ({ kind, title, number }: { kind: Kind, title: { length: number }, number?: number }) => !isQuiet(kind) && (title.length > 0 || number !== undefined)

/** The order to use when book.yaml doesn't give one. */
export function defaultOrder(paths: string[]): Required<Pick<ChapterEntry, 'file' | 'kind'>>[] {
  const sorted = paths.filter(isText).filter(path => !isCoverPage(path)).sort(compareNames)
  let storyIsOver = false
  const entries = sorted.map(file => {
    const name = withoutExtension(baseName(file))
    let kind = kindFromName(name)
    // Once the epilogue has gone by, a file with an unfamiliar name is back matter rather than another chapter
    if (/^(\d+ )?epilogue/.test(plainName(name))) storyIsOver = true
    kind ??= storyIsOver && !looksNumbered(name) ? 'back' : 'chapter'
    return { file, kind }
  })
  // Files that are numbered from the start are already in order. Otherwise names decide: front, story, back.
  if (sorted.every(file => /^\d/.test(baseName(file)))) return entries
  const place = ({ file, kind }: { file: string, kind: Kind }) => {
    const name = plainName(withoutExtension(baseName(file)))
    if (isFront(kind)) return NAMES.findIndex(([, k]) => k === kind)
    if (/^prologue|^prelude/.test(name)) return 10
    if (/^epilogue|^coda/.test(name)) return 12
    return kind === 'back' ? 13 : 11
  }
  return entries.map((entry, i) => ({ entry, i })).sort((a, b) => place(a.entry) - place(b.entry) || a.i - b.i).map(({ entry }) => entry)
}

const isCoverPage = (path: string) => /^((front|book) )?cover( page)?$/.test(plainName(withoutExtension(baseName(path))))

export interface Order {
  chapters: (ChapterEntry & { kind: Kind })[]
  /** How many chapters come before the contents page, if the list says where it goes. */
  contentsAt?: number
  /** The list as the author wrote it, but with the exact path of each file. Without one, it's the usual order. */
  exact: ChapterEntry[]
  leftOut: string[]
  missing: string[]
}

/** Applies the chapter list from book.yaml, if there is one. It decides exactly what's in the book. */
export function orderChapters(paths: string[], listed?: ChapterEntry[]): Order {
  const usual = defaultOrder(paths)
  if (!listed?.length) return { chapters: usual, exact: usual.map(({ file }) => ({ file })), leftOut: [], missing: [] }
  const texts = paths.filter(isText)
  const kinds = new Map(usual.map(({ file, kind }) => [file, kind]))
  const chapters: Order['chapters'] = []
  let contentsAt: number | undefined
  const exact: ChapterEntry[] = []
  const missing: string[] = []
  for (const entry of listed) {
    const file = findFile(entry.file, '', texts) ?? texts.find(path => withoutExtension(path).toLowerCase() === entry.file.toLowerCase())
    if (file) {
      chapters.push({ ...entry, file, kind: entry.kind ?? kinds.get(file) ?? 'chapter' })
      exact.push({ ...entry, file })
    } else if (!/^((table of )?contents( page)?|toc)$/.test(plainName(entry.file))) missing.push(entry.file)
    else if (contentsAt === undefined) {
      contentsAt = chapters.length
      exact.push({ file: CONTENTS_PAGE })
    }
  }
  const used = new Set(chapters.map(({ file }) => file))
  return { chapters, ...contentsAt !== undefined && { contentsAt }, exact, missing, leftOut: usual.map(({ file }) => file).filter(file => !used.has(file)) }
}

/**
 * Finds the file that a link in a chapter means. Links are relative to the chapter's folder, but people also write
 * them relative to the book's folder, with other capitals (which Windows accepts) or, in some apps, as a bare name.
 */
export function findFile(link: string, fromFolder: string, paths: Iterable<string>): string | undefined {
  const all = [...paths]
  let target = link.replace(/[?#].*$/, '').replaceAll('\\', '/')
  try {
    target = decodeURIComponent(target)
  } catch { /* Not encoded: use it as it is */ }
  const fromRoot = target.startsWith('/')
  const candidates = [...fromRoot ? [] : [joinPath(fromFolder, target)], joinPath('', target)]
  for (const candidate of candidates) if (candidate !== undefined && all.includes(candidate)) return candidate
  for (const candidate of candidates) {
    const match = candidate !== undefined && all.find(path => path.toLowerCase() === candidate.toLowerCase())
    if (match) return match
  }
  // On phones a folder can't always be picked, so loose files arrive without their folders
  const name = baseName(target).toLowerCase()
  const sameName = all.filter(path => baseName(path).toLowerCase() === name)
  return name && sameName.length === 1 ? sameName[0] : undefined
}

/** Joins and tidies a path. Returns undefined if it leaves the book's folder. */
export function joinPath(folder: string, path: string): string | undefined {
  const parts: string[] = []
  for (const part of [...path.startsWith('/') ? [] : folder.split('/'), ...path.split('/')]) {
    if (part === '..') {
      if (!parts.length) return undefined
      parts.pop()
    } else if (part && part !== '.') parts.push(part)
  }
  return parts.join('/')
}

/** Any image is the cover if it's named that way. Otherwise it's an image that no chapter uses. */
export function findCover(paths: string[], usedInChapters: Set<string>): string | undefined {
  const images = paths.filter(path => isImage(path) && !/\bbar ?code\b/.test(plainName(withoutExtension(baseName(path))))).sort((a, b) => a.split('/').length - b.split('/').length || compareNames(a, b))
  const named = (path: string) => plainName(withoutExtension(baseName(path)))
  return images.find(path => /^((front|book) )?cover$/.test(named(path)))
    ?? images.find(path => !usedInChapters.has(path) && /\bcover\b/.test(named(path)) && !/\bback\b/.test(named(path)))
    ?? images.find(path => !usedInChapters.has(path) && /(^|\/)covers?$/i.test(folderOf(path)))
    ?? images.find(path => !usedInChapters.has(path) && !/\b(back|backcover|author|logo|ornament|scene)\b/.test(named(path)))
}

export const findBackCover = (paths: string[]) => paths.filter(isImage).sort(compareNames).find(path => /^(back ?cover|cover back)$/.test(plainName(withoutExtension(baseName(path)))))

/** It can have its number in its name, as in "barcode-9780306406157". */
export const findBarcode = (paths: string[]) => paths.filter(isImage).sort(compareNames).find(path => /^((isbn|ean) )?bar ?code( isbn| ean)?( \d+)*$/.test(plainName(withoutExtension(baseName(path)))))

/** "the-red-headed-league" becomes "The Red Headed League". A name with capitals is left alone. */
export function titleFromName(name: string): string {
  const words = name.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim()
  return /[A-Z]/.test(words) ? words : words.replace(/(^|\s)(\S)/g, (_, space: string, letter: string) => space + letter.toUpperCase())
}

/** "03-the-lighthouse.md" is called "The Lighthouse", and "chapter1.md" is "Chapter 1". */
export function nameToTitle(file: string): string {
  const name = withoutExtension(baseName(file)).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([a-zA-Z])0*(\d)/g, '$1 $2')
  return titleFromName(name.replace(/^\d+[-_.\s]+(?=\D)/, '').replace(/^0+(?=\d)/, ''))
}

export type ImageType = 'jpeg' | 'png' | 'gif' | 'webp' | 'svg'

/**
 * What an image really is, whatever its name says, and its size in pixels. Undefined if it's damaged, or in a format
 * that e-readers or Typst can't show.
 */
export function readImage(bytes: Uint8Array): { type: ImageType, width: number, height: number } | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const tag = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4))
  const found = (type: ImageType, width: number, height: number) => width > 0 && height > 0 ? { type, width, height } : undefined
  /** A download that was cut off has a size, but no end. */
  const endsWith = (from: number, ...end: number[]) => {
    for (let at = bytes.length - end.length; at >= from; at--) if (end.every((byte, i) => bytes[at + i] === byte)) return true
    return false
  }
  try {
    if (tag(0) === '\x89PNG' && endsWith(33, 0x49, 0x45, 0x4E, 0x44)) return found('png', view.getUint32(16), view.getUint32(20))
    if (tag(0) === 'GIF8') return found('gif', view.getUint16(6, true), view.getUint16(8, true))
    if (tag(0) === 'RIFF' && tag(8) === 'WEBP' && view.getUint32(4, true) + 8 <= bytes.length) {
      if (tag(12) === 'VP8X') return found('webp', (view.getUint32(24, true) & 0xFFFFFF) + 1, (view.getUint32(26, true) >>> 8) + 1)
      if (tag(12) === 'VP8L') return found('webp', (view.getUint32(21, true) & 0x3FFF) + 1, (view.getUint32(21, true) >>> 14 & 0x3FFF) + 1)
      return found('webp', view.getUint16(26, true) & 0x3FFF, view.getUint16(28, true) & 0x3FFF)
    }
    if (view.getUint16(0) === 0xFFD8) {
      // The size is in the first "start of frame" segment
      for (let at = 2; ;) {
        const marker = view.getUint16(at)
        if (marker >= 0xFFC0 && marker <= 0xFFCF && ![0xFFC4, 0xFFC8, 0xFFCC].includes(marker)) {
          return endsWith(at, 0xFF, 0xD9) ? found('jpeg', view.getUint16(at + 7), view.getUint16(at + 5)) : undefined
        }
        at += marker >> 8 === 0xFF && marker !== 0xFFFF ? 2 + view.getUint16(at + 2) : 1
      }
    }
  } catch {
    return undefined // It ends too soon
  }
  const svg = /<svg\b[^>]*>/i.exec(new TextDecoder().decode(bytes.subarray(0, 8192)))?.[0]
  if (!svg || !/<\/svg>\s*$/i.test(new TextDecoder().decode(bytes.subarray(-200)))) return undefined
  const box = /viewBox\s*=\s*["']\s*[\d.-]+[\s,]+[\d.-]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(svg)
  const side = (name: string) => Number(new RegExp(`\\s${name}\\s*=\\s*["']([\\d.]+)`, 'i').exec(svg)?.[1])
  return found('svg', side('width') || Number(box?.[1]) || 300, side('height') || Number(box?.[2]) || 150)
}
