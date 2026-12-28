// Makes the PDF. Typst lays the book out, this reads back where everything went, and lays it out again with what a
// typesetter would do by hand: page numbers and headers, level page bottoms, images that don't leave gaps.
import { everyNode, plainText, type Node } from './ast.ts'
import { createDrawings, PRINT_DPI, tooSmall, type Drawings, type Original } from './drawings.ts'
import { isQuiet, isStory } from './files.ts'
import { builtIn } from './fonts.ts'
import type { Images } from './images.ts'
import { createPages } from './pages.ts'
import { contentsTitle, isJustNumber, isOnContents, placementOf, type Book, type Section } from './read.ts'
import { pageSize, toPoints, type Settings } from './settings.ts'
import { TEMPLATE } from './template.ts'
import { createWriter, typst as value } from './typst-writer.ts'
import { TypstError, type Layout, type Mark, type Typst } from './typst.ts'
import { chapterNumber, roman } from './words.ts'

export interface Pdf {
  pdf: Uint8Array
  pages: number
  /** The page where the story begins. */
  start: number
  /** Whether the pages are larger, for the printer to trim. */
  bleed: boolean
  /** Whether the first page is the cover, which can have a shape of its own. */
  cover: boolean
  /** The margins and the lines of the other pages. */
  shape: PageShape
  /** Where to find its chapters, and everything else that has a title. Chapters are inside their part. */
  outline: { title: string, page: number, inside: boolean }[]
  /** Images that Typst can't show. */
  skipped: string[]
  /** Other things the author should know. */
  notes: string[]
}

interface PageInfo { header: string | null, footer: string | null, number: string | null }

/** Laying out again only takes a fraction of the first time, and it's nearly always done after four. */
const MOST_ROUNDS = 12

/**
 * One version is to read on a screen, so it's light. The other is to print, and has what printers ask for: sharp images,
 * no links, bookmarks or details of the book, bleed if it needs it, and no cover, as that's a separate file.
 */
export async function makePdf(typst: Typst, images: Images, whole: Book, now: Date, print: boolean): Promise<Pdf> {
  const { cover: front, ...inside } = whole
  let book: Book = print ? inside : whole
  const missing = missingCharacters(textOf(book), typst.characters)
  const skipped: string[] = []
  for (;;) {
    const originals = new Map<string, Original>([...book.pictures].map(([name, { path, bytes }]) => [`/images/${name}`, { path, bytes }]))
    if (book.cover) originals.set(`/images/${book.cover.name}`, { path: book.settings.cover, bytes: book.cover.bytes })
    const drawings = createDrawings(typst, images, originals)
    try {
      const { notes, ...made } = await layOut(drawings, book, now, print)
      return { ...made, skipped, notes: [...missing, ...notes] }
    } catch (error) {
      // The book is made without the images that can't be read
      const broken = error instanceof TypstError ? drawings.broken() : []
      if (!broken.length) throw error
      skipped.push(...broken.map(path => `${originals.get(path)!.path}, in the PDF: ${DAMAGED}`))
      const { cover, ...rest } = book
      const works = (name: string) => !broken.includes(`/images/${name}`)
      book = { ...rest, pictures: new Map([...book.pictures].filter(([name]) => works(name))), ...cover && works(cover.name) ? { cover } : {} }
    }
  }
}

export const DAMAGED = 'it\'s damaged. Save it again as a JPEG or PNG.'

/** Everything that's printed, and where. */
const textOf = ({ settings, sections }: Book): [place: string, text: string][] => [
  ['the title page', settings.title + settings.subtitle + settings.author + settings.publisher],
  ['the scene breaks', settings['scene-break']],
  ...sections.map((section): [string, string] => [sectionName(section, settings), [...everyNode([section.title, section.blocks])].map(({ t, c }) => t === 'Str' ? c : ['Code', 'CodeBlock', 'Math'].includes(t) ? c[1] : '').join('')]),
]

/** Typst prints a box for each character that no font has, such as an emoji, which is easy to miss in a long book. */
export function missingCharacters(texts: [place: string, text: string][], characters: Set<number>): string[] {
  const missing = new Set<string>()
  const places = new Set<string>()
  for (const [place, text] of texts) {
    for (const character of text.normalize()) {
      if (characters.has(character.codePointAt(0)!) || /[\s\p{Default_Ignorable_Code_Point}\p{Cc}\u2011]/u.test(character)) continue
      missing.add(character)
      places.add(place)
    }
  }
  const some = (items: Set<string>, most: number, between: string) => [...items].slice(0, most).join(between) + (items.size > most ? ` and ${items.size - most} more` : '')
  return missing.size ? [`The PDF has a box instead of ${some(missing, 20, ' ')} (in ${some(places, 3, ', ')}), because its fonts don't have ${missing.size > 1 ? 'them' : 'it'}. Put a font that does in the book's folder, as a .ttf or .otf file.`] : []
}

async function layOut(drawings: Drawings, book: Book, now: Date, print: boolean): Promise<Omit<Pdf, 'skipped'>> {
  const { settings } = book
  const bleed = print ? bleedFor(book) : 0
  const shape = measurePage(settings, bleed, print && settings['crop-marks'])
  const { main, contents, titles, plates } = writeBook(book)
  const constants = `#let s = ${value(describe(book, shape, now, print))}`
  const typeset = (data: string) => drawings.layout({ '/main.typ': main, '/template.typ': TEMPLATE, '/data.typ': data })

  const pages = createPages(shape, settings['page-bottoms'])
  let table: (PageInfo | null)[] = []
  let starts = new Map<string, number>()
  let layout: Layout | undefined
  let last = ''
  for (let round = 0; round < MOST_ROUNDS; round++) {
    const data = [
      constants,
      `#let pages = ${value(table)}`,
      `#let entries = ${value(contents(table, starts))}`,
      `#let tune = ${value(Object.fromEntries(pages.tuning))}`,
      `#let probes = ${value(Object.fromEntries(Map.groupBy(pages.probes, ([key]) => key.split(' ')[0]!)))}`,
      `#let floating = ${value([...pages.floating])}`,
      `#let moved = ${value(Object.fromEntries(pages.moved))}`,
      `#let after = ${value(Object.fromEntries([...Map.groupBy([...pages.moved].filter(([, place]) => typeof place === 'number'), ([, paragraph]) => String(paragraph))].map(([paragraph, images]) => [paragraph, images.map(([id]) => plates.get(id)!.moved)])))}`,
    ].join('\n')
    if (data === last) break
    last = data
    layout?.free()
    layout = typeset(data)
    pages.review(layout.marks)
    ;({ table, starts } = headersAndNumbers(book, layout.marks))
  }

  // Now that everything is in its place, the images are the only thing that's missing
  const placed = await drawings.sharpen(layout!.marks, print ? PRINT_DPI : settings['screen-dpi'], print)
  if (placed.length) {
    layout!.free()
    layout = typeset(last)
  }
  const pdf = layout!.pdf()
  layout!.free()
  return {
    pdf, pages: table.length, start: starts.get(book.sections.find(({ kind }) => isStory(kind))?.id ?? '') ?? 1, bleed: bleed > 0, cover: !!book.cover, shape,
    outline: titles.map(({ id, ...title }) => ({ ...title, page: starts.get(id)! })),
    notes: print ? tooSmall(placed) : [],
  }
}

/** What goes at the top and bottom of every page. */
function headersAndNumbers({ settings, sections, contents, cover }: Book, marks: Mark[]): { table: (PageInfo | null)[], starts: Map<string, number> } {
  const starts = new Map(marks.filter(({ kind }) => kind === 'section').map(({ data, page }) => [data as string, page]))
  const byId = new Map(sections.map(section => [section.id, section]))
  const first = sections.find(({ kind }) => isStory(kind))
  const mainEnd = sections.findLastIndex(({ kind }) => isStory(kind))
  const mainStart = first ? starts.get(first.id)! : Infinity
  const backStart = Math.min(...[...sections.slice(mainEnd + 1).map(({ id }) => id), ...contents !== undefined && contents > mainEnd ? ['contents'] : []].map(id => starts.get(id)!))
  /** Pages with something on them, other than an image that runs to the edges. */
  const written = new Set(marks.filter(({ kind }) => ['line', 'section', 'break', 'picture', settings['image-headers'] ? 'frame' : ''].includes(kind)).map(({ page }) => page))
  const inOrder = [...starts].sort((a, b) => a[1] - b[1])
  /** Pages with an image before the title of a chapter. They're part of it already, and like the page with the title they have no header. */
  const before = new Map(marks.filter(({ kind }) => kind === 'before').map(({ data, page }) => [page, data as string]))

  const table = Array.from({ length: Math.max(...marks.map(({ page }) => page)) }, (_, i): PageInfo | null => {
    const page = i + 1
    const [id, start] = before.has(page) ? [before.get(page)!, page] : inOrder.findLast(([, start]) => start <= page) ?? []
    const section = byId.get(id!)
    if (!written.has(page) || (section ? isQuiet(section.kind) || section.kind === 'part' : id !== 'contents')) return null
    const running = (setting: 'header-left-page' | 'header-right-page' | 'footer-left-page' | 'footer-right-page') => {
      const choice = settings[setting]
      if (start === page || choice === 'none') return null
      if (choice === 'title') return settings.title
      if (choice === 'author') return settings.author || null
      if (choice !== 'chapter') return choice
      return section && !(section.kind === 'back' && isJustNumber(section)) ? plainText(section.title).trim() || sectionName(section, settings) : null
    }
    const side = page % 2 ? 'right' : 'left'
    const number = page >= backStart ? (settings['back-matter-numbers'] === 'continue' ? String(page - mainStart + 1) : null)
      : page >= mainStart ? String(page - mainStart + 1)
        : settings['front-matter-numbers'] === 'roman' ? roman(page - (cover ? 2 : 0)).toLowerCase() : null
    return { header: running(`header-${side}-page`), footer: running(`footer-${side}-page`), number }
  })
  return { table, starts }
}

/** Images that run to the edge have to run a little past it, as no printer cuts paper in exactly the right place. */
function bleedFor({ settings, sections }: Book): number {
  if (settings.bleed !== 'auto') return toPoints(settings.bleed) ?? 0
  const images = [...everyNode(sections.map(({ before, blocks }) => [before, blocks]))].filter(({ t }) => t === 'Image')
  return images.some(image => ['full page', 'double page'].includes(placementOf(image))) ? 9 : 0
}

/** How far the edge of the paper is from where it's cut, if there are crop marks. They stay out of the bleed. */
export const withMarks = (bleed: number) => Math.max(bleed, 9) + 18

/** Where everything is on a page, in points. */
export type PageShape = ReturnType<typeof measurePage>

export function measurePage(settings: Settings, bleed: number, marks: boolean) {
  const [width, height] = pageSize(settings['page-size'])!
  const size = toPoints(settings['font-size'])!
  const step = size * settings['line-height']
  const margin = (key: 'margin-inside' | 'margin-outside' | 'margin-top' | 'margin-bottom', usual: number) => settings[key] === 'auto' ? usual : toPoints(settings[key], size)!
  const inside = margin('margin-inside', width * 0.2)
  const outside = margin('margin-outside', width * 0.1)
  const top = margin('margin-top', height * 0.09375)
  const lines = Math.floor((height - top - margin('margin-bottom', height * 0.140625) + step - size) / step + 0.01)
  const textWidth = width - inside - outside
  if (textWidth < size * 10 || lines < 8) throw new Error('The margins leave no room for the text. Make them smaller, or the page larger.')
  const textHeight = lines * step - (step - size)
  const bottom = height - top - textHeight
  // From the text to the line of the header or the page number, given how far the text is from the edge of the paper.
  // The usual distance leaves half an inch to the edge, as long as that isn't too close to the text.
  const running = toPoints(settings['header-size'], size)!
  const distance = (key: 'header-from-top' | 'footer-from-bottom', room: number, usual: number, letters: number) => settings[key] === 'auto'
    ? Math.min(usual * step, Math.max(1.3 * step, room - 36))
    : Math.max(step, room - toPoints(settings[key], size)! - letters)
  // Bleed goes around the paper, except at the spine
  const [cut, spineCut] = marks ? [withMarks(bleed), withMarks(bleed)] : [bleed, 0]
  return {
    size, step, lines, textWidth, inside: inside + spineCut, outside: outside + cut, top: top + cut, bottom: bottom + cut - 0.1,
    width: width + bleed, height: height + 2 * bleed, cut, slug: cut - bleed, spineSlug: spineCut, marks,
    lastBaseline: top + cut + 0.8 * size + (lines - 1) * step, running,
    headerDistance: distance('header-from-top', top + 0.8 * size, 2, 0.7 * running), footerDistance: distance('footer-from-bottom', bottom + 0.2 * size, 2.5, 0),
  }
}

/** Everything the template needs to know, apart from the text. */
export function describe(book: Book, page: PageShape, now: Date, print: boolean) {
  const { settings, sections, pictures, fonts } = book
  const [lang, region] = settings.language.split('-')
  const size = (key: 'chapter-title-size' | 'chapter-number-size' | 'scene-break-size') => toPoints(settings[key], page.size)!
  const smallCaps = (family: string) => fonts.find(font => font.family === family)?.smallCaps ?? !['Crimson Text', 'Libre Baskerville'].includes(builtIn(family)!.family)
  const titleFont = settings['chapter-font'] || settings.font
  const numberLine = settings['chapter-number'] !== 'none' && settings['chapter-number-position'] === 'above' && sections.some(({ number }) => number !== undefined)
  const titled = sections.some(({ kind, title }) => kind !== 'chapter' || title.length)
  const breakImage = [...pictures].find(([, { path }]) => path === settings['scene-break'])
  const [numberEdge, numberSide] = settings['page-numbers'].split('-')
  return {
    print, title: print ? null : settings.title, author: print ? [] : settings.author, description: print ? null : book.blurb.text || null, date: [now.getUTCFullYear(), now.getUTCMonth() + 1, now.getUTCDate()],
    size: page.size, step: page.step, lines: page.lines, 'text-width': page.textWidth, 'page-width': page.width, 'page-height': page.height,
    cut: page.cut, slug: page.slug, 'spine-slug': page.spineSlug, 'crop-marks': page.marks,
    inside: page.inside, outside: page.outside, top: page.top, bottom: page.bottom, 'header-distance': page.headerDistance, 'footer-distance': page.footerDistance,
    'paragraph-gap': settings['paragraph-spacing'], indent: toPoints(settings['paragraph-indent'], page.size)!,
    font: settings.font, lang, region: /^[A-Z]{2}$/.test(region ?? '') ? region : null, 'small-caps': smallCaps(settings.font),
    justify: settings.justify, hyphenate: settings.hyphenate, ligatures: settings.ligatures, overhang: settings['hanging-punctuation'],
    'number-type': settings['old-style-numbers'] ? 'old-style' : 'lining', 'keep-lines': settings['avoid-single-lines'],
    'title-font': titleFont, 'title-small-caps': smallCaps(titleFont), 'title-size': size('chapter-title-size'), 'title-style': settings['chapter-title-style'], 'title-align': settings['chapter-align'],
    'number-size': size('chapter-number-size'), 'number-line': numberLine, 'number-beside': settings['chapter-number-position'] === 'beside', dashes: settings['chapter-number-dashes'],
    beside: /^chapter/i.test(settings['chapter-number']) ? ': ' : '\u2003',
    'space-above': Math.min(settings['chapter-space-above'], page.lines / 2), 'space-below': Math.min(settings['chapter-space-below'], page.lines / 3),
    opener: (numberLine ? size('chapter-number-size') : 0) + (titled ? size('chapter-title-size') * (numberLine ? 2 : 1) : 0),
    'drop-lines': settings['drop-cap-lines'], 'drop-font': settings['drop-cap-font'] || settings.font, 'opening-line': settings['opening-line-small-caps'],
    'break-kind': breakImage ? 'image' : settings['scene-break'] === 'line' ? 'line' : 'text',
    'break-text': ['blank', 'none', 'line'].includes(settings['scene-break']) ? '*' : settings['scene-break'], 'break-image': breakImage ? `/images/${breakImage[0]}` : null, 'break-size': size('scene-break-size'),
    'header-align': settings['header-align'], 'header-style': settings['header-style'], 'running-size': page.running,
    'number-edge': numberEdge === 'top' ? 'header' : numberEdge === 'bottom' ? 'footer' : 'none', 'number-side': numberSide ?? 'center',
    'copyright-at-top': settings['copyright-position'] === 'top', dots: settings['contents-dots'], 'numbered-contents': settings['chapter-number'] !== 'none' && sections.some(({ number, title }) => number !== undefined && title.length),
  }
}

/** The name of a section in the reader's sidebar, and at the top of its pages. */
export function sectionName({ kind, number, label: ownLabel, title, heading }: Section, settings: Settings): string {
  if (ownLabel) return heading
  const words = plainText(title).trim()
  if (number === undefined || kind !== 'chapter' || settings['chapter-number'] === 'none') return words || heading
  const style = settings['chapter-number']
  const full = /^chapter/i.test(style)
  // On its own, a number at the top of a page would look like the number of the page
  return words ? `${chapterNumber(number, style, settings.language)}${full ? ':' : '.'} ${words}` : chapterNumber(number, full ? style : `Chapter ${style}`, settings.language)
}

/** The parts of a book in order, with the pages that the author doesn't have to write. */
function writeBook(book: Book) {
  const { settings, sections, contents: contentsAt, pictures, cover } = book
  const ids = new Set<string>()
  collectIds(sections, ids)
  const writer = createWriter({
    pictures, ids, settings, breaks: !['blank', 'none'].includes(settings['scene-break']),
    dropCap: settings['drop-caps'] ? settings['drop-cap-lines'] : 0, smallCaps: settings['opening-line-small-caps'] ? 'line' : settings['opening-small-caps'],
  })
  const words = (title: string) => title.split(/\s+/).filter(Boolean)
  const chaptersOn = settings['chapters-start-on']
  const side = chaptersOn === 'right' ? 'odd' : chaptersOn === 'left' ? 'even' : undefined
  const code: string[] = ['#import "/template.typ": *', '#import "/data.typ": entries', '#show: book']
  const titles: { id: string, title: string, inside: boolean }[] = []
  const start = (to?: string) => code.push(`#pagebreak(weak: true${to ? `, to: "${to}"` : ''})`)

  // These numbers are for the page box of a PDF reader. The cover has letters, so that no number is there twice.
  if (cover) code.push('#set page(numbering: "A")', `#cover("/images/${cover.name}", ${value(settings.title)}, ${value(cover.bleed)})`)
  start('odd')
  code.push('#set page(numbering: "i")', '#counter(page).update(1)')
  if (settings['half-title-page']) {
    code.push(`#half-title(${value(settings.title)}, ${value(words(settings.title))})`)
    start('odd')
  }
  if (settings['title-page']) code.push(`#title-page(${value(settings.title)}, ${value(words(settings.title))}, ${value(settings.subtitle)}, ${value(settings.author)}, ${value(settings.publisher)})`)
  const mainStart = sections.findIndex(({ kind }) => isStory(kind))
  const mainEnd = sections.findLastIndex(({ kind }) => isStory(kind))
  const addContents = () => {
    const title = contentsTitle(settings)
    start(contentsAt! > mainEnd ? side : 'odd')
    code.push(`#section("contents", name: ${value(title)}, contents(${value(title)}, ${value(words(title))}, entries))`)
    titles.push({ id: 'contents', title, inside: false })
  }

  const parted = sections.some(({ kind }) => kind === 'part')
  sections.forEach((section, i) => {
    const { id, kind, number, label: ownLabel, title, before, blocks, listed } = section
    const quiet = isQuiet(kind)
    if (i === contentsAt) addContents()
    const to = i === mainStart || kind === 'part' ? 'odd' : kind === 'copyright' ? (i === 0 && settings['title-page'] ? 'even' : undefined) : quiet ? 'odd' : side
    for (const image of before) {
      const double = placementOf(image.c[0]) === 'double page'
      start(double || to === 'odd' ? 'even' : undefined)
      code.push(`#before(${value(id)}, ${writer.picture(image.c[0], true)})`)
    }
    start(to)
    if (i === mainStart) code.push('#set page(numbering: "1")', '#counter(page).update(1)')
    const name = sectionName(section, settings)
    const label = ownLabel ?? (number !== undefined && settings['chapter-number'] !== 'none' ? chapterNumber(number, settings['chapter-number'], settings.language) : null)
    const opening = quiet || !(title.length || label) ? 'none' : `(number: ${value(label)}, title: ${title.length ? writer.inlines(title) : 'none'}, words: ${value(words(plainText(title)))})`
    const story = kind === 'chapter' || kind === 'unnumbered'
    const earlier = writer.plates.size
    const body = quiet ? `${kind === 'copyright' ? 'copyright-page' : 'quiet-page'}(${writer.nested(blocks, false)})` : kind === 'part' ? `aligned(center, {\n${writer.flow(blocks, { indent: false })}\n})` : writer.flow(blocks, { opening: story })
    const plates = [...writer.plates].slice(earlier).map(([image, { own }]) => `${value(image)}: ${own}`)
    const inside = parted && i > mainStart && i <= mainEnd && kind !== 'part'
    if (listed && opening !== 'none') titles.push({ id, title: name, inside })
    code.push(`#section(${value(id)}, name: ${value(name)}, level: ${inside ? 2 : 1}, listed: ${listed}, opening: ${opening}, plates: (${plates.join(', ') || ':'}), {\n${body}\n})`)
  })

  if (contentsAt === sections.length) addContents()

  const compact = (n: number) => /I$/.test(settings['chapter-number']) ? roman(n) : String(n)
  const contents = (table: (PageInfo | null)[], starts: Map<string, number>) => sections
    .filter(section => isOnContents(section, settings))
    .map(section => ({
      id: section.id, kind: section.kind,
      number: section.number !== undefined && section.title.length ? compact(section.number) : '',
      title: (!section.label && plainText(section.title).trim()) || sectionName(section, settings),
      page: table[(starts.get(section.id) ?? 0) - 1]?.number ?? '',
    }))
  return { main: code.join('\n'), contents, titles, plates: writer.plates }
}

/** Ids of everything in the text that's a possible target of a link. */
function collectIds(sections: Section[], ids: Set<string>) {
  const visit = (item: unknown) => {
    if (Array.isArray(item)) item.forEach(visit)
    else if (typeof item === 'object' && item !== null) {
      const { t, c } = item as Node
      const id = t === 'Header' ? c[1][0] : t === 'Span' || t === 'Div' ? c[0][0] : ''
      if (id) ids.add(id)
      visit(c)
    }
  }
  for (const { id, blocks } of sections) {
    ids.add(id)
    visit(blocks)
  }
}
