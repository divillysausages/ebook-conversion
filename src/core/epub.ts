// Makes the EPUB with Pandoc, from one document that holds the whole book.
import { strFromU8, strToU8, unzipSync } from 'fflate'
import { attributes, div, isBreak, isEmptyLine, loneImage, plainText, rebuild, text, type Attributes, type Node } from './ast.ts'
import { isStory } from './files.ts'
import { readIsbn, withoutLabel } from './isbn.ts'
import type { Pandoc } from './pandoc.ts'
import { captionOf, contentsTitle, placementOf, type Book, type Section } from './read.ts'
import { toPoints, type Settings } from './settings.ts'
import { chapterNumber } from './words.ts'
import { replaceInZip } from './zip.ts'

export async function makeEpub(pandoc: Pandoc, book: Book, now: Date): Promise<Uint8Array> {
  const { settings, sections, contents, pictures, cover } = book
  // Chapters go one level below parts, if there are any
  const parts = sections.findIndex(({ kind }) => kind === 'part')
  const end = sections.findLastIndex(({ kind }) => kind === 'chapter' || kind === 'unnumbered')
  const depth = parts < 0 ? 1 : 2
  const breaks = sceneBreak(book)

  const blocks = sections.flatMap((section, i) => {
    const level = parts >= 0 && i > parts && i <= end && section.kind !== 'part' ? 2 : 1
    const inside = rebuild(section.blocks, {
      blocks: nodes => nodes.flatMap(node => {
        if (node.t === 'Header') return [{ t: 'Header', c: [node.c[0] + depth - 1, node.c[1], node.c[2]] }]
        if (isEmptyLine(node) || !isBreak(node)) return [picture(node, book)]
        return [breaks]
      }),
    })
    // Pandoc starts a file at each heading, so an image before the title gets a page of its own with a heading that isn't shown
    const before = section.before.flatMap((node, i): Node[] => {
      const words = plainText(loneImage(node)!.c[1]) || section.heading || settings.title
      return [{ t: 'Header', c: [level, attributes(`${section.id}-image${i + 1}`, ['hidden', 'unnumbered', 'unlisted']), [text(words)]] }, picture(node, book)]
    })
    return [...before, heading(section, level, settings), ...inside]
  })

  const files = new Map([...pictures].map(([name, { bytes }]) => [name, bytes]))
  files.set('style.css', new TextEncoder().encode(stylesheet(settings)))
  if (cover) files.set(cover.name, cover.bytes)
  const [title, subtitle] = [{ type: 'main', text: settings.title }, { type: 'subtitle', text: settings.subtitle }]
  const metadata = {
    title: subtitle!.text ? [title, subtitle] : settings.title,
    author: settings.author, lang: settings.language, publisher: settings.publisher, rights: settings.rights, date: settings.date, description: book.blurb.text,
    identifier: settings.isbn ? { scheme: 'ISBN-13', text: digitsOf(settings.isbn) } : `urn:uuid:${await uuid(`${settings.title}\n${settings.author}`)}`,
    'belongs-to-collection': settings.series, 'group-position': settings.series && settings['series-number'],
    'toc-title': contentsTitle(settings),
  }
  const { files: written } = pandoc.convert({
    from: 'json', to: 'epub3', 'output-file': 'book.epub', standalone: true, 'split-level': depth,
    toc: contents !== undefined, 'toc-depth': depth, 'reference-location': 'section', 'html-math-method': { method: 'mathml' },
    css: ['style.css'], 'epub-title-page': settings['title-page'], ...cover ? { 'epub-cover-image': cover.name } : {},
    metadata: Object.fromEntries(Object.entries(metadata).filter(([, value]) => value)),
  }, JSON.stringify({ 'pandoc-api-version': [1, 23, 1], meta: {}, blocks }), files, now)
  const epub = written.get('book.epub')
  if (!epub?.length) throw new Error('Pandoc made an empty EPUB.')
  const story = sections.findIndex(({ kind }) => isStory(kind))
  return contents === undefined ? epub : moveContents(epub, sections[Math.min(contents, story < 0 ? Infinity : story)])
}

/** Shops look a book up by these 13. If it isn't an ISBN, what the author wrote is all there is. */
function digitsOf(written: string): string {
  const isbn = readIsbn(written)
  return 'digits' in isbn ? isbn.digits : withoutLabel(written).replace(/[^\dX]/gi, '')
}

/** Pandoc always puts the contents page right after the title page. This moves it to before a section, or to the end. */
function moveContents(epub: Uint8Array, next: Section | undefined): Uint8Array {
  const files = unzipSync(epub, { filter: ({ name }) => name === LIST || name.startsWith('EPUB/text/') })
  const id = next?.before.length ? `${next.id}-image1` : next?.id
  const file = Object.keys(files).find(path => path !== LIST && strFromU8(files[path]!).includes(`id="${id}"`))
  const list = strFromU8(files[LIST]!)
  const contents = /\n *<itemref idref="nav"[^>]*>/.exec(list)![0]
  const before = file ? `\n    <itemref idref="${new RegExp(`<item id="([^"]+)" href="${file.slice(5)}"`).exec(list)![1]}"` : '\n  </spine>'
  const moved = list.replace(contents, '').replace(before, contents + before)
  return moved === list ? epub : replaceInZip(epub, LIST, strToU8(moved))
}

/** Where an EPUB says what's in it, and in what order. */
const LIST = 'EPUB/content.opf'

const TYPES: [RegExp, string][] = [
  [/^acknowledge?ments?\b/i, 'acknowledgments'], [/^foreword\b/i, 'foreword'], [/^preface\b/i, 'preface'], [/^introduction\b/i, 'introduction'],
  [/^prologue\b/i, 'prologue'], [/^epilogue\b/i, 'epilogue'], [/^afterword\b/i, 'afterword'], [/^appendix\b/i, 'appendix'], [/^glossary\b/i, 'glossary'],
]

function heading({ id, kind, number, label: ownLabel, title, heading, listed }: Section, level: number, settings: Settings): Node {
  const quiet = kind === 'copyright' || kind === 'dedication' || kind === 'epigraph'
  const type = { copyright: 'copyright-page', dedication: 'dedication', epigraph: 'epigraph', part: 'part', chapter: 'chapter' }[kind as string]
    ?? TYPES.find(([pattern]) => pattern.test(plainText(title)))?.[1] ?? (kind === 'unnumbered' ? 'chapter' : undefined)
  const label = ownLabel ?? (number !== undefined && settings['chapter-number'] !== 'none' ? chapterNumber(number, settings['chapter-number'], settings.language) : '')
  // Pandoc needs a heading at the start of every file. Without words of its own, or with only a number that the author doesn't want, it's there but not shown.
  const classes = [quiet || !(title.length || label) ? 'hidden' : 'opening', kind, ...listed && heading ? [] : ['unnumbered', 'unlisted']]
  const span = (name: string, inside: Node[]): Node => ({ t: 'Span', c: [attributes('', [name]), inside] })
  const words = label
    ? [span('chapter-number', [text(label)]), ...title.length ? [span('separator', [text(ownLabel || /^chapter/i.test(settings['chapter-number']) ? ': ' : '. ')]), span('chapter-title', title)] : []]
    : title.length ? title : [text(heading || settings.title)]
  return { t: 'Header', c: [level, attributes(id, classes, type ? [['epub:type', type]] : []), words] }
}

function picture(node: Node, { settings }: Book): Node {
  const image = loneImage(node)
  if (!image) return node
  const [[, , pairs], alt, target] = image.c as [Attributes, Node[], [string, string]]
  const apart = placementOf(image) !== 'in the text'
  const caption = captionOf(image, settings)
  return div(!apart ? 'picture' : caption.length ? 'full-page captioned' : 'full-page', [
    { t: 'Para', c: [{ t: 'Image', c: [attributes('', [], apart ? [] : pairs), alt, target] }] },
    ...caption.length ? [{ t: 'Para', c: [{ t: 'Emph', c: caption }] }] : [],
  ])
}

/** Not every e-reader can show ornaments, and the ones that can't print a box instead. */
function sceneBreak({ settings, pictures }: Book): Node {
  const [name] = [...pictures].find(([, { path }]) => path === settings['scene-break']) ?? []
  if (name) return div('scene-break', [{ t: 'Para', c: [{ t: 'Image', c: [attributes(), [text('* * *')], [name, '']] }] }])
  if (settings['scene-break'] === 'line') return { t: 'HorizontalRule' }
  const plain = /^[\u0020-\u024F\u2013\u2014\u2022\u2026]+$/.test(settings['scene-break']) && settings['scene-break'] !== 'blank' && settings['scene-break'] !== 'none'
  return div('scene-break', [{ t: 'Para', c: [text(plain ? settings['scene-break'].replace(/ +/g, '\u00A0') : '*\u00A0*\u00A0*')] }])
}

/** Leaves the font, the text size and the justification to the reader. */
function stylesheet(settings: Settings): string {
  const size = toPoints(settings['font-size'])!
  const em = (value: number) => `${Math.round(value * 100) / 100}em`
  const relative = (key: 'chapter-title-size' | 'chapter-number-size') => Math.min(2, toPoints(settings[key], size)! / size * 0.7)
  const style = { bold: 'font-weight: bold;', regular: 'font-weight: normal;', italic: 'font-weight: normal; font-style: italic;', 'small-caps': 'font-weight: normal; font-variant: small-caps;', capitals: 'font-weight: normal; text-transform: uppercase; letter-spacing: 0.08em;' }[settings['chapter-title-style']]!
  const above = settings['chapter-number-position'] === 'above'
  return `p { margin: 0 0 ${em(settings['paragraph-spacing'])}; text-indent: ${em(Math.min(2, toPoints(settings['paragraph-indent'], size)! / size))}; widows: 2; orphans: 2; }
h1, h2, h3, h4 { text-indent: 0; line-height: 1.25; hyphens: none; -webkit-hyphens: none; page-break-after: avoid; break-after: avoid; }
h1, h2.opening { ${style} font-size: ${em(relative('chapter-title-size'))}; text-align: ${settings['chapter-align']}; margin: 3em 0 1.8em; }
h2, h3, h4 { font-size: 1.15em; text-align: left; margin: 1.5em 0 0.5em; }
h1.hidden, h2.hidden { display: none; }
h1 + p, h2 + p, h3 + p, h4 + p, hr + p, .scene-break + p, .blank-line + p { text-indent: 0; }
${above ? `.opening .chapter-number { display: block; font-size: ${em(relative('chapter-number-size') / relative('chapter-title-size'))}; margin-bottom: 0.6em; }
.opening .separator { display: none; }
` : ''}${above && settings['chapter-number-dashes'] ? '.opening .chapter-number:before { content: "\u2014\u00A0"; }\n.opening .chapter-number:after { content: "\u00A0\u2014"; }\n' : ''}.scene-break { margin: 1.4em 0; text-align: center; page-break-after: avoid; break-after: avoid; }
.scene-break img { height: 1.2em; }
hr { width: 20%; margin: 1.4em auto; border: 0; border-top: 1px solid; }
blockquote { margin: 1em 1.5em; }
.scene-break p, .picture p, .full-page p, .center p, .right p, .part p, blockquote p:first-child { text-indent: 0; }
.center, .picture, .full-page, .part p { text-align: center; }
.right { text-align: right; }
.picture { margin: 1em 0; page-break-inside: avoid; break-inside: avoid; }
.full-page { page-break-before: always; break-before: page; page-break-after: always; break-after: page; }
img { max-width: 100%; }
.full-page img { max-height: 98vh; }
.full-page.captioned img { max-height: 85vh; }
.page-break { page-break-after: always; break-after: page; }
section.dedication, section.epigraph { margin-top: 25%; text-align: center; font-style: italic; }
section.dedication p, section.epigraph p, section.copyright p { text-indent: 0; margin-bottom: 0.8em; }
section.copyright { font-size: 0.9em; }
table { margin: 1em auto; border-collapse: collapse; border-top: 1px solid; border-bottom: 1px solid; }
th { border-bottom: 1px solid; }
td, th { padding: 0.3em 0.6em; vertical-align: top; text-indent: 0; }
.smallcaps { font-variant: small-caps; }
nav ol { list-style-type: none; padding-left: 0; }
nav ol ol { padding-left: 1.5em; }
nav li { margin: 0.4em 0; }
nav a { text-decoration: none; }
.titlepage { text-align: center; margin-top: 20%; }
.titlepage h1 { text-align: center; margin: 0; }
.titlepage .subtitle { font-size: 1.1em; font-weight: normal; font-variant: normal; text-transform: none; letter-spacing: 0; margin-top: 0.8em; }
.titlepage p { text-indent: 0; margin: 1em 0; }
.titlepage .author { font-size: 1.3em; margin: 2em 0; }
.titlepage .publisher, .titlepage .date { font-size: 0.9em; }
.titlepage .rights { display: none; }
`
}

/** The same book always gets the same id, so that e-readers recognise a new version of it. (UUID version 5) */
async function uuid(name: string): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-1', new TextEncoder().encode(`https://divillysausages.com/ebook-conversion/\n${name}`)))
  hash[6] = hash[6]! & 0x0f | 0x50
  hash[8] = hash[8]! & 0x3f | 0x80
  const hex = [...hash.slice(0, 16)].map(byte => byte.toString(16).padStart(2, '0')).join('')
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')
}
