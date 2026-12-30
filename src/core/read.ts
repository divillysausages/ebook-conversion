// Turns the files into a book: sections in order, each with a clean document tree, and the images they use.
import { clean, dropStart, everyNode, isEmptyLine, isPageBreak, loneImage, plainText, rebuild, text, type Attributes, type Document, type Node } from './ast.ts'
import { baseName, extension, findBackCover, findBarcode, findCover, findFile, folderOf, isAfterContents, isFont, isFront, isIgnored, isQuiet, isStory, isText, kindFromName, nameToTitle, orderChapters, plainName, readImage, titleFromName, withoutExtension, type Files, type Source } from './files.ts'
import { builtIn, readFont, type FontDetails } from './fonts.ts'
import { inspect } from './images.ts'
import { readIsbn, withoutLabel } from './isbn.ts'
import { PandocError, type Pandoc } from './pandoc.ts'
import { complete, isBarcodeChoice, languageCode, pageSize, SETTINGS, toPoints, type BookFile, type ChapterEntry, type Kind, type Placement, type Settings } from './settings.ts'
import { splitNumber, wordsFor } from './words.ts'

export interface Section {
  id: string
  /** Where it came from. The copyright page can be made from the settings. */
  file?: string
  kind: Kind
  /** Chapters only. */
  number?: number
  /** Parts only: "Part One", if that's how the title starts. */
  label?: string
  /** Without its number, so it can be empty. */
  title: Node[]
  /** The title as the author wrote it, or else from the name of the file. Lists of chapters need it if the number is all there is, and the numbers are turned off. */
  heading: string
  /** Full-page images that come before the title. */
  before: Node[]
  blocks: Node[]
  /** Whether it's listed on the contents page. */
  listed: boolean
}

export interface Picture { path: string, bytes: Uint8Array, width: number, height: number }

export interface CoverImage {
  name: string
  bytes: Uint8Array
  /** How much of it is for the printer to cut off, in points: at the left, at the right, and at both the top and the bottom. */
  bleed: [left: number, right: number, ends: number]
}

/** A font that the author put in the folder. */
export interface OwnFont extends FontDetails { files: Uint8Array[] }

export interface Book {
  settings: Settings
  sections: Section[]
  /** The contents page goes before this section, or after all of them. Missing if there isn't one. */
  contents?: number
  /** By the simple name that the document tree uses. */
  pictures: Map<string, Picture>
  cover?: CoverImage
  /** Only for the cover for print. */
  back?: CoverImage
  /** Goes on the back of the cover for print. If there's no image, `settings.barcode` says what to do. */
  barcode?: CoverImage
  /** The description, for the back of the cover for print. The details of the EPUB and the PDF only take plain text. */
  blurb: { blocks: Node[], text: string }
  fonts: OwnFont[]
  /** Images that aren't in the book, and why. */
  skipped: string[]
  /** Other things the author should know. */
  notes: string[]
}

/** One file as Pandoc read it. Settings don't change it, so the web page keeps it between previews. */
export interface Parsed { file: string, document: Document, media: Files }

const MARKDOWN = 'markdown-implicit_figures-tex_math_dollars-citations-example_lists-raw_tex-native_divs-native_spans-blank_before_header+autolink_bare_uris+wikilinks_title_after_pipe'

export function parseFile(pandoc: Pandoc, file: string, bytes: Uint8Array, smart: boolean): Parsed {
  if (isPointer(bytes)) throw new Error(`${file} can't be read: ${IN_LFS}`)
  if (extension(file) === 'docx') {
    try {
      const { stdout, files } = pandoc.convert({ from: 'docx+empty_paragraphs', to: 'json', 'input-files': ['in.docx'], 'extract-media': 'media' }, '', new Map([['in.docx', bytes]]))
      return { file, document: JSON.parse(stdout), media: files }
    } catch (error) {
      if (!(error instanceof PandocError)) throw error
      throw new Error(`${file} can't be read. It may be damaged, or locked with a password. Open it in Word, and save it as a new Word document (.docx).`)
    }
  }
  const markdown = decode(bytes)
    // Obsidian's way of adding an image
    .replace(/!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g, '![](<$1>)')
    // Centred stars would be a list inside a list
    .replace(/^[ \t]*<center>[\s*#~•-]+<\/center>[ \t]*$/gim, '\n***\n')
  const { stdout } = pandoc.convert({ from: MARKDOWN + (smart ? '+smart' : '-smart'), to: 'json' }, markdown)
  return { file, document: JSON.parse(stdout), media: new Map() }
}

/** A new line in the description is a new line on the cover as well. */
export function parseBlurb(pandoc: Pandoc, { description, language, 'smart-quotes': smart }: Settings): Book['blurb'] {
  if (!description) return { blocks: [], text: '' }
  const { stdout } = pandoc.convert({ from: `${MARKDOWN}+hard_line_breaks${smart ? '+smart' : '-smart'}`, to: 'json' }, description)
  const document: Document = JSON.parse(stdout)
  document.blocks = clean(document.blocks, { language, smart, word: false })
  return { blocks: document.blocks, text: pandoc.convert({ from: 'json', to: 'plain', wrap: 'none' }, JSON.stringify(document)).stdout.trim() }
}

/** Git leaves these small files in place of the real ones if they're in Git LFS and it hasn't fetched them. */
const isPointer = (bytes: Uint8Array) => bytes.length < 1000 && decode(bytes).startsWith('version https://git-lfs')
const IN_LFS = 'it\'s in Git LFS, and hasn\'t been downloaded. Run "git lfs pull", or add "lfs: true" to the checkout step of a GitHub Action.'
const cantRead = (image: Uint8Array) => isPointer(image) ? IN_LFS : 'it\'s damaged, or not a kind of image that books can use. Save it as a JPEG or PNG.'

/** Most files are UTF-8, but some Windows programs write other encodings, which would garble quotes and accents. */
function decode(bytes: Uint8Array): string {
  const start = bytes[0]! << 8 | bytes[1]!
  try {
    return new TextDecoder(start === 0xFFFE ? 'utf-16le' : start === 0xFEFF ? 'utf-16be' : 'utf-8', { fatal: true }).decode(bytes)
  } catch {
    // Some versions of Node leave out this part of the encoding, which has the quotes and dashes (nodejs/node#56542)
    return new TextDecoder('windows-1252').decode(bytes).replace(/[\x80-\x9F]/g, character => WINDOWS[character.charCodeAt(0) - 0x80]!)
  }
}
const WINDOWS = '€\x81‚ƒ„…†‡ˆ‰Š‹Œ\x8DŽ\x8F\x90‘’“”•–—˜™š›œ\x9DžŸ'

/** The files to read, in the order of the book. */
export function chapterFiles(files: Files, listed?: ChapterEntry[]) {
  return orderChapters([...files.keys()].filter(path => !isIgnored(path)), listed)
}

export function assemble(source: Source, { settings: chosen, chapters: listed, images: placements = {} }: BookFile, parsed: Map<string, Parsed>): Omit<Book, 'blurb'> {
  const paths = [...source.files.keys()].filter(path => !isIgnored(path))
  const { chapters, contentsAt, leftOut, missing } = orderChapters(paths, listed)
  const notes = missing.map(file => `${file} is in book.yaml's chapter list, but not in the folder.`)
  if (leftOut.length) notes.push(`Not in book.yaml's chapter list, so left out: ${leftOut.join(', ')}.`)

  // Details from a file with nothing but metadata, or from a Word document, stand in for book.yaml
  const entries = chapters.map((entry, place) => ({ ...entry, place, ...parsed.get(entry.file)! })).filter(({ document }) => document)
  const written = entries.filter(({ document }) => document.blocks.length)
  const only = written.length === 1 ? written[0] : undefined
  const found: Partial<Settings> = {}
  for (const { document } of [...entries.filter(entry => !written.includes(entry)), ...only ? [only] : []]) Object.assign(found, details(document.meta), { ...found })
  if (only) found.title ??= titleHeading(only.document.blocks)
  const given = Object.entries(chosen).filter(([key, value]) => value !== '' || !(key in found))
  const settings = complete({ ...found, ...Object.fromEntries(given) })
  settings.title ||= titleFromName(source.name) || 'Untitled'
  settings.language = languageCode(settings.language) ?? 'en'
  const fonts = ownFonts(source.files, notes)
  checkFonts(settings, fonts, notes)

  // Every link to an image is replaced by a simple name, which both formats and every system can handle
  const pictures = new Map<string, Picture>()
  const skipped: string[] = []
  const names = new Map<string, string>()
  const addPicture = (path: string, bytes: Uint8Array): string | undefined => {
    const image = readImage(bytes)
    if (!image) return undefined
    const name = names.get(path) ?? `image${names.size + 1}.${image.type === 'jpeg' ? 'jpg' : image.type}`
    names.set(path, name)
    pictures.set(name, { path, bytes, width: image.width, height: image.height })
    return name
  }

  const sections: Section[] = []
  const origins: { file: string, place: number, contents?: boolean }[] = []
  const anchors = new Map<string, string>() // "file#id" to the id in the book
  for (const entry of written) {
    const media = new Map([...entry.media].map(([path, bytes]) => [`${entry.file}/${path.replace(/^media\//, '')}`, bytes]))
    const usePicture = (node: Node): Node[] => {
      const [attr, alt, [url]] = node.c as [Attributes, Node[], [string, string]]
      const skip = (reason: string) => {
        skipped.push(`${shortUrl(url)} in ${baseName(entry.file)}: ${reason}`)
        return []
      }
      const inline = /^data:image\/[^,]*;base64,(.*)$/s.exec(url)
      if (/^[a-z]{2,}:/i.test(url) && !inline) return skip('it\'s on the web. Save it in the book\'s folder and link to it there.')
      const path = inline ? `${entry.file}/${url.length}-${url.slice(-24)}` : extension(entry.file) === 'docx' ? `${entry.file}/${url.replace(/^media\//, '')}` : findFile(url, folderOf(entry.file), source.files.keys())
      if (inline && !media.has(path!)) {
        const bytes = Uint8Array.from(atob(inline[1]!.replace(/\s/g, '')), char => char.charCodeAt(0))
        media.set(path!, bytes)
        entry.media.set(path!.slice(entry.file.length + 1), bytes) // The next time, it's known to be the same image
      }
      const bytes = path === undefined ? undefined : media.get(path) ?? source.files.get(path)
      if (!bytes) return skip('it isn\'t in the folder.')
      const placement = placements[path!] ?? placementFrom(attr[1], path!)
      if (placement === 'leave out') return []
      const name = addPicture(path!, bytes)
      if (!name) return skip(cantRead(bytes))
      return [{ t: 'Image', c: [[attr[0], [placement.replace(' ', '-'), ...attr[1].filter(name => name === 'captioned')], attr[2]], alt, [name, '']] }]
    }

    const cleaned = clean(entry.document.blocks, { language: settings.language, smart: settings['smart-quotes'], word: extension(entry.file) === 'docx' })
    const withPictures = rebuild(cleaned, {
      inlines: nodes => nodes.some(({ t }) => t === 'Image') ? nodes.flatMap(node => node.t === 'Image' ? usePicture(node) : [node]) : nodes,
      blocks: nodes => nodes.filter(node => !((node.t === 'Para' || node.t === 'Plain') && !node.c.length)),
    })
    const parts = splitChapters(withPictures)
    if (entry === only && settings['title-page'] && isTitlePage(parts, settings.title)) {
      while (parts.length > 1 && isTitlePage(parts, settings.title)) parts.shift()
      notes.push(`I left out the title page in ${baseName(entry.file)}, as the book makes its own.`)
    }
    parts.forEach((part, i) => {
      const id = `s${sections.length + 1}`
      const own = i === 0 ? entry.title ?? ((parts.length === 1 && !part.heading && metaText(entry.document.meta.title)) || undefined) : undefined
      const heading = own ?? (part.heading ? plainText(part.heading) : parts.length === 1 ? nameToTitle(entry.file) : '')
      // A file is what its name or the chapter list says. In a file with many chapters, each title decides.
      const kind = (i === 0 && entry.kind !== 'chapter' && parts.length === 1 ? entry.kind : kindFromName(heading)) ?? (heading ? 'chapter' : 'front')
      for (const old of part.ids) anchors.set(`${entry.file}#${old}`, old === part.headingId ? id : `${id}-${old}`)
      if (i === 0) anchors.set(`${entry.file}#`, id)
      sections.push({
        id, file: entry.file, kind, heading: heading.trim(), before: part.before,
        title: own === undefined && part.heading ? part.heading : heading ? [text(heading.trim())] : [],
        blocks: part.blocks, listed: true,
      })
      origins.push({ file: entry.file, place: entry.place, contents: entry.contents })
    })
  }
  settleKinds(sections)
  breakScenes(sections)
  number(sections)
  sections.forEach((section, i) => {
    // The chapters of an excerpt from another book are often just numbers
    section.listed = origins[i]!.contents ?? !(isQuiet(section.kind) || (section.kind === 'back' && isJustNumber(section)))
  })
  const next = sections[contentsAt === undefined ? sections.findIndex(isAfterContents) : origins.findIndex(({ place }) => place >= contentsAt)]
  if (!sections.some(({ kind }) => kind === 'copyright') && (settings.rights || settings.isbn)) sections.unshift(copyrightPage(settings))
  const contents = !settings['contents-page'] || !sections.some(section => isOnContents(section, settings)) ? undefined : next ? sections.indexOf(next) : sections.length
  if (contents !== undefined && contents > sections.findIndex(({ kind }) => isStory(kind))) notes.push('The contents page comes after the start of the story. In the e-book it stays before it, as Amazon asks for that.')

  sections.filter(({ id }) => id !== 'copyright').forEach((section, i) => {
    const { id } = section
    const { file } = origins[i]!
    const resolve = (url: string): string | undefined => {
      if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(url)) return url
      const [path, anchor = ''] = url.split('#') as [string, string?]
      const target = path ? findFile(path, folderOf(file), paths.filter(isText)) : file
      const found = target && (anchors.get(`${target}#${anchor}`) ?? (path ? anchors.get(`${target}#`) : undefined))
      return found ? `#${found}` : undefined
    }
    section.blocks = rebuild(section.blocks, {
      // A link that leads nowhere would be an error in an EPUB, so it goes back to being words
      inlines: nodes => nodes.flatMap(node => {
        if (node.t === 'Span' && node.c[0][0]) return [{ t: 'Span', c: [[`${id}-${node.c[0][0]}`, ...node.c[0].slice(1)], node.c[1]] }]
        if (node.t !== 'Link') return [node]
        const url = resolve(node.c[2][0])
        return url ? [{ t: 'Link', c: [node.c[0], node.c[1], [url, '']] }] : node.c[1]
      }),
      blocks: nodes => nodes.map(node => node.t === 'Header' || node.t === 'Div' ? withId(node, id) : node),
    })
  })

  /** The image that's set, or else the usual one. */
  const coverFrom = (key: 'cover' | 'back-cover' | 'barcode', usual: string | undefined): CoverImage | undefined => {
    const wanted = settings[key]
    const path = /^none$/i.test(wanted) ? undefined : wanted ? source.files.has(wanted) ? wanted : findFile(wanted, '', source.files.keys()) : usual
    const bytes = source.files.get(path ?? '')
    const image = bytes && readImage(bytes)
    const name = key.replace('-', ' ')
    if (bytes && !image) skipped.push(`${path}, the ${name}: ${cantRead(bytes)}`)
    else if (!bytes && wanted && !/^none$/i.test(wanted)) skipped.push(`${wanted}, the ${name}: it isn't in the folder.`)
    settings[key] = image ? path! : ''
    return image && { name: `${key}.${image.type === 'jpeg' ? 'jpg' : image.type}`, bytes, bleed: key === 'barcode' ? [0, 0, 0] : bleedIn(bytes, key === 'cover', settings) }
  }
  const isbn = settings.isbn && readIsbn(settings.isbn)
  if (isbn && 'problem' in isbn) notes.push(`The e-book doesn't say what its ISBN is: ${isbn.problem}.`)
  const ownBarcode = findBarcode(paths)
  const choice = isBarcodeChoice(settings.barcode) ? settings.barcode : undefined
  if (choice === 'isbn' && ownBarcode) notes.push(`${ownBarcode} isn't used, as the settings ask for a barcode made from the ISBN.`)
  const barcode = choice ? undefined : coverFrom('barcode', ownBarcode)
  const cover = coverFrom('cover', findCover(paths, new Set([...[...pictures.values()].map(({ path }) => path), settings.barcode])))
  const back = coverFrom('back-cover', findBackCover(paths))
  return { settings, sections, pictures, fonts, skipped, notes, ...contents !== undefined && { contents }, ...cover && { cover }, ...back && { back }, ...barcode && { barcode } }
}

/**
 * An image that's made for print often has bleed of its own, which shows in its shape. It can also have none at the
 * spine: the left of the front, and the right of the back.
 */
function bleedIn(bytes: Uint8Array, front: boolean, settings: Settings): CoverImage['bleed'] {
  const { pixels, dpi } = inspect(bytes)
  const [width, height] = pageSize(settings['page-size'])!
  const chosen = toPoints(settings['cover-image-bleed'])
  const choices = (chosen === undefined ? [0, toPoints(settings.bleed) || 9, 9, toPoints('3mm')!] : [chosen])
    .flatMap((bleed): CoverImage['bleed'][] => [[bleed, bleed, bleed], front ? [0, bleed, bleed] : [bleed, 0, bleed]])
    .map(bleed => {
      const [left, right, ends] = bleed
      const wide = width + left + right
      // Square pages keep their shape with bleed around them, but the file may say how large the image should be
      return { bleed, off: Math.round(Math.abs(pixels[0] / pixels[1] / (wide / (height + 2 * ends)) - 1) * 1e4), size: Math.abs(pixels[0] / dpi * 72 / wide - 1) < 0.005 ? 0 : 1 }
    })
    .sort((a, b) => a.off - b.off || a.size - b.size)
  const [{ bleed, off }] = choices as [typeof choices[number]]
  return chosen !== undefined || off <= 10 ? bleed : [0, 0, 0]
}

export const contentsTitle = (settings: Settings) => settings['contents-title'] || wordsFor(settings.language).contents

/** Whether the contents page lists it. */
export const isOnContents = ({ listed, title, number, kind }: Section, settings: Settings) => listed && (title.length > 0 || number !== undefined) && (settings['contents-extras'] || isStory(kind))

function withId(node: Node, section: string): Node {
  const at = node.t === 'Header' ? 1 : 0
  const [id, ...rest] = node.c[at] as Attributes
  const c = [...node.c]
  c[at] = [id ? `${section}-${id}` : '', ...rest]
  return { t: node.t, c }
}

export const isJustNumber = ({ heading }: Section) => /^[\divxlc]+\.?$/i.test(heading)

/** Fonts by family, from the files in the folder. */
export function ownFonts(files: Files, notes: string[] = []): OwnFont[] {
  const families = new Map<string, OwnFont>()
  for (const [path, bytes] of files) {
    if (!isFont(path)) continue
    const font = readFont(bytes)
    if (!font) notes.push(`${path} isn't a font I can read.`)
    else if (font.variable) notes.push(`${path} is a variable font, which I can't use yet. The font's download usually has a "static" folder with a file for each style.`)
    else {
      const key = font.family.toLowerCase()
      const family = families.get(key) ?? { ...font, files: [] }
      family.smallCaps ||= font.smallCaps
      family.files.push(bytes)
      families.set(key, family)
    }
  }
  return [...families.values()]
}

/** A font that isn't there would silently become another one. */
function checkFonts(settings: Settings, own: OwnFont[], notes: string[]) {
  for (const key of ['font', 'chapter-font', 'drop-cap-font'] as const) {
    const name = settings[key]
    const family = name && (own.find(font => font.family.toLowerCase() === name.trim().toLowerCase()) ?? builtIn(name))?.family
    if (name && !family) notes.push(`There's no font called "${name}", so I used ${key === 'font' ? 'Merriweather' : 'the font of the text'}. To use your own font, put its .ttf or .otf files in the book's folder.`)
    settings[key] = family || (key === 'font' ? SETTINGS.find(setting => setting.key === 'font')!.default as string : '')
  }
}

const shortUrl = (url: string) => url.startsWith('data:') ? 'An embedded image' : url.length > 80 ? `${url.slice(0, 77)}...` : url

const metaText = (node?: Node): string => !node ? '' : node.t === 'MetaString' ? node.c : node.t === 'MetaInlines' ? plainText(node.c) : node.t === 'MetaBlocks' ? node.c.map((block: Node) => plainText([block])).join('\n\n') : node.t === 'MetaBool' ? String(node.c) : ''

/** The names Pandoc uses for these are a little different from book.yaml's. */
function details(meta: Document['meta']): Partial<Settings> {
  const people = (node?: Node): string => !node ? '' : node.t === 'MetaList' ? node.c.map(people).filter(Boolean).join(', ') : node.t === 'MetaMap' ? metaText(node.c.text ?? node.c.name) : metaText(node)
  const found = {
    title: metaText(meta.title), subtitle: metaText(meta.subtitle), author: people(meta.author) || people(meta.creator),
    language: metaText(meta.lang ?? meta.language), publisher: metaText(meta.publisher), rights: metaText(meta.rights ?? meta.copyright),
    date: metaText(meta.date), description: metaText(meta.description), cover: metaText(meta['cover-image'] ?? meta.cover),
  }
  return Object.fromEntries(Object.entries(found).filter(([, value]) => value))
}

/** Where a use of an image goes. usePicture leaves this on the image as its class. */
export const placementOf = (image: Node) => (image.c[0] as Attributes)[1][0]!.replace('-', ' ') as Placement

/** The words to print under an image, if any. There's no room for them if it runs to the edges. */
export const captionOf = (image: Node, settings: Settings): Node[] => ['in the text', 'text area'].includes(placementOf(image)) && (settings['image-captions'] || (image.c[0] as Attributes)[1].includes('captioned')) ? image.c[1] : []

/** Images can be placed with a class in Markdown, or by naming the file. */
function placementFrom(classes: string[], path: string): Placement {
  const name = plainName(withoutExtension(baseName(path)))
  if (classes.includes('text-area') || /\btext ?area\b/.test(name)) return 'text area'
  if (classes.includes('full-page') || /\b(full|single) ?page\b/.test(name)) return 'full page'
  if (classes.includes('double-page') || /\b(double|two) ?page\b/.test(name)) return 'double page'
  return 'in the text'
}

interface Part { heading?: Node[], headingId?: string, ids: string[], before: Node[], blocks: Node[] }

const bare = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/** The book's title, if the file starts with it: a heading above the level of the chapters, which only it has. */
function titleHeading(blocks: Node[]): string | undefined {
  const headings = blocks.filter(({ t }) => t === 'Header')
  const [first] = headings
  const level = chapterLevel(blocks)
  if (!first || first.c[0] >= level || headings.filter(({ c }) => c[0] < level).length > 1) return undefined
  return plainText(first.c[2]).trim() || undefined
}

/** Many manuscripts start with the title and the author's details, which the book's own title page already has. */
function isTitlePage([first, second]: Part[], title: string): boolean {
  if (!first || !second || first.blocks.some(loneImage)) return false
  const words = bare(plainText([...first.heading ?? [], text(' '), ...first.blocks.flatMap(block => [block, text(' ')])]))
  return words.split(' ').length <= 60 && ` ${words} `.includes(` ${bare(title)} `) && (!first.heading || bare(plainText(first.heading)) === bare(title))
}

/** Most chapters are level 1 headings. Some manuscripts keep that level for the book's title, or skip it. */
function chapterLevel(blocks: Node[]): number {
  const headings = blocks.filter(({ t }) => t === 'Header')
  const levels = [...new Set(headings.map(({ c }) => c[0] as number))].sort((a, b) => a - b)
  const [top = 1, next] = levels
  const below = headings.filter(({ c }) => c[0] === next)
  const like = below.filter(({ c }) => /^(chapter\b|prologue|epilogue|\d+\b)/i.test(plainText(c[2])))
  return next && headings.filter(({ c }) => c[0] === top).every(({ c }) => !/^chapter\b|^\d+$/i.test(plainText(c[2]))) && like.length >= 2 && like.length >= below.length / 2 ? next : top
}

function splitChapters(blocks: Node[]): Part[] {
  const level = chapterLevel(blocks)
  const parts: Part[] = [{ ids: [], before: [], blocks: [] }]
  for (const node of blocks) {
    const part = parts.at(-1)!
    if (node.t === 'Header' && node.c[0] <= level) {
      const [, [id], heading] = node.c as [number, Attributes, Node[]]
      const fresh: Part = { heading, headingId: id, ids: [id], before: [], blocks: [] }
      // An image just before a title belongs to that chapter
      if (parts.length === 1 && !part.heading && part.blocks.every(block => loneImage(block) || isPageBreak(block))) {
        fresh.before = part.blocks.filter(loneImage)
        parts.pop()
      }
      parts.push(fresh)
      continue
    }
    for (const { t, c } of everyNode([node])) {
      const id = t === 'Header' ? c[1][0] : t === 'Span' || t === 'Div' ? c[0][0] : ''
      if (id) part.ids.push(id)
    }
    part.blocks.push(node.t === 'Header' ? { t: 'Header', c: [node.c[0] - level + 1, node.c[1], node.c[2]] } : node)
  }
  const chapterTitles = findPlainTitles(parts)
  return chapterTitles.filter(part => part.heading || part.blocks.length)
}

/** For authors who fill in the copyright line rather than write a page. */
function copyrightPage(settings: Settings): Section {
  const lines = [
    ...settings.rights ? [settings.rights] : [`© ${[/\d{4}/.exec(settings.date)?.[0], settings.author].filter(Boolean).join(' ')}`, wordsFor(settings.language).rights],
    settings.publisher, settings.isbn && `ISBN ${withoutLabel(settings.isbn)}`,
  ]
  return {
    id: 'copyright', kind: 'copyright', title: [text('Copyright')], heading: 'Copyright', before: [], listed: false,
    blocks: lines.filter(Boolean).map(line => ({ t: 'Para', c: [text(line as string)] })),
  }
}

const PLAIN_TITLE = /^(chapter\s+([\divxlc]+|[a-z]+(-[a-z]+)?)\b.{0,60}|prologue|epilogue)$/i

/** Many Word manuscripts have chapter titles that are just text in bold or capitals, not headings. */
function findPlainTitles(parts: Part[]): Part[] {
  const [only] = parts
  if (parts.length !== 1 || !only || only.heading) return parts
  const isTitle = (node: Node) => node.t === 'Para' && PLAIN_TITLE.test(plainText([node]).trim())
  if (only.blocks.filter(isTitle).length < 2) return parts
  const found: Part[] = [{ ids: only.ids, before: [], blocks: [] }]
  for (const node of only.blocks) {
    if (isTitle(node)) found.push({ heading: [text(plainText([node]).trim())], ids: [], before: [], blocks: [] })
    else found.at(-1)!.blocks.push(node)
  }
  return found
}

/** Titles alone can mislead: "Acknowledgements" after the story is back matter, not front matter. */
function settleKinds(sections: Section[]) {
  const first = sections.findIndex(({ kind }) => kind === 'chapter' || kind === 'part' || kind === 'unnumbered')
  const epilogue = sections.findLastIndex(({ heading }) => /^epilogue\b/i.test(heading))
  sections.forEach((section, i) => {
    if (first >= 0 && i > first && isFront(section.kind)) section.kind = 'back'
    if (first >= 0 && i < first && section.kind === 'back') section.kind = 'front'
    if (epilogue >= 0 && i > epilogue && section.kind === 'chapter' && !/^chapter\b/i.test(section.heading)) section.kind = 'back'
  })
}

/**
 * In Markdown, an empty line only shows if the author asks for it, with "\ " or "&nbsp;". Between the paragraphs of a
 * chapter that's a break between scenes. Everywhere else it's just space, such as around centred text or in the acknowledgements.
 */
function breakScenes(sections: Section[]) {
  for (const section of sections) {
    if (!['chapter', 'unnumbered'].includes(section.kind) || extension(section.file!) === 'docx') continue
    section.blocks = section.blocks.map((node, i, all) => isEmptyLine(node) && [all[i - 1], all[i + 1]].every(beside => beside && beside.t !== 'Div') ? { t: 'HorizontalRule' } : node)
  }
}

function number(sections: Section[]) {
  let count = 0
  for (const section of sections) {
    const [start, label] = section.kind === 'part' ? /^(\p{L}+\s+[\p{L}\d-]+)\s*[:.\-–—|]\s*(?=\S)/u.exec(section.heading) ?? [] : []
    if (label) {
      section.label = label
      section.title = dropStart(section.title, start!.length)
    }
    if (section.kind !== 'chapter') continue
    const { number, title } = splitNumber(section.heading, count + 1)
    count = section.number = number ?? count + 1
    if (number !== undefined) section.title = dropStart(section.title, section.heading.length - title.length)
  }
}
