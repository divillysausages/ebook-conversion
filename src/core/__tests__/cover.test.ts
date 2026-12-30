// The cover for print, made for books with any number of pages.
import assert from 'node:assert/strict'
import { suite, test } from 'node:test'
import { strToU8 } from 'fflate'
import { host } from '../../cli/host.ts'
import { makeCover } from '../cover.ts'
import { builtIn, fontFiles } from '../fonts.ts'
import { createImages } from '../images.ts'
import { createConverter } from '../index.ts'
import { barsOf } from '../isbn.ts'
import { readBookFile } from '../settings.ts'
import { loadTypst } from '../typst.ts'
import { readPdf } from './pdf.ts'
import { drawPng, png, resolution } from './png.ts'

const NOW = new Date('2026-01-02T03:04:05Z')
const converter = createConverter(host)
const images = createImages(host.codec)
const typst = loadTypst(await host.typst(), await Promise.all(fontFiles(builtIn('Merriweather')!).map(host.font)))

/** As high and as wide as a page of 5 × 8 inches. */
const front = drawPng(250, 400, x => x < 20 ? [20, 40, 60] : [200, 180, 40])

async function make(yaml: string, pages: number, files: Record<string, Uint8Array> = { 'cover.png': front }) {
  const book = await converter.read({ files: new Map(Object.entries({ '1.md': strToU8('# One\n\nText.'), ...files })), name: 'Book' }, readBookFile(`title: Night Train\nauthor: Ann Smith\n${yaml}`).book)
  const cover = await makeCover(await typst, images, book, pages, NOW)
  const { pages: [page], fonts } = await readPdf(cover.pdf!)
  return { ...cover, ...page!, fonts }
}

suite('The cover for print', () => {
  test('is as large as Amazon\'s calculator says, unless the author knows the width of the spine', async () => {
    for (const [yaml, pages, width, spine] of [
      ['', 38, 10.345, '0.095in (2.4mm)'], ['paper: cream', 320, 11.05, '0.8in (20.3mm)'], ['paper: white', 300, 10.926, '0.676in (17.2mm)'], ['paper: premium-color', 300, 10.954, '0.704in (17.9mm)'],
      ['spine-width: 0.8in', 300, 11.05, '0.8in (20.3mm)'], ['spine-width: 20mm', 300, 11.037, '0.787in (20.0mm)'],
    ] as const) {
      const cover = await make(yaml, pages)
      assert.deepEqual([Math.round(cover.width * 1000) / 1000, cover.height, cover.spine, cover.size], [width, 8.25, spine, `${width} × 8.25in`], yaml)
    }
    const { notes } = await make('spine-width: 0.3in', 300)
    assert.deepEqual(notes.filter(note => note.includes('spine')), ['The spine is set to 0.3in (7.6mm), but 300 pages should be about 0.75in (19.0mm) thick.'])
  })

  test('has the title and the author on the spine, if that\'s thick enough', async () => {
    const [thin, thick, narrow] = await Promise.all([make('', 79), make('', 80), make('spine-width: 0.16in', 80)])
    assert.deepEqual(thin.lines, [])
    assert.match(thin.notes.join(), /no title on the spine, as Amazon only allows that from 80 pages/)
    assert.deepEqual(thick.lines.map(({ text }) => text), ['NIGHT TRAIN', 'ANN SMITH'])
    assert.doesNotMatch(thick.notes.join(), /no title/)
    // The spine starts after the bleed and the back, and the text stays 1/16 of an inch away from both folds
    for (const { x } of thick.lines) assert.ok(x > 369 + 4.5 && x < 369 + 80 * 0.0025 * 72 - 4.5, String(x))
    assert.deepEqual(narrow.lines, [])
    assert.match(narrow.notes.join(), /no title on the spine, as it's too narrow/)
  })

  test('has the description on the back, and keeps the place for the barcode free', async () => {
    const text = (sentences: number) => `description: |-\n  It was *late*.\n  The train was not.\n\n  ${'Nobody got off. '.repeat(sentences)}`
    const [short, long, tooLong] = await Promise.all([make(text(1), 38), make(text(90), 38), make(text(300), 38)])
    assert.deepEqual(short.lines.map(({ text }) => text), ['It was late.', 'The train was not.', 'Nobody got off.'])
    for (const { x, y } of [...short.lines, ...long.lines]) assert.ok(x >= 9 + 18 && x < 9 + 360 - 18 && y > 9 + (0.25 + 1.2) * 72, `${x}, ${y}`)
    assert.ok(long.lines.length > 20)
    assert.doesNotMatch(long.notes.join(), /too long/)
    assert.match(tooLong.notes.join(), /too long for the back/)
    assert.match((await make('', 38)).notes.join(), /back of the cover is empty/)
  })

  test('runs into the bleed with sharp images, and has all of its fonts', async () => {
    const { images: drawn, fonts, notes } = await make('description: Hello.', 100, { 'cover.png': drawPng(2400, 3840, () => [90]) })
    assert.ok(drawn.every(({ dpi }) => dpi >= 299 && dpi <= 301), drawn.map(({ dpi }) => dpi).join())
    assert.deepEqual(drawn[0], { left: 0, bottom: 0, right: 10.5 * 72, top: 8.25 * 72, dpi: 300 })
    const [left, right] = [9 + 360 + 18, 10.5 * 72]
    // It's drawn once on the page itself, and then again next to every edge
    assert.ok(drawn.some(image => Math.abs(image.left - left) < 0.01 && Math.abs(image.right - (right - 9)) < 0.01 && Math.abs(image.bottom - 9) < 0.01))
    assert.ok(Math.max(...drawn.slice(1).map(image => image.right)) > right && Math.max(...drawn.slice(1).map(({ top }) => top)) > 8.25 * 72 && Math.min(...drawn.slice(1).map(({ bottom }) => bottom)) < 0)
    assert.ok(fonts.size > 0 && [...fonts.values()].every(Boolean))
    assert.doesNotMatch(notes.join(), /DPI|cut off/)
    assert.match((await make('', 100)).notes.join(), /cover\.png \(50 DPI, should be 1500 × 2400 pixels\)/)
  })

  test('can have an image on the back, and says which size images should have', async () => {
    const { lines, notes, images: drawn } = await make('description: Hello.', 38, { 'cover.png': front, 'back-cover.png': drawPng(800, 800, () => [90]) })
    assert.deepEqual(lines, [])
    assert.ok(drawn.some(image => Math.abs(image.bottom - 9) < 0.01 && image.left < 0 && image.dpi === 100))
    assert.match(notes.join('\n'), /back-cover\.png has another shape than the page, so 38% of it is cut off\. It would fit at 1500 × 2400 pixels, or 1575 × 2475 with bleed\./)
    assert.match(notes.join('\n'), /these have fewer: back-cover\.png \(100 DPI, should be 1500 × 2400 pixels\), cover\.png \(50 DPI, should be 1500 × 2400 pixels\)/)
  })

  test('has the barcode in its place: whole, in its own proportions and with its own pixels', async () => {
    const bars = (width: number, height: number) => drawPng(width, height, x => [x % 4 < 2 ? 0 : 255])
    const dark = drawPng(1500, 2400, () => [20])
    // A tall one, a wide one, and one with far more pixels than paper can show
    for (const [yaml, width, height] of [['', 600, 500], ['', 900, 300], ['crop-marks: true', 4000, 2500]] as const) {
      const { images: drawn, shape, notes, height: sheet } = await make(yaml, 38, { 'cover.png': dark, 'back-cover.png': dark, 'barcode.png': bars(width, height) })
      const { x, y, width: wide, height: high, filled } = shape.barcode!
      assert.ok(filled)
      const { left, right, top, bottom, dpi } = drawn.at(-1)!
      const [across, down] = [right - left, top - bottom]
      assert.ok(Math.abs(across / down - width / height) < 0.001, `${across} × ${down}`)
      assert.ok(Math.abs(Math.max(across / (wide - 14.4), down / (high - 7.2)) - 1) < 0.001, `${across} × ${down}`)
      assert.ok(Math.abs((left + right) / 2 - (x + wide / 2)) < 0.01 && Math.abs(sheet * 72 - (top + bottom) / 2 - (y + high / 2)) < 0.01, JSON.stringify(drawn.at(-1)))
      assert.equal(dpi, Math.round(width / across * 72))
      assert.doesNotMatch(notes.join(), /barcode/)
    }
  })

  test('takes any image as the barcode, or none, and says if it has too few pixels or is damaged', async () => {
    const small = drawPng(120, 100, x => [x % 4 < 2 ? 0 : 255])
    const chosen = await make('barcode: 978.png', 38, { 'cover.png': front, '978.png': small })
    assert.ok(chosen.shape.barcode?.filled)
    assert.match(chosen.notes.join(), /978\.png \(\d+ DPI, should be \d+ × \d+ pixels\)/)
    const none = await make('barcode: printer', 38, { 'cover.png': front, 'barcode.png': small })
    assert.equal(none.shape.barcode?.filled, false)
    assert.equal(none.images.length, (await make('', 38)).images.length)
    const drawing = await make('', 38, { 'cover.png': front, 'barcode.svg': strToU8('<svg xmlns="http://www.w3.org/2000/svg" width="150" height="100"><rect width="9" height="100"/></svg>') })
    assert.ok(drawing.shape.barcode?.filled)
    const damaged = small.slice()
    damaged.fill(0, 45, 70)
    const without = await make('', 38, { 'cover.png': front, 'barcode.png': damaged })
    assert.match(without.skipped.join(), /^barcode\.png, in the cover for print: it's damaged/)
    assert.ok(!without.shape.barcode?.filled)
    // It's never the front, even if there's no other image
    const { cover, barcode } = await converter.read({ files: new Map([['1.md', strToU8('# One')], ['978.png', small]]), name: 'Book' }, { settings: { barcode: '978.png' } })
    assert.deepEqual([cover, barcode?.name], [undefined, 'barcode.png'])
  })

  test('can make the barcode from the ISBN, with sharp bars of the right size', async () => {
    for (const yaml of ['', 'crop-marks: true', 'font: Spectral']) {
      const { fills, lines, shape, notes, height, images: drawn, fonts } = await make(`barcode: isbn\nisbn: 978-0-306-40615-7\n${yaml}`, 38)
      const { x, y, width: wide, height: high, filled } = shape.barcode!
      assert.ok(filled)
      assert.equal(drawn.length, (await make(yaml, 38)).images.length)
      const [box, ...bars] = fills
      const near = (a: number, b: number) => Math.abs(a - b) < 0.02
      assert.ok(near(box!.left, x) && near(box!.right, x + wide) && near(height * 72 - box!.top, y) && near(box!.top - box!.bottom, high), JSON.stringify(box))
      const unit = 0.012 * 72
      const [first, last] = [bars[0]!, bars.at(-1)!]
      assert.ok(near(last.right - first.left, 95 * unit))
      assert.ok(first.left - x >= 11 * unit && x + wide - last.right >= 7 * unit, 'enough white next to it')
      assert.deepEqual(bars.map(({ left, right }) => [Math.round((left - first.left) / unit), Math.round((right - left) / unit)]), barsOf('9780306406157').map(([start, width]) => [start, width]))
      assert.ok(bars.every(({ left, right }) => [left - first.left, right - left].every(size => near(size, Math.round(size / unit) * unit))), 'whole units')
      assert.deepEqual(lines.map(({ text }) => text.replaceAll(' ', '')), ['ISBN978-0-306-40615-7', '9780306406157'])
      assert.ok(lines.every(line => line.y > box!.bottom && line.y < box!.top))
      assert.ok([...fonts.values()].every(Boolean))
      assert.doesNotMatch(notes.join(), /barcode/)
    }
  })

  test('prefers an image over the ISBN, unless the author asks for that one', async () => {
    const small = drawPng(600, 500, x => [x % 4 < 2 ? 0 : 255])
    const files = { 'cover.png': front, 'barcode.png': small }
    const image = await make('isbn: 978-0-306-40615-7', 38, files)
    assert.deepEqual([image.fills.length, image.shape.barcode?.filled], [1, true])
    assert.ok((await make('barcode: ISBN\nisbn: 978-0-306-40615-7', 38, files)).fills.length > 1)
    const { notes } = await converter.read({ files: new Map(Object.entries({ '1.md': strToU8('# One'), ...files })), name: 'Book' }, { settings: { barcode: 'isbn' } })
    assert.match(notes.join(), /barcode\.png isn't used/)
    // The exact file, even if its name would mean another one in a link
    const other = drawPng(300, 200, () => [0])
    const { barcode } = await converter.read({ files: new Map(Object.entries({ '1.md': strToU8('# One'), 'New 2/barcode.png': small, 'New%202/barcode.png': other })), name: 'Book' }, { settings: { barcode: 'New%202/barcode.png' } })
    assert.equal(barcode!.bytes, other)
    // An ISBN alone changes nothing, as the printer may be the one to add the barcode
    const alone = await make('isbn: 978-0-306-40615-7', 38)
    assert.deepEqual([alone.fills.length, alone.shape.barcode?.filled], [0, false])
  })

  test('leaves the space for the barcode and says why, if there\'s something wrong with the ISBN', async () => {
    for (const [isbn, reason] of [['', /which isn't set/], ['978-0-306-40615-8', /978-0-306-40615-8 has a typo/], ['12345', /"12345" isn't an ISBN/]] as const) {
      const { fills, shape, notes } = await make(`barcode: isbn\nisbn: "${isbn}"`, 38)
      assert.deepEqual([fills.length, shape.barcode?.filled], [0, false])
      assert.match(notes.join(), reason)
    }
    const { lines, notes } = await make('barcode: isbn\nisbn: 0306406152', 38)
    assert.match(lines[0]!.text, /9780306406157/)
    assert.match(notes.join(), /9780306406157, which is 0306406152 in the 13 digits/)
  })

  test('lets the description use the space if there won\'t be a barcode', async () => {
    const long = `description: ${'Nobody got off. '.repeat(100)}`
    const [without, reserved] = await Promise.all([make(`barcode: none\n${long}`, 38), make(long, 38)])
    assert.equal(without.shape.barcode, undefined)
    assert.ok(without.lines[0]!.size > reserved.lines[0]!.size)
    const lowest = Math.min(...without.lines.map(({ y }) => y))
    assert.ok(lowest < 9 + 1.45 * 72 && lowest > 9 + 0.5 * 72, String(lowest))
    assert.match(without.notes.join(), /description can use its space/)
    const { notes } = await make(`barcode: none\ndescription: ${'Nobody got off. '.repeat(900)}`, 38)
    assert.match(notes.join('\n'), /too long for the back of the cover\.$/m)
  })

  test('cuts off the bleed that an image already has, going by its shape, unless the author knows better', async () => {
    const draw = (width: number, height: number, dpi?: number) => drawPng(width, height, () => [90], dpi ? resolution(dpi) : {})
    // How far each image should go past the page at the left, at the right, and at the top and bottom, in points
    for (const [yaml, front, back, expected, said] of [
      ['', draw(1000, 1600), draw(1000, 1600), [[0, 0, 0], [0, 0, 0]], []],
      ['', draw(1050, 1650), draw(1025, 1650), [[9, 9, 9], [9, 0, 9]], ['around it', 'on three sides']],
      ['', draw(1025, 1650), draw(1050, 1650), [[0, 9, 9], [9, 9, 9]], ['on three sides', 'around it']],
      ['page-size: A5', draw(1540, 2160), draw(1510, 2160), [[8.5, 8.5, 8.5], [8.5, 0, 8.5]], ['around it', 'on three sides']],
      ['bleed: 0.25in', draw(1100, 1700), draw(1050, 1650), [[18, 18, 18], [9, 9, 9]], ['around it', 'around it']],
      ['page-size: 8x8in', draw(825, 825), draw(825, 825, 100), [[0, 0, 0], [9, 9, 9]], ['around it']],
      ['cover-image-bleed: 0', draw(1025, 1600), draw(1050, 1600), [[4.5, 4.5, 0], [9, 9, 0]], []],
      ['cover-image-bleed: 0.25in', draw(1100, 1700), draw(1050, 1700), [[18, 18, 18], [18, 0, 18]], []],
    ] as const) {
      const { width, height, images: drawn, notes } = await make(`${yaml}\nspine-width: 1in`, 38, { 'cover.png': front, 'back-cover.png': back })
      const bleed = yaml.startsWith('bleed') ? 18 : 9, [across, down] = [(width * 72 - 72) / 2 - bleed, height * 72 - 2 * bleed]
      const starts = { front: bleed + across + 72, back: bleed }
      const over = (start: number) => (image: typeof drawn[number]) => [start - image.left, image.right - start - across, image.top - bleed - down, bleed - image.bottom].map(side => Math.round(side * 10) / 10)
      for (const [side, [left, right, ends]] of [['front', expected[0]], ['back', expected[1]]] as const) {
        const found = drawn.map(over(starts[side]))
        assert.ok(found.some(sides => [left, right, ends, ends].every((side, i) => Math.abs(sides[i]! - side) <= 0.1)), `${yaml} ${side}: ${JSON.stringify(found)}`)
      }
      assert.deepEqual(notes.flatMap(note => /has the shape of the page with .* of bleed (.*), so that's cut off/.exec(note)?.[1] ?? []), said, yaml)
    }
    // The PDF for screens doesn't show that part either
    for (const [yaml, [wide, high], page, box] of [['', [1050, 1650], [360, 576], [-9, -9, 369, 585]], ['cover-image-bleed: 0', [1000, 1600], [360, 576], [0, 0, 360, 576]], ['cover-image-bleed: 9pt', [1050, 1250], [360, 432], [-9, -9, 369, 441]]] as const) {
      const book = await converter.read({ files: new Map([['1.md', strToU8('# One\n\nText.')], ['cover.png', draw(wide, high)]]), name: 'Book' }, readBookFile(yaml).book)
      const { width, height, images: [image] } = (await readPdf((await converter.pdf(book, NOW)).pdf)).pages[0]!
      assert.deepEqual([[width * 72, height * 72], [image!.left, image!.bottom, image!.right, image!.top]].map(sides => sides.map(Math.round)), [page, box], yaml)
    }
  })

  test('has crop marks if the author asks for them, and marks for the folds', async () => {
    const { width, height, strokes, shape } = await make('crop-marks: true', 200)
    assert.deepEqual([width, height], [10.5 + 0.25 + 0.5, 8.75])
    const [left, right, bottom, top] = [27, width * 72 - 27, 27, height * 72 - 27]
    const upright = strokes.filter(stroke => stroke.top - stroke.bottom > 1).map(stroke => Math.round(stroke.left))
    const flat = strokes.filter(stroke => stroke.right - stroke.left > 1).map(stroke => Math.round(stroke.bottom))
    assert.deepEqual([...new Set(upright)].sort((a, b) => a - b), [left, left + 360, left + 396, right])
    assert.deepEqual([...new Set(flat)].sort((a, b) => a - b), [bottom, top])
    // Which is also where the web page draws them
    assert.deepEqual([shape.cut, ...shape.folds, shape.width - shape.cut, shape.height - shape.cut].map(Math.round), [left, left + 360, left + 396, right, top])
    for (const stroke of strokes) assert.ok(stroke.right <= left - 9 || stroke.left >= right + 9 || stroke.top <= bottom - 9 || stroke.bottom >= top + 9, 'outside of the bleed')
  })

  test('says what it needs, and does without images that are damaged', async () => {
    const read = (files: Record<string, Uint8Array>) => converter.read({ files: new Map(Object.entries({ '1.md': strToU8('# One\n\nText.'), ...files })), name: 'Book' }, { settings: { description: 'Hello.' } })
    const damaged = png.slice()
    damaged.fill(0, 60, 3000)
    const without = await makeCover(await typst, images, await read({}), 38, NOW)
    assert.equal(without.pdf, undefined)
    assert.match(without.notes.join(), /needs an image for the front/)
    const back = await makeCover(await typst, images, await read({ 'cover.png': front, 'back-cover.png': damaged }), 38, NOW)
    assert.match(back.skipped.join(), /^back-cover\.png, in the cover for print: it's damaged/)
    assert.deepEqual((await readPdf(back.pdf!)).pages[0]!.lines.map(({ text }) => text), ['Hello.'])
    const none = await makeCover(await typst, images, await read({ 'cover.png': damaged }), 38, NOW)
    assert.match(none.skipped.join(), /^cover\.png, in the cover for print: it's damaged/)
    assert.match(none.notes.join(), /needs an image for the front/)
  })
})
