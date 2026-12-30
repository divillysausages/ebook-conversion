// Whole books, made with the real Pandoc and Typst.
import assert from 'node:assert/strict'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { suite, test } from 'node:test'
import { EpubCheck } from '@likecoin/epubcheck-ts'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { host } from '../../cli/host.ts'
import { plainText } from '../ast.ts'
import { fileName, withoutRoot, type Files } from '../files.ts'
import { createConverter } from '../index.ts'
import type { Book } from '../read.ts'
import { findBookFile, LOOKS, PLACEMENTS, readBookFile, SETTINGS, type BookFile } from '../settings.ts'
import { replaceInZip } from '../zip.ts'
import { readPdf } from './pdf.ts'
import { drawPng, png } from './png.ts'
import { heading, pageBreak, paragraph, picture, table, word } from './word.ts'

const NOW = new Date('2026-01-02T03:04:05Z')
const converter = createConverter(host)

const sampleFolder = new URL('../../../sample/', import.meta.url)
const sample: Files = new Map(readdirSync(sampleFolder, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => {
  const path = `${entry.parentPath}/${entry.name}`.replace(/[\\/]+/g, '/')
  return [path.slice(path.lastIndexOf('/sample/') + 8), new Uint8Array(readFileSync(path))]
}))

const files = (contents: Record<string, string | Uint8Array>): Files => new Map(Object.entries(contents).map(([path, content]) => [path, typeof content === 'string' ? strToU8(content) : content]))
const read = (contents: Record<string, string | Uint8Array>, yaml = '') => converter.read({ files: files(contents), name: 'my-book' }, readBookFile(yaml).book)
const outline = (book: Book) => book.sections.map(({ kind, number, title }) => [kind, number, plainText(title)].filter(part => part !== undefined && part !== '').join(' '))
const words = (book: Book) => book.sections.map(({ blocks }) => blocks.map(block => plainText([block])).join('|'))

let made = 0

/** GitHub also runs the official EPUBCheck on all of these. It needs Java, so it isn't part of the tests. */
async function check(epub: Uint8Array) {
  if (process.env.EPUBS) {
    mkdirSync(process.env.EPUBS, { recursive: true })
    writeFileSync(`${process.env.EPUBS}/${++made}.epub`, epub)
  }
  const { messages } = await EpubCheck.validate(epub)
  assert.deepEqual(messages.filter(({ severity }) => ['fatal', 'error', 'warning'].includes(severity)), [])
  return Object.fromEntries(Object.entries(unzipSync(epub)).map(([path, bytes]) => [path, strFromU8(bytes)]))
}

suite('The sample book', () => {
  const bookFile = findBookFile(sample)!.book

  test('has its chapters in order and its images in place', async () => {
    const book = await converter.read({ files: sample, name: 'sample' }, bookFile)
    assert.deepEqual(outline(book), ['copyright Copyright', 'dedication Dedication', 'chapter 1', 'chapter 2', 'chapter 3', 'back About the Author'])
    assert.deepEqual([...book.pictures.values()].map(({ path }) => path), ['images/a-man-entered.jpg', 'images/then-he-stood-before-the-fire.jpg'])
    assert.equal(book.settings.cover, 'cover.jpg')
    assert.deepEqual([...book.skipped, ...book.notes], [])
  })

  test('makes a valid EPUB with a table of contents, and a file for each chapter', async () => {
    const book = await converter.read({ files: sample, name: 'sample' }, bookFile)
    const epub = await check(await converter.epub(book, NOW))
    const entries = [...epub['EPUB/nav.xhtml']!.matchAll(/<a href="(text\/[^"#]+)[^"]*">(.*?)<\/a>/g)].map(([, file, label]) => [file, label!.replace(/<[^>]+>/g, '')])
    assert.deepEqual(entries.filter(([file]) => !/title_page|cover/.test(file!)).slice(0, 4).map(([, label]) => label), ['Chapter One', 'Chapter Two', 'Chapter Three', 'About the Author'])
    assert.equal(new Set(entries.map(([file]) => file)).size, entries.length)
    assert.match(epub['EPUB/content.opf']!, /<dc:title[^>]*>A Scandal in Bohemia<.*<dc:creator[^>]*>Arthur Conan Doyle</s)
    assert.match(epub['EPUB/content.opf']!, /2026-01-02T03:04:05Z/)
  })

  for (const look of Object.keys(LOOKS)) {
    test(`has level pages in the ${look} look, and no line that starts with a dash`, async () => {
      const book = await converter.read({ files: sample, name: 'sample' }, { ...bookFile, settings: { ...bookFile.settings, look } })
      const { pages } = await readPdf((await converter.pdf(book, NOW)).pdf)
      const numbered = pages.filter(({ lines }) => /^\d+$/.test(lines.at(-1)?.text ?? ''))
      const header = Math.max(...numbered.map(({ lines }) => lines[0]!.y))
      const opens = ({ lines }: typeof pages[number]) => lines[0]!.y < header - 20
      // The last page of a chapter ends where the chapter does, and one page ends with a picture
      const full = numbered.filter(({ lines }, i) => numbered[i + 1] && !opens(numbered[i + 1]!) && !lines.at(-2)!.text.endsWith('introspective fashion.'))
      assert.ok(full.length > 25)
      assert.equal(new Set(full.map(({ lines }) => lines.at(-2)!.y)).size, 1)
      assert.deepEqual(pages.flatMap(({ lines }) => lines).filter(({ text }) => /^—(?! Chapter)/.test(text)), [])
      // Its chapters only have a number, which needs a word next to it when it's not at the start of the chapter
      const contents = pages.find(({ lines }) => lines[0]?.text === 'Contents')!.lines.map(({ text }) => text)
      assert.match(contents[3]!, /^Chapter (Three|3)\s+\d+$/)
    })
  }

  test('has a light PDF for screens, a sharp one for print, and a cover that fits around that', async () => {
    const book = await converter.read({ files: sample, name: 'sample' }, bookFile)
    const [screen, print, cover] = [await converter.pdf(book, NOW), await converter.pdf(book, NOW, true), await converter.cover(book, NOW)]
    const [onScreen, onPaper, around] = await Promise.all([screen.pdf, print.pdf, cover.pdf!].map(readPdf))
    assert.ok(screen.pdf.length < 7e5, `${screen.pdf.length} bytes`)
    assert.ok(onScreen!.pages.flatMap(({ images }) => images).every(({ dpi }) => Math.abs(dpi - 150) <= 1))
    for (const { pages, fonts } of [onPaper!, around!]) {
      assert.ok(pages.some(({ images }) => images.length) && pages.flatMap(({ images }) => images).every(({ dpi }) => dpi >= 299))
      assert.ok(fonts.size > 0 && [...fonts.values()].every(Boolean), 'all of its fonts')
    }
    assert.deepEqual([around!.pages[0]!.width.toFixed(3), around!.pages[0]!.height], [(10.25 + print.pages * 0.0025).toFixed(3), 8.25])
    assert.match(around!.pages[0]!.lines[0]!.text, /^To Sherlock Holmes she is always the woman\./)
    assert.deepEqual([...screen.notes, ...print.notes, ...cover.skipped], [])
    assert.equal(cover.notes.filter(note => !note.includes('spine')).length, 0)
  })

  test('gives exactly the same files every time', async () => {
    const make = async () => {
      const fresh = createConverter(host)
      const book = await fresh.read({ files: sample, name: 'sample' }, bookFile)
      return [await fresh.epub(book, NOW), (await fresh.pdf(book, NOW)).pdf, (await fresh.cover(book, NOW)).pdf!]
    }
    const [first, second] = [await make(), await make()]
    assert.deepEqual(first.map(bytes => bytes.length), second.map(bytes => bytes.length))
    assert.ok(first.every((bytes, i) => Buffer.compare(bytes, second[i]!) === 0))
  })
})

suite('Markdown', () => {
  test('needs nothing but the text: titles come from the headings, the files or the folder', async () => {
    const book = await read({ '1.md': '# The Start\n\nHello.', '02-the_long-road.md': 'No heading.', '3.md': 'Three.', '4.md': '# Chapter 4: Home\n\nBye.' })
    assert.equal(book.settings.title, 'My Book')
    assert.deepEqual(outline(book), ['chapter 1 The Start', 'chapter 2 The Long Road', 'chapter 3', 'chapter 4 Home'])
  })

  test('a title that is only a number is the number of its chapter, so both formats leave it out if the author wants no numbers', async () => {
    const contents = { '1.md': '# 1\n\nFirst.', '2.md': '# 2. The End\n\nSecond.', '3.md': 'Third.' }
    for (const [style, headings, tops, list] of [
      ['1', ['1', '2. The End', '3'], ['— 1 —', '— 2 —', '— 3 —'], ['1', '2. The End', '3']],
      ['none', ['', 'The End', ''], ['First.', 'The End', 'Third.'], ['1', 'The End', '3']],
    ] as const) {
      const book = await read(contents, `chapter-number: "${style}"\ncontents-page: false\ndrop-caps: false`)
      const epub = await check(await converter.epub(book, NOW))
      const bare = (html: string) => html.replace(/<[^>]+>/g, '')
      assert.deepEqual([1, 2, 3].map(n => /<h1(?![^>]*hidden)[^>]*>(.*?)<\/h1>/s.exec(epub[`EPUB/text/ch00${n}.xhtml`]!)?.[1] ?? '').map(bare), headings)
      assert.deepEqual([...epub['EPUB/nav.xhtml']!.matchAll(/<a href="text\/ch[^>]*>(.*?)<\/a>/g)].map(([, name]) => bare(name!)), list)
      const { pages } = await readPdf((await converter.pdf(book, NOW, true)).pdf)
      assert.deepEqual(pages.slice(-3).map(({ lines }) => lines[0]!.text.trim()), tops)
    }
  })

  test('can be in any of the encodings that Windows programs write', async () => {
    const start = '# Café\n\n“Où ?”'
    const utf16 = new Uint8Array(Uint16Array.from(`\uFEFF${start}`, character => character.charCodeAt(0)).buffer)
    const ansi = Uint8Array.from('# Caf\xE9\n\n\x93O\xF9 ?\x94', character => character.charCodeAt(0))
    for (const bytes of [start, `\uFEFF${start}`, utf16, ansi]) {
      const book = await read({ '1.md': bytes })
      assert.deepEqual([outline(book), words(book)], [['chapter 1 Café'], ['“Où ?”']])
    }
  })

  test('missing, broken and online images are skipped and listed, and the book is still made', async () => {
    const book = await read({
      'text/1.md': '# One\n\nBefore.\n\n![](../images/map.png)\n\n![](gone.png)\n\n![](https://example.com/x.png)\n\n![](../fake.jpg) After.\n\n![](../cut.png)',
      'images/map.png': png, 'fake.jpg': 'not an image', 'cut.png': png.subarray(0, 5000),
    }, 'cover: nowhere.jpg')
    assert.deepEqual(book.skipped.map(line => line.split(' in ')[0]!.split(',')[0]), ['gone.png', 'https://example.com/x.png', '../fake.jpg', '../cut.png', 'nowhere.jpg'])
    assert.deepEqual([...book.pictures.values()].map(({ path }) => path), ['images/map.png'])
    const epub = await check(await converter.epub(book, NOW))
    assert.equal(Object.keys(epub).filter(path => path.startsWith('EPUB/media/')).length, 1)
    assert.ok((await converter.pdf(book, NOW)).pages > 3)
  })

  test('characters that no font has are listed, unless the author adds a font that does', async () => {
    const chapters = { '1.md': '# Messages\n\n“Привет, Zoë,” it said. \u{1F600} ♥', '2.md': '# Nothing Special\n\nCafé – naïve.' }
    const { notes } = await converter.pdf(await read(chapters), NOW)
    assert.equal(notes.length, 1)
    assert.match(notes[0]!, /instead of \u{1F600} ♥ \(in Chapter One: Messages\)/u)
    const font = new Uint8Array(readFileSync(new URL('../../../fonts/source-sans-3/Regular.otf', import.meta.url)))
    assert.match((await converter.pdf(await read({ ...chapters, 'fonts/own.otf': font }), NOW)).notes[0]!, /instead of \u{1F600} \(/u)
  })

  test('images inside the text itself stay the same ones, so that they aren\'t made smaller again after every change', async () => {
    const source = { files: files({ '1.md': `# One\n\n![][map]\n\n[map]: <data:image/png;base64,${Buffer.from(drawPng(300, 200, () => [90])).toString('base64')}>` }), name: 'my-book' }
    const [first, second] = [await converter.read(source, { settings: {} }), await converter.read(source, { settings: { justify: false } })]
    assert.equal(first.pictures.size, 1)
    assert.ok([...first.pictures.values()][0]!.bytes === [...second.pictures.values()][0]!.bytes)
  })

  test('files that Git LFS has not fetched are explained', async () => {
    const pointer = 'version https://git-lfs.github.com/spec/v1\noid sha256:4d7a\nsize 12345\n'
    const book = await read({ '1.md': '# Start\n\n![](map.png)', 'map.png': pointer, 'cover.jpg': pointer })
    assert.equal(book.skipped.length, 2)
    assert.ok(book.skipped.every(line => line.includes('Git LFS')))
    await assert.rejects(read({ '1.docx': pointer }), /1\.docx can't be read: it's in Git LFS/)
  })

  test('an image that only Typst finds fault with is left out of the PDF', async () => {
    const damaged = png.slice()
    damaged.fill(0, 60, 3000)
    const book = await read({ '1.md': '# One\n\nText.\n\n![](map.png)\n\nMore.', 'map.png': damaged })
    const { skipped, pages } = await converter.pdf(book, NOW)
    assert.match(skipped.join(), /map\.png/)
    assert.ok(pages > 0)
  })

  test('HTML, scene breaks, dashes and quotes are tidied up', async () => {
    const book = await read({ '1.md': '# One\n\n"I\'m <em>here</em>," she said - "at 6 p.m." \'Til then--wait.\n\n<center>* * *</center>\n\nNext.<br>Line. <span onclick="x()">Safe</span> [too]{onclick="x()"}\n\n<script>alert(1)</script>\n\n#\n\n<div align="center">\n\nMiddle.\n\n</div>\n\n<p style="text-align: right">Edge.</p>\n\nLast.\n\n---' })
    const [text] = words(book)
    assert.match(text!, /“I’m here,” she said\u00A0– “at 6\u00A0p\.m\.” ’Til then–wait\./)
    assert.doesNotMatch(text!, /alert|onclick/)
    assert.equal(book.sections[0]!.blocks.filter(({ t }) => t === 'HorizontalRule').length, 2)
    assert.deepEqual(book.sections[0]!.blocks.filter(({ t }) => t === 'Div').map(({ c }) => c[0][1][0]), ['center', 'right'])
    await check(await converter.epub(book, NOW))
  })

  test('an empty line between scenes is a scene break, and anywhere else it\'s just space', async () => {
    const book = await read({
      '1.md': '# One\n\n\\ \n\nFirst.\n\n\\ \n\nSecond.\n\n&nbsp;\n\nThird.\n\n\\ \n\n***\n\n::: center\nA sign\n\n\\ \n\non a door\n:::\n\n\\ \n\nLast.\n\n\\ \n',
      'afterword.md': '# Afterword\n\nThanks.\n\n\\ \n\nBye.',
    }, 'scene-break: line')
    const kinds = book.sections.map(({ blocks }) => blocks.map(({ t, c }) => t === 'Div' ? c[0][1][0] : t).join(' '))
    assert.deepEqual(kinds, ['Para HorizontalRule Para HorizontalRule Para HorizontalRule center blank-line Para', 'Para blank-line Para'])
    const epub = await check(await converter.epub(book, NOW))
    assert.deepEqual(['ch001', 'ch002'].map(name => epub[`EPUB/text/${name}.xhtml`]!.match(/<hr/g)?.length), [3, undefined])
    assert.match(epub['EPUB/text/ch001.xhtml']!, /A sign<\/p>\s*<div class="blank-line">/)
    const { pages } = await readPdf((await converter.pdf(book, NOW)).pdf)
    assert.equal(pages.reduce((sum, { strokes }) => sum + strokes.length, 0), 3)
  })

  test('the description can have italics, which e-book libraries get without the stars', async () => {
    const book = await read({ '1.md': '# One\n\nText.' }, 'description: |-\n  1986. She said *"no"*.\n\n  He **left**.\n  - Twice')
    const { 'EPUB/content.opf': details } = await check(await converter.epub(book, NOW))
    assert.match(details!, /<dc:description[^>]*>1986\. She said “no”\.\s+He left\.\s+- Twice<\/dc:description>/)
  })

  test('links between chapters work, and links to nowhere become words', async () => {
    const book = await read({ '1.md': '# One\n\nSee [two](2.md), [its end](2.md#the-end) and [nothing](3.md).', '2.md': '# Two\n\n## The end\n\nBye.' })
    const { 'EPUB/text/ch001.xhtml': first } = await check(await converter.epub(book, NOW))
    assert.match(first!, /<a href="ch002\.xhtml#s2">two<\/a>, <a href="ch002\.xhtml#s2-the-end">its\s+end<\/a>\s+and\s+nothing/)
  })
})

suite('The PDF', () => {
  const chapters = { '1.md': '# 1\n\nSee [the map](https://example.com/), or [the end](2.md).[^1]\n\n[^1]: A *note*.', '2.md': '# 2\n\nThe end.', 'cover.png': png }
  const text = ({ lines }: { lines: { text: string }[] }) => lines.map(({ text }) => text).join('|')
  const links = ({ pages }: { pages: { links: number }[] }) => pages.reduce((sum, { links }) => sum + links, 0)

  test('for print has the same pages, but no cover, links, bookmarks or details of the book', async () => {
    const book = await read(chapters, 'title: Both\nauthor: Jane\ndescription: A blurb')
    const [screen, print] = [await readPdf((await converter.pdf(book, NOW)).pdf), await readPdf((await converter.pdf(book, NOW, true)).pdf)]
    assert.deepEqual([screen.title, screen.author, screen.outline, links(screen)], ['Both', 'Jane', ['Chapter One', 'Chapter Two'], 8])
    assert.deepEqual([print.title, print.author, print.outline, links(print)], [undefined, undefined, [], 0])
    assert.deepEqual(print.pages.map(text), screen.pages.slice(2).map(text))
    assert.match(print.pages.map(text).join(), /1A note\./)
  })

  test('only has bleed for print, if there are images that run to the edge or the author asks for it', async () => {
    const image = { ...chapters, '3.md': '# 3\n\n![](map.png)\n\nText.', 'map.png': png }
    for (const [contents, yaml, print, size] of [
      [chapters, '', true, [5, 8]], [chapters, 'bleed: 0.25in', true, [5.25, 8.5]], [chapters, 'bleed: 0.25in', false, [5, 8]],
      [image, '', true, [5, 8]], [image, 'images: { map.png: full page }', true, [5.125, 8.25]], [image, 'images: { map.png: full page }', false, [5, 8]], [image, 'images: { map.png: full page }\nbleed: 0', true, [5, 8]],
    ] as const) {
      const made = await converter.pdf(await read(contents, yaml), NOW, print)
      const { width, height } = (await readPdf(made.pdf)).pages.at(-1)!
      assert.deepEqual([width, height, made.bleed], [...size, size[0] > 5], yaml)
    }
  })

  test('has images at 150 DPI for screens and 300 for print, which don\'t move anything, and says which are too small', async () => {
    const widths = [1200, 800, 300, 100]
    const contents = { '1.md': `# Four Sizes\n\n${widths.map(width => `Text.\n\n![](${width}.png){width=2in}`).join('\n\n')}`, ...Object.fromEntries(widths.map(width => [`${width}.png`, drawPng(width, width / 2, (x, y) => [(x * y) % 256])])) }
    const make = async (yaml: string, print: boolean) => {
      const { pdf, notes } = await converter.pdf(await read(contents, yaml), NOW, print)
      const { pages, fonts } = await readPdf(pdf)
      assert.ok(fonts.size > 0 && [...fonts.values()].every(Boolean), 'all of its fonts')
      const images = pages.flatMap(({ images }) => images)
      return { dpi: images.map(({ dpi }) => dpi), notes, layout: [images.map(({ dpi, ...box }) => box), pages.map(({ lines }) => lines)] }
    }
    const [screen, lighter, print] = await Promise.all([make('', false), make('screen-dpi: 72', false), make('', true)])
    // They're never enlarged. Print only needs new versions of the ones that are far too large.
    assert.deepEqual([screen.dpi, lighter.dpi, print.dpi], [[150, 150, 150, 50], [72, 72, 72, 50], [300, 400, 150, 50]])
    assert.deepEqual([lighter.layout, print.layout], [screen.layout, screen.layout])
    assert.deepEqual([screen.notes, lighter.notes], [[], []])
    assert.deepEqual(print.notes, ['Images look their best in print from 300 DPI. At their size on the page, these have fewer: 300.png (150 DPI, should be 600 × 300 pixels), 100.png (50 DPI, should be 600 × 300 pixels).'])
  })

  test('has an image before a chapter at its own size, however much room there is on the page before it', async () => {
    const widths = await Promise.all([2, 4, 8, 13].map(async count => {
      const { pdf } = await converter.pdf(await read({ '1.md': `# 1\n\n${'I ran.\n\n'.repeat(count)}`, '2.md': '![](map.png)\n\n# 2\n\nThe end.', 'map.png': drawPng(300, 500, () => [120]) }), NOW)
      const { left, right } = (await readPdf(pdf)).pages.flatMap(({ images }) => images)[0]!
      return Math.round(right - left)
    }))
    assert.deepEqual(widths, widths.map(() => 144))
  })

  test('for print stays the same with bleed and crop marks around its pages', async () => {
    const image = { '1.md': `# One\n\n${'Some words. '.repeat(400)}\n\n![](map.png){.full-page}\n\n${'Some words. '.repeat(400)}`, 'map.png': drawPng(150, 240, () => [90]) }
    const make = async (yaml: string) => (await readPdf((await converter.pdf(await read(image, yaml), NOW, true)).pdf)).pages
    const plain = await make('bleed: 0')
    for (const [yaml, bleed, around] of [['', 9, 9], ['bleed: 0\ncrop-marks: true', 0, 27], ['crop-marks: true', 9, 27], ['bleed: 0.25in\ncrop-marks: true', 18, 36]] as const) {
      const marks = yaml.includes('marks')
      const pages = await make(yaml)
      assert.equal(pages.length, plain.length)
      pages.forEach(({ width, height, strokes, lines, images }, i) => {
        // Pages with an even number are on the left. There's no bleed at the spine.
        const onLeft = i % 2 > 0
        const [left, right] = marks ? [around, around] : onLeft ? [around, 0] : [0, around]
        assert.deepEqual([width * 72, height * 72].map(Math.round), [left + 360 + right, 576 + 2 * around], yaml)
        const round = (n: number) => Math.round(n * 5) / 5
        assert.deepEqual(lines.map(({ x, y, text }) => [round(x - left), round(y - around), text]), plain[i]!.lines.map(({ x, y, text }) => [round(x), round(y), text]), yaml)
        for (const image of images) assert.ok(image.left < left - (onLeft ? bleed : 0) + 0.1 && image.right > left + 360 + (onLeft ? 0 : bleed) - 0.1 && image.bottom < around - bleed + 0.1 && image.top > around + 576 + bleed - 0.1, 'fills the bleed')

        assert.equal(strokes.length, marks ? 8 : 0)
        for (const stroke of strokes) {
          const away = Math.max(left - stroke.right, stroke.left - (left + 360), around - stroke.top, stroke.bottom - (around + 576))
          assert.ok(away > Math.max(bleed, 9) - 0.01, `${away}pt away from the page`)
          const near = (sides: number[], cuts: number[]) => sides.every(side => cuts.some(cut => Math.abs(side - cut) < 0.01))
          assert.ok(near([stroke.left, stroke.right], [left, left + 360]) || near([stroke.bottom, stroke.top], [around, around + 576]), 'in line with a cut')
        }
      })
    }
  })

  test('counts from the title page, and again from chapter one', async () => {
    const { labels } = await readPdf((await converter.pdf(await read(chapters), NOW)).pdf)
    assert.deepEqual(labels, ['A', 'B', 'i', 'ii', 'iii', 'iv', '1', '2'])
  })

  test('has its contents page before the first chapter, also when the chapters only have numbers', async () => {
    const { pages } = await readPdf((await converter.pdf(await read({ 'dedication.md': 'For Tom.', ...chapters }), NOW)).pdf)
    assert.deepEqual(pages.map(text).filter(Boolean).slice(1), ['For Tom.', 'Contents|Chapter One 1|Chapter Two 2', '— Chapter One —|See the map, or the end.1|1A note.|1', '— Chapter Two —|The end.|2'])
  })

  test('has its contents page where the chapter list puts it', async () => {
    const contents = { 'dedication.md': 'For Tom.', 'about-the-author.md': '# About Jane\n\nShe writes.', '1.md': '# Alpha\n\nText.', '2.md': '![](map.png){.full-page}\n\n# Beta\n\nText.', 'map.png': png }
    const make = async (list: string, yaml = '') => {
      const book = await read(contents, `chapters: [${list}]\ntitle-page: false\nfront-matter-numbers: roman\n${yaml}`)
      const { pages } = await readPdf((await converter.pdf(book, NOW)).pdf)
      const epub = await check(await converter.epub(book, NOW))
      const files = [...epub['EPUB/content.opf']!.matchAll(/<itemref idref="(\w+)"/g)].map(([, id]) => id === 'nav' ? 'contents' : /<img|(Tom|Jane|Alpha|Beta)(?!.*<img)/s.exec(epub[`EPUB/text/${id!.replace('_xhtml', '.xhtml')}`]!)![0])
      return { inPdf: pages.map(page => page.images.length ? 'image' : text(page)).filter(Boolean), inEpub: files.join(), notes: book.notes.length }
    }
    // Before the first chapter, foreword and so on, unless the list says otherwise
    assert.deepEqual(await make('dedication, about-the-author, 1, 2'), {
      inPdf: ['For Tom.', 'Contents|About Jane iv|1 Alpha 1|2 Beta 3|iii', 'About Jane|She writes.|iv', '— Chapter One —|Alpha|Text.|1', 'image', '— Chapter Two —|Beta|Text.|3'],
      inEpub: 'Tom,contents,Jane,Alpha,<img,Beta', notes: 0,
    })
    const front = await make('about-the-author, dedication, contents page, 1, 2')
    assert.deepEqual([front.inPdf[2], front.inEpub, front.notes], ['Contents|About Jane i|1 Alpha 1|2 Beta 3|v', 'Jane,Tom,contents,Alpha,<img,Beta', 0])
    // After the start of the story, it only moves in the PDF
    const middle = await make('dedication, 1, Table of Contents, 2, about-the-author')
    assert.deepEqual([middle.inPdf[2], middle.inPdf[3], middle.inEpub, middle.notes], ['Contents|1 Alpha 1|2 Beta 5|About Jane|3', 'image', 'Tom,contents,Alpha,<img,Beta,Jane', 1])
    const last = await make('dedication, 1, 2, about-the-author, contents', 'back-matter-numbers: continue')
    assert.deepEqual([last.inPdf.at(-1), last.inEpub, last.notes], ['Contents|1 Alpha 1|2 Beta 3|About Jane 4|5', 'Tom,contents,Alpha,<img,Beta,Jane', 1])
    assert.ok(!(await make('dedication, contents page, 1, 2', 'contents-page: false')).inPdf.some(text => text.startsWith('Contents')))
  })

  const sentence = 'To Sherlock Holmes she is always the woman. I have seldom heard him mention her under any other name. '
  const near = (actual: number, expected: number, what: string) => assert.ok(Math.abs(actual - expected) < 0.2, `${what}: ${actual}, not ${expected}`)

  test('keeps its headers and page numbers away from the edge of the paper, or puts them where the author wants', async () => {
    const make = async (yaml: string) => {
      const book = await read({ '1.md': `# One\n\n${sentence.repeat(50)}` }, `author: Jane\n${yaml}`)
      const { pages } = await readPdf((await converter.pdf(book, NOW)).pdf)
      const { lines, height } = pages.filter(({ lines }) => /^\d+$/.test(lines.at(-1)?.text ?? ''))[1]!
      const [header, first, second] = lines, [last, number] = lines.slice(-2)
      const step = first!.y - second!.y
      return { top: height * 72 - header!.y, aboveText: (header!.y - first!.y) / step, belowText: (last!.y - number!.y) / step, bottom: number!.y, sizes: [header!.size, number!.size], textSize: first!.size }
    }
    for (const look of Object.keys(LOOKS)) {
      const { top, aboveText, belowText, bottom, sizes, textSize } = await make(`look: ${look}`)
      assert.ok(top > 35.8 && bottom > 35.8, `half an inch from the edge in the ${look} look: ${top}, ${bottom}`)
      assert.ok(aboveText > 1.25 && aboveText < 2.05 && belowText > 1.25 && belowText < 2.55, `close to the text in the ${look} look: ${aboveText}, ${belowText} lines`)
      for (const size of sizes) near(size, textSize * (look === 'large-print' ? 0.95 : 0.85), `size in the ${look} look`)
    }
    const own = await make('header-size: 7pt\nheader-from-top: 0.4in\nfooter-from-bottom: 0.6in')
    near(own.top - 0.7 * 7, 0.4 * 72, 'from the edge to the top of the header')
    near(own.bottom, 0.6 * 72, 'from the page number to the edge')
    assert.deepEqual(own.sizes.map(Math.round), [7, 7])
    const far = await make('header-from-top: 3in\nfooter-from-bottom: 3in')
    near(far.aboveText, 1, 'lines above the text, however far down the author wants it')
    near(far.belowText, 1, 'lines below the text')
  })

  test('has the halves of a double-page image next to each other, wherever it is', async () => {
    const wide = '![](wide.png){.double-page}', tall = '![](tall.png){.full-page}'
    const images = { 'wide.png': drawPng(200, 160, () => [90]), 'tall.png': drawPng(100, 160, () => [90]) }
    const lastPages = new Set<number>()
    for (const length of [9, 24]) {
      const words = `${sentence}\n\n`.repeat(length)
      const { pages } = await readPdf((await converter.pdf(await read({ '1.md': `# One\n\n${words}${tall}\n\n${wide}`, '2.md': `${wide}\n\n# Two\n\n${words}${wide}\n\n${words}`, ...images }, 'title-page: false\ncontents-page: false'), NOW)).pdf)
      const onPages = (test: (page: typeof pages[number]) => boolean) => pages.flatMap((page, i) => test(page) ? [i + 1] : [])
      const [left, right] = [onPages(({ images: [image] }) => image!?.right > 361), onPages(({ images: [image] }) => image!?.left < -1)]
      assert.deepEqual([left.length, right], [3, left.map(page => page + 1)])
      assert.ok(left.every(page => page % 2 === 0), `on pages ${left}`)
      // After the text of the chapter, in their order, and nothing is lost
      const [last] = onPages(page => text(page).includes('Chapter Two')), end = onPages(page => page.lines.length > 2).findLast(page => page < last!)!
      assert.deepEqual([onPages(({ images: [image] }) => image!?.left > -1 && image!.right < 361)[0]! > end, left[0]! > end, left[1]! < last!], [true, true, true])
      assert.equal(pages.map(text).join(' ').match(/Sherlock/g)!.length, 3 * length)
      lastPages.add(end % 2)
    }
    assert.equal(lastPages.size, 2, 'on the left and on the right')
  })

  test('can have an image on a page of its own inside the margins, with the header, the page number and a caption', async () => {
    const contents = { '1.md': `# Alpha\n\n${sentence.repeat(30)}\n\n![A map](map.png){.KIND}\n\n${sentence.repeat(30)}`, '2.md': `![A map](map.png){.KIND}\n\n# Beta\n\n${sentence}`, 'map.png': drawPng(300, 600, () => [90]) }
    const make = async (kind: string, yaml = '') => {
      const book = await read({ ...contents, '1.md': contents['1.md'].replace('KIND', kind), '2.md': contents['2.md'].replace('KIND', kind) }, `author: Jane\n${yaml}`)
      const { pdf, shape: { width, height, inside, outside, top, bottom } } = await converter.pdf(book, NOW)
      const pages = (await readPdf(pdf)).pages.flatMap(({ images: [image], lines }, i) => image ? [{ ...image, lines, area: { left: i % 2 ? outside : inside, right: width - (i % 2 ? inside : outside), bottom, top: height - top } }] : [])
      return { pages, words: pages.map(({ lines }) => lines.map(({ text }) => text)), epub: (await check(await converter.epub(book, NOW)))['EPUB/text/ch001.xhtml']! }
    }
    const plain = await make('text-area')
    assert.deepEqual(plain.words.map(words => words.map(word => word.replace(/^\d+$/, 'number'))), [['Alpha', 'number'], ['number']]) // The second one is before the title
    for (const { left, right, bottom, top, area } of plain.pages) {
      near(top, area.top, 'top')
      near(bottom, area.bottom, 'bottom')
      near(left + right, area.left + area.right, 'in the middle')
    }
    const captioned = await make('text-area', 'image-captions: true')
    assert.deepEqual(captioned.words.map(words => words.at(-2)), ['A map', 'A map'])
    for (const { bottom, area, lines } of captioned.pages) assert.ok(lines.at(-2)!.y < bottom && lines.at(-2)!.y > area.bottom, 'under the image, and above the margin')
    assert.match(captioned.epub, /class="full-page captioned"[^]*<em>A map<\/em>/)
    assert.deepEqual((await make('text-area', 'image-headers: false')).words, [[], []])
    // There's no room for any of that around an image that runs to the edges
    const full = await make('full-page', 'image-captions: true')
    assert.deepEqual(full.words, [[], []])
    assert.doesNotMatch(full.epub, /captioned|<em>/)
  })

  test('has its lines on a grid if the author wants, and says where that, the margins and the cut are', async () => {
    const paragraphs = `${sentence.repeat(4)}\n\n`.repeat(12)
    const book = await read({ '1.md': `# One\n\n${paragraphs}***\n\n${paragraphs}` }, 'page-bottoms: grid\ntitle-page: false\ncontents-page: false\nmargin-inside: 1in\ncrop-marks: true')
    for (const print of [false, true]) {
      const { pdf, shape } = await converter.pdf(book, NOW, print)
      const { pages } = await readPdf(pdf)
      assert.ok(pages.length > 4)
      pages.forEach(({ lines, width, height, strokes }, i) => {
        const text = lines.slice(1, -1).filter(({ text }) => /[a-z]{3}/.test(text))
        near(Math.min(...text.map(({ x }) => x)), i % 2 ? shape.outside : shape.inside, `left margin of page ${i + 1}`)
        for (const { y } of text) {
          const above = shape.lastBaseline - (height * 72 - y)
          near(above, Math.round(above / shape.step) * shape.step, `line on page ${i + 1}`)
        }
        const marks = (all: number[]) => [...new Set(all.map(Math.round))].sort((a, b) => a - b)
        const [left, right] = i % 2 ? [shape.cut, shape.spineSlug] : [shape.spineSlug, shape.cut]
        const expected = print ? [[left, width * 72 - right], [shape.cut, height * 72 - shape.cut]] : [[], []]
        assert.deepEqual([marks(strokes.filter(({ top, bottom }) => top - bottom > 1).map(({ left }) => left)), marks(strokes.filter(({ left, right }) => right - left > 1).map(({ bottom }) => bottom))], expected.map(marks), `cut of page ${i + 1}`)
      })
    }
  })

  test('says on which page everything with a title starts, as a file for print has no bookmarks', async () => {
    const book = await read({ 'front/dedication.md': 'For you.', 'part-one.md': '# Part One', '1.md': '# Alpha\n\nText.', '2.md': '# Beta\n\nText.', 'back/about-me.md': '# About Me\n\nText.', 'cover.png': png }, 'chapters: [front/dedication.md, contents page, part-one.md, 1.md, 2.md, back/about-me.md]')
    for (const print of [false, true]) {
      const { pdf, outline, start } = await converter.pdf(book, NOW, print)
      const { pages } = await readPdf(pdf)
      assert.deepEqual(outline.map(({ title, inside }) => `${inside ? '> ' : ''}${title}`), ['Contents', 'Part One', '> Chapter One: Alpha', '> Chapter Two: Beta', 'About Me'])
      for (const { title, page } of outline) assert.match(text(pages[page - 1]!), new RegExp(title.split(': ').at(-1)!, 'i'))
      assert.equal(outline[1]!.page, start)
    }
  })

  test('has as many empty lines above and below a title as the author wants, whatever is in it', async () => {
    const story = `${sentence.repeat(3)}\n\n${sentence.repeat(4)}\n\n`.repeat(5)
    const numbers = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`${i + 1}.md`, `\n# ${i + 1}\n\n${'I ran. '.repeat(20 * i)}\n\n${story}`]))
    const titles = { '1.md': `# Home\n\n${story}`, '2.md': `# A Quiet Morning by the Sea, and What Came After It\n\n${story}`, '3.md': `# Extraordinarily Uncharacteristically\n\n${story}`, 'epilogue.md': `# Epilogue\n\n${story}`, 'about.md': `# About the Author\n\n${story}` }
    for (const [contents, yaml, above, below] of [
      [numbers, 'chapter-number: 1', 6, 4], [numbers, 'chapter-number: 1\npage-bottoms: grid\nchapter-space-above: 3\nchapter-space-below: 7', 3, 7],
      [titles, '', 6, 4], [titles, 'look: classic', 5, 3], [titles, 'chapter-number: none\nchapter-space-above: 0\nchapter-space-below: 1', 0, 1], [titles, 'look: modern\nchapter-number-position: beside', 3, 4],
    ] as const) {
      const { pdf, shape } = await converter.pdf(await read({ ...contents, 'copyright.md': '© 2026 Jane' }, `title-page: false\ncontents-page: false\n${yaml}`), NOW)
      const { pages } = await readPdf(pdf)
      const first = shape.lastBaseline - (shape.lines - 1) * shape.step
      const lineOf = (down: number) => (down - first) / shape.step + 1
      const openings = pages.filter(({ lines }) => lines[0] && lines[0].size > shape.size + 0.5)
      assert.equal(openings.length, Object.keys(contents).length, yaml)
      for (const { lines, height } of openings) {
        const text = lines.findIndex(({ size, text }) => Math.abs(size - shape.size) < 0.01 && /[a-z]{3}/.test(text))
        const [top, bottom, start] = [lines[0]!, lines[text - 1]!, lines[text]!]
        near(72 * height - top.y - 0.8 * top.size, first - 0.8 * shape.size + above * shape.step, `space above "${top.text}" with ${yaml}`)
        near(lineOf(72 * height - start.y) - 1 - Math.floor(lineOf(72 * height - bottom.y) + 0.2), below, `empty lines below "${bottom.text}" with ${yaml}`)
      }
    }
  })

  test('has the same ISBN in the e-book and on the copyright page, however it\'s written', async () => {
    for (const [isbn, printed] of [['"ISBN-13: 978-0-306-40615-7"', '978-0-306-40615-7'], ['0306406152', '0306406152'], ['978 0 306 40615 7', '978 0 306 40615 7']] as const) {
      const book = await read({ '1.md': '# One\n\nText.' }, `isbn: ${isbn}`)
      assert.equal(words(book)[0]!.split('|').at(-1), `ISBN ${printed}`)
      const { 'EPUB/content.opf': details } = await check(await converter.epub(book, NOW))
      assert.match(details!, /<dc:identifier[^>]*>(urn:isbn:)?9780306406157</)
      assert.deepEqual(book.notes, [])
    }
    for (const [isbn, reason] of [['TBD', /isn't an ISBN/], ['978-0-306-40615-8', /has a typo/]] as const) {
      const book = await read({ '1.md': '# One\n\nText.' }, `isbn: ${isbn}`)
      const { 'EPUB/content.opf': details } = await check(await converter.epub(book, NOW))
      assert.match(details!, /<dc:identifier[^>]*>urn:uuid:/)
      assert.match(book.notes.join(), reason)
    }
  })

  test('has the copyright text at the bottom of its page, or at the top', async () => {
    for (const [yaml, top] of [['', false], ['\ncopyright-position: top', true]] as const) {
      const { pages } = await readPdf((await converter.pdf(await read(chapters, `rights: © 2026 Jane\nisbn: 978-1-234-56789-7${yaml}`), NOW)).pdf)
      const { lines, height } = pages.find(({ lines }) => lines[0]?.text.startsWith('©'))!
      assert.ok(top ? height * 72 - lines[0]!.y < 65 : lines.at(-1)!.y < 90, `${lines[0]!.y}`)
    }
  })

  test('can have the first line of a chapter in small capitals, however many words fit on it', async () => {
    // This font has no small capitals, so they're made from capitals. That makes them easy to tell apart here.
    const contents = { '1.md': `# One\n\n${sentence.repeat(3)}`, '2.md': '# Two\n\nIt was dark.', '3.md': `# Three\n\nLondon, 1888\\\n${sentence.repeat(3)}` }
    const make = async (yaml: string) => {
      const { pages } = await readPdf((await converter.pdf(await read(contents, `title-page: false\ncontents-page: false\nfont: Crimson Text\n${yaml}`), NOW)).pdf)
      return pages.map(({ lines }) => lines.slice(1, -1).map(({ text }) => text))
    }
    const upper = (text: string) => text === text.toUpperCase()
    const plain = await make('drop-caps: false\nopening-line-small-caps: true\nopening-small-caps: 2')
    assert.ok(plain.every(lines => lines.every((line, i) => upper(line) === !i)), plain.join('|'))
    assert.match(plain[0]!.join(' '), /^TO SHERLOCK HOLMES SHE IS ALWAYS THE WOMAN\. I HAVE SELDOM heard/)
    const beside = await make('opening-line-small-caps: true')
    assert.match(beside[0]!.join(' '), /^O SHERLOCK HOLMES SHE IS ALWAYS THE [A-Z .]*\b[a-z]/)
    assert.deepEqual([beside[1], beside[2]![0]], [['IT WAS DARK.'], 'ONDON, 1888'])
    // Without it, the number of words counts
    assert.match((await make('drop-caps: false\nopening-small-caps: 2'))[0]![0]!, /^TO SHERLOCK Holmes she/)
  })

  test('has every word once next to a drop cap, whatever the chapter starts with', async () => {
    const contents = { '1.md': '# One\n\nI ran.', '2.md': `# Two\n\n[Bonjour](https://example.com/), he said. ${sentence}`, '3.md': `# Three\n\n[]{#here}*To* be sure. ${sentence}`, '4.md': `# Four\n\nSee [this](3.md#here). ${sentence}`, '5.md': `# Five\n\nRoses are red,\\\nViolets are blue,\\\nSugar is sweet,\\\nAnd so are you.\\\n${sentence}` }
    const { pages } = await readPdf((await converter.pdf(await read(contents, 'title-page: false\ncontents-page: false'), NOW)).pdf)
    const starts = pages.map(({ lines }) => lines.slice(1, -1).map(({ text }) => text))
    assert.deepEqual(starts[0], ['I ran.'])
    assert.match(starts[1]![0]!, /^onjour, he said\./)
    assert.match(starts[2]![0]!, /^o be sure\./)
    assert.match(starts[3]![0]!, /^ee this\./)
    assert.deepEqual(starts[4]!.slice(0, 4), ['oses are red,', 'Violets are blue,', 'RSugar is sweet,', 'And so are you.'])
  })
})

suite('Word', () => {
  const lines = ['It was a dark night, and "nobody" was out.', 'She said *nothing* at all - not a **word**.', 'Then it rained.', 'And it rained.', 'It didn\'t stop.']
  const chapter = (text: string) => [...lines, text].map(line => paragraph(line))

  test('keeps the headings, text, images and tables', async () => {
    const book = await read({
      'My Novel.docx': word([
        paragraph('My Novel', { align: 'center' }), paragraph('by Jane Smith', { align: 'center' }), paragraph('80,000 words'), pageBreak,
        heading('Dedication'), paragraph('For Tom.'),
        heading('The Storm'), ...chapter('The end of one.'), picture('A map of the coast'), heading('Later', 2), table([['Name', 'Age'], ['Ann', '41']]),
        pageBreak, heading('Chapter 2 – The Calm'), ...chapter('One.'), paragraph('* * *', { align: 'center' }), ...chapter('The end.'),
      ], png),
    }, 'title: My Novel')
    assert.deepEqual(outline(book), ['dedication Dedication', 'chapter 1 The Storm', 'chapter 2 The Calm'])
    assert.match(book.notes.join(), /left out the title page/)
    const [, storm, calm] = book.sections
    assert.deepEqual(storm!.blocks.slice(-4).map(({ t }) => t), ['Para', 'Para', 'Header', 'Table'])
    assert.match(words(book)[1]!, /and “nobody” was out\.\|She said nothing at all\u00A0– not a word\./)
    assert.match(words(book)[1]!, /didn’t/)
    assert.equal(calm!.blocks.filter(({ t }) => t === 'HorizontalRule').length, 1)
    assert.equal(book.pictures.size, 1)
    await check(await converter.epub(book, NOW))
    assert.ok((await converter.pdf(book, NOW)).pages > 5)
  })

  test('finds chapters whose titles are just text, and scenes separated by an empty line', async () => {
    const book = await read({
      'draft.docx': word([
        paragraph('**CHAPTER ONE**', { align: 'center' }), ...chapter('Pause.'), paragraph(''), ...chapter('One.'),
        paragraph('**CHAPTER TWO**', { align: 'center' }), ...chapter('Two.'), paragraph('Epilogue'), ...chapter('Three.'),
      ]),
    })
    assert.deepEqual(outline(book), ['chapter 1', 'chapter 2', 'unnumbered Epilogue'])
    assert.equal(book.sections[0]!.blocks.filter(({ t }) => t === 'Div').length, 1)
  })

  test('a caption from Word is printed under its image in both formats, and one from Markdown only if you ask', async () => {
    const figure = [picture('A map'), paragraph('The north shore', { style: 'Caption' })]
    for (const [contents, yaml, shown] of [[{ '1.docx': word([heading('Home'), paragraph('x'), ...figure, paragraph('y')], png) }, '', true], [{ '1.md': '# Home\n\nx\n\n![The north shore](map.png)\n\ny', 'map.png': png }, '', false], [{ '1.md': '# Home\n\nx\n\n![The north shore](map.png)\n\ny', 'map.png': png }, 'image-captions: true', true]] as const) {
      const book = await read(contents, yaml)
      const epub = await check(await converter.epub(book, NOW))
      assert.equal(/<em>The north\s+shore<\/em>/.test(epub['EPUB/text/ch001.xhtml']!), shown)
      assert.ok((await converter.pdf(book, NOW)).pages > 2)
    }
  })

  test('several files make one book', async () => {
    const book = await read({ '10.docx': word([heading('The End'), paragraph('x')]), '2.docx': word([heading('The Middle'), paragraph('x')]), '1.md': '# The Start\n\nx' })
    assert.deepEqual(outline(book), ['chapter 1 The Start', 'chapter 2 The Middle', 'chapter 3 The End'])
  })

  test('says which file it can\'t open, such as one with a password', async () => {
    await assert.rejects(read({ '1.docx': word([paragraph('x')]), '2.docx': new Uint8Array([0xD0, 0xCF, 0x11, 0xE0]) }), /2\.docx can't be read. It may be damaged, or locked with a password/)
  })
})

suite('Every setting', () => {
  const text = 'To Sherlock Holmes she is always *the* woman—I have seldom heard him mention her under any other name. In his eyes she eclipses the whole of her sex. '.repeat(3)
  const source = files({
    'dedication.md': 'For *you*.', '1.md': `![](map.png)\n\n# Part One: Here\n\n# "Quite" a long title for such a short chapter\n\n"${text}"\n\n${text}[^1]\n\n[^1]: A note.\n\n***\n\n${`${text}\n\n`.repeat(6)}`,
    '2.md': `# 2\n\n"No," he said.\n\n> ${text}\n\n![A caption](map.png)\n\n${`${text}\n\n`.repeat(5)}![](boat.svg)\n\n- ${text}\n- ${text}\n\n| ${text}`, 'afterword.md': '# Afterword\n\nBye.', 'map.png': png, 'cover.png': png,
    'boat.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="260"><path d="M60 180h280l-50 50H110zM200 170V30l110 120z" /></svg>',
  })
  const choices: Record<string, unknown[]> = {
    'text': ['', 'Something "special" #1 \\ $x$ *y* <b>'], 'long': ['', 'A\n\nB'], 'toggle': [true, false], 'length': ['0', '0.3in', '9mm'], 'size': ['8pt', '14pt', '30pt'], 'image': ['', 'map.png'],
    'font': ['', 'EB Garamond', 'Crimson Text', 'Libre Baskerville', 'Spectral', 'Source Serif 4', 'Source Sans 3', 'Cormorant Garamond'],
  }
  const runs = 8
  for (let run = 0; run < runs; run++) {
    test(`makes a PDF, mix ${run + 1} of ${runs}`, async () => {
      const settings = Object.fromEntries(SETTINGS.map(({ key, type, options, min, max }, i) => {
        const values = options?.map(([value]) => value) ?? (type === 'number' ? [min, max, Math.ceil((min! + max!) / 2)] : choices[type]!)
        return [key, values[(run + (values.length === 2 ? Math.floor(run / 2) * (i % 2) + i : 0)) % values.length]]
      }))
      Object.assign(settings, { 'font-size': ['7pt', '9pt', '12pt', '16pt'][run % 4], 'line-height': [1, 1.4, 1.8][run % 3], 'cover': '', 'language': ['en', 'fr', 'de-CH', 'xx', 'pl'][run % 5] })
      const bookFile: BookFile = { settings, images: { 'map.png': PLACEMENTS[run % PLACEMENTS.length]! } }
      const book = await converter.read({ files: source, name: 'mix' }, bookFile)
      assert.ok((await converter.pdf(book, NOW, run % 2 > 0)).pages > 8)
      if (run % 2) assert.ok((await converter.cover(book, NOW)).pdf)
      await check(await converter.epub(book, NOW))
    })
  }
})

test('Files that share a folder lose it, and it names the book', () => {
  const { files: inside, name } = withoutRoot(files({ 'my-book/1.md': '', 'my-book/images/a.png': '' }))
  assert.deepEqual([[...inside.keys()], name], [['1.md', 'images/a.png'], 'my-book'])
  assert.equal(withoutRoot(files({ '1.md': '', 'images/a.png': '' })).files.size, 2)
  assert.equal(withoutRoot(files({ 'My Novel.docx': '' })).name, 'My Novel')
})

test('One file in a zip can be replaced, and the others stay as they are', () => {
  const zip = (text: string) => zipSync({ 'mimetype': [strToU8('a book'), { level: 0 }], 'list.xml': strToU8(text), 'text/1.xhtml': strToU8('Text. '.repeat(50)) }, { mtime: '2026-01-02T03:04:05' })
  assert.deepEqual(replaceInZip(zip('short'), 'list.xml', strToU8('a longer one'.repeat(9))), zip('a longer one'.repeat(9)))
})

test('Titles become file names that Windows accepts', () => {
  assert.equal(fileName('Who? Me: A "Novel" / Part 1.'), 'Who Me - A Novel Part 1')
  assert.equal(fileName('???'), 'book')
})
