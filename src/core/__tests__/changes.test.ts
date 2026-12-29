// Changing a book that's been made before, as authors do on the web page.
import assert from 'node:assert/strict'
import { suite, test } from 'node:test'
import { strToU8 } from 'fflate'
import { host } from '../../cli/host.ts'
import { FALLBACK, builtIn, fontFiles } from '../fonts.ts'
import { createImages } from '../images.ts'
import type { Files } from '../files.ts'
import { createConverter } from '../index.ts'
import { makePdf } from '../pdf.ts'
import { SETTINGS, type Setting, type Settings } from '../settings.ts'
import { loadTypst, type Typst } from '../typst.ts'
import { drawPng } from './png.ts'

const NOW = new Date('2026-01-02T03:04:05Z')
const text = 'To Sherlock Holmes she is always *the* woman—I have seldom heard him mention her under any other name. In his eyes she eclipses and predominates the whole of her sex. '
const story = Array.from({ length: 10 }, (_, i) => text.repeat(1 + i * 5 % 4)).join('\n\n')
const picture = drawPng(600, 400, (x, y) => [(x * y) % 256])
const folder = (contents: Record<string, string | Uint8Array>): Files => new Map(Object.entries(contents).map(([path, content]) => [path, typeof content === 'string' ? strToU8(content) : content]))
const files = folder({
  'dedication.md': 'For *you*.', 'foreword.md': `# Foreword\n\n${text}`, '1.md': `# 1\n\n${story}\n\n***\n\n${text}[^1]\n\n[^1]: A note.\n\n![](map.png)\n\n${story}`,
  '2.md': `![](map.png)\n\n# A Title\n\n> ${text}\n\n${story}`,
  '3.md': `![](map.png){.full-page}\n\n# Another\n\n${story}\n\n![](map.png){.double-page}\n\n${story}\n\n![](map.png){.text-area}\n\n![](map.png){.double-page}`,
  'about.md': `# About the Author\n\n${text}`, 'map.png': picture, 'front.png': drawPng(500, 800, () => [90]),
})

/** Something else for the settings that don't have a list, or where the last one on it moves the text. */
const others: Partial<Settings> = {
  'title': 'Another Title', 'subtitle': 'A Subtitle', 'author': 'John Watson', 'cover': 'none', 'publisher': 'A House', 'rights': 'All rights reserved.', 'isbn': '978-3-16-148410-0', 'date': '2020-01-01', 'description': 'About *it*.',
  'series': 'A Series', 'series-number': '2', 'chapter-title-style': 'italic', 'chapter-title-size': '26.4pt', 'chapter-number-size': '17pt', 'scene-break': 'line', 'scene-break-size': '14pt', 'header-size': '7pt', 'header-from-top': '0.3in', 'footer-from-bottom': '0.4in', 'contents-title': 'Inside',
  'screen-dpi': 72, 'spine-width': '10mm', 'back-cover': 'front.png', 'barcode': 'map.png', 'bleed': '3mm', 'cover-image-bleed': '9pt',
}
const otherFor = ({ key, type, options, default: usual }: Setting) => others[key] ?? (type === 'toggle' ? !usual : options?.map(([value]) => value).findLast(value => value && value !== usual))

const converter = createConverter(host)
const images = createImages(host.codec)
let typst: Typst

/** Makes PDFs without the memory of other ones, and counts how often that lays out the book. */
function start() {
  let layouts = 0
  const counting: Typst = { ...typst, layout: (...given) => {
    layouts++
    return typst.layout(...given)
  } }
  return async (settings: Partial<Settings>, print = false, book = files) => {
    layouts = 0
    const { pdf, pages } = await makePdf(counting, images, await converter.read({ files: book, name: 'book' }, { settings }), NOW, print)
    return { pdf: Buffer.from(pdf).toString('latin1'), pages, layouts }
  }
}

suite('Changing a setting', async () => {
  typst = await loadTypst(await host.typst(), await Promise.all([...fontFiles(builtIn('Merriweather')!), fontFiles(builtIn(FALLBACK)!)[0]!].map(host.font)))
  const make = start()

  test('only lays out the whole book if it can move the text, and gives the same as from the start', async () => {
    const usual = { 'chapter-number': '1', 'isbn': '978-0-306-40615-7' }
    const first = await make(usual)
    assert.ok(first.pages > 12 && first.layouts > 2, `${first.pages} pages, ${first.layouts} layouts`)
    const slow: string[] = []
    for (const setting of SETTINGS) {
      const { key, reach } = setting
      if (reach === 'global') continue
      const value = otherFor(setting)
      const settings = { ...usual, [key]: value }
      assert.notEqual(value, undefined, `This test needs a value for ${key}`)
      const forScreens = await make(settings)
      if (reach === 'local') assert.notEqual(forScreens.pdf, first.pdf, `${key} makes no difference`)
      else assert.equal(forScreens.pdf, first.pdf, `${key} makes a difference`)
      if (reach === 'epub') continue
      const changed = reach === 'print' ? await make(settings, true) : forScreens
      if (changed.layouts > 2) slow.push(`${key}: ${value}`)
      assert.equal(changed.pdf, (await start()(settings, reach === 'print')).pdf, `${key} depends on what came before`)
    }
    assert.deepEqual(slow, [])
  })

  test('gives the same as from the start, whatever came before and whatever it\'s for', async () => {
    let settings: Partial<Settings> = {}
    for (const [change, print] of [
      [{ 'chapter-space-above': 2 }, false], [{ 'header-align': 'outside', 'bleed': '3mm' }, true], [{ 'chapter-title-size': '40pt' }, false], [{ 'scene-break': 'blank', 'cover': 'none' }, false], [{ 'justify': false }, true],
      [{ 'chapter-title-size': '26pt', 'chapter-number': 'none' }, true], [{ 'justify': true, 'contents-page': false }, false], [{ 'chapter-space-above': 6, 'chapter-number': '1', 'title': 'Another Title' }, false], [{ 'cover': '', 'page-bottoms': 'grid' }, true],
    ] as [Partial<Settings>, boolean][]) {
      settings = { ...settings, ...change }
      assert.equal((await make(settings, print)).pdf, (await start()(settings, print)).pdf, JSON.stringify(change))
    }
  })

  test('starts again if the author has replaced an image', async () => {
    // There are about ten lines left on the page. The first image can shrink to that, but the second is too tall.
    const book = (height: number) => folder({ '1.md': `# 1\n\n${'I ran.\n\n'.repeat(13)}![](map.png)\n\n${story}`, 'map.png': drawPng(300, height, () => [120]) })
    const before = await make({}, false, book(367))
    const changed = await make({}, false, book(604))
    assert.notEqual(before.pdf, changed.pdf)
    assert.equal(changed.pdf, (await start()({}, false, book(604))).pdf)
  })

  test('starts again if a double-page image would no longer start on the left', async () => {
    const book = folder({ 'foreword.md': `# Foreword\n\n${text}\n\n![](map.png){.double-page}\n\n${story}`, '1.md': `# 1\n\n${text}`, 'map.png': picture })
    const settings = { 'title-page': false, 'contents-page': false }
    await make({ 'title-page': false }, false, book)
    assert.equal((await make(settings, false, book)).pdf, (await start()(settings, false, book)).pdf)
  })
})
