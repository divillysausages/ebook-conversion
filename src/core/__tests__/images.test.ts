// Images of many kinds, with the real programs that read and write them.
import assert from 'node:assert/strict'
import { suite, test } from 'node:test'
import decodeJpeg, { init as startDecoder } from '@jsquash/jpeg/decode.js'
import encodeJpeg, { init as startEncoder } from '@jsquash/jpeg/encode.js'
import { strToU8 } from 'fflate'
import { host } from '../../cli/host.ts'
import { createImages, inspect, type Drawing } from '../images.ts'
import { createConverter } from '../index.ts'
import { loadTypst } from '../typst.ts'
import { readPdf } from './pdf.ts'
import { drawPng, png } from './png.ts'

const images = createImages(host.codec)
const [RED, BLUE] = [[255, 0, 0], [0, 0, 255]]
/** Red above blue. */
const flag = (height: number) => (_: number, y: number) => y < height / 2 ? RED : BLUE

async function drawJpeg(width: number, height: number): Promise<Uint8Array> {
  await startEncoder(await host.codec('jpeg-encoder'))
  const data = new Uint8ClampedArray(width * height * 4).fill(255)
  for (let i = 0; i < width * height; i++) data.set(flag(height)(0, Math.floor(i / width)), i * 4)
  return new Uint8Array(await encodeJpeg({ data, width, height } as ImageData, { quality: 95 }))
}

/** What a camera notes down: which way it was held, and how many dots there are in an inch (2) or a centimetre (3). */
function exif(turn: number, dots: number, unit = 2): Buffer {
  const data = Buffer.alloc(70)
  data.write('II*\0\x08\0\0\0\x04\0', 'latin1')
  const entries = [[0x112, 3, turn], [0x11A, 5, 62], [0x11B, 5, 62], [0x128, 3, unit]] as const
  entries.forEach(([number, type, value], i) => {
    data.writeUInt16LE(number, 10 + 12 * i)
    data.writeUInt16LE(type, 12 + 12 * i)
    data.writeUInt32LE(1, 14 + 12 * i)
    data.writeUInt32LE(value, 18 + 12 * i)
  })
  data.writeUInt32LE(dots, 62)
  data.writeUInt32LE(1, 66)
  return data
}
const withExif = (jpeg: Uint8Array, ...notes: Parameters<typeof exif>) => new Uint8Array(Buffer.concat([jpeg.subarray(0, 2), Buffer.from('\xFF\xE1\0\x4EExif\0\0', 'latin1'), exif(...notes), jpeg.subarray(2)]))

/** Where most programs put the resolution of a JPEG: how many dots there are in an inch (1) or a centimetre (2). */
function withDots(jpeg: Uint8Array, dots: number, unit: number): Uint8Array {
  const file = Buffer.from(jpeg)
  assert.equal(file.toString('latin1', 6, 10), 'JFIF')
  file[13] = unit
  for (const at of [14, 16]) file.writeUInt16BE(dots, at)
  return new Uint8Array(file)
}

/** The resolution of a PNG. The file has it in dots per metre: across, down, and a 1 for the metre. */
function resolution(dpi: number): Record<string, Uint8Array> {
  const pHYs = Buffer.alloc(9, 1)
  for (const at of [0, 4]) pHYs.writeUInt32BE(Math.round(dpi / 0.0254), at)
  return { pHYs }
}
/** Four colours, as in files for a printing press: 16 × 24 pixels of red. */
const cmyk = new Uint8Array(Buffer.from('/9j/7gAOQWRvYmUAZAAAAAAA/9sAQwAQCwwODAoQDg0OEhEQExgoGhgWFhgxIyUdKDozPTw5Mzg3QEhcTkBEV0U3OFBtUVdfYmdoZz5NcXlwZHhcZWdj/8AAFAgAGAAQBEMRAE0RAFkRAEsRAP/EABUAAQEAAAAAAAAAAAAAAAAAAAAG/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAA4EQwBNAFkASwAAPwC/QSDVIAAAAAAP/9k=', 'base64'))
const gif = new Uint8Array(Buffer.from('GIF89a\x02\0\x01\0\x80\0\0\0\0\0\xFF\xFF\xFF,\0\0\0\0\x02\0\x01\0\0\x02\x02\x04\x0A\0;', 'latin1'))

async function pixelsOf({ bytes, pixels }: Drawing): Promise<{ width: number, height: number, at(x: number, y: number): number[] }> {
  await startDecoder(await host.codec('jpeg-decoder'))
  const { data, width, height } = pixels ? { ...pixels, data: bytes } : await decodeJpeg(bytes as unknown as ArrayBuffer)
  const channels = data.length / width / height
  return { width, height, at: (x, y) => [...data.subarray((y * width + x) * channels, (y * width + x) * channels + Math.min(channels, 3))] }
}
const near = (color: number[], wanted: number[], name: string) => assert.ok(color.every((value, i) => Math.abs(value - wanted[i]!) < 12), `${name}: ${color.join()} should be ${wanted.join()}`)

/** How large the images in a chapter are in the PDF for print, in points, and what the author is told about them. */
async function print(text: string, files: Record<string, Uint8Array>): Promise<{ sizes: number[][], notes: string[] }> {
  const converter = createConverter(host)
  const book = await converter.read({ files: new Map(Object.entries({ '1.md': strToU8(`# One\n\n${text}`), ...files })), name: 'Book' }, { settings: {} })
  const { pdf, notes } = await converter.pdf(book, new Date('2026-01-02'), true)
  const { pages } = await readPdf(pdf)
  return { sizes: pages.flatMap(({ images }) => images).map(({ left, bottom, right, top }) => [right - left, top - bottom].map(Math.round)), notes }
}

suite('Images in a PDF', () => {
  test('have the width that\'s in the text, in pixels if it has no unit', async () => {
    const widths = { '200': 150, '200px': 150, '2in': 144, '2inch': 144, '50%': 126, '1.2.3in': 192, '1.2.3': 192 } // The last two make no sense
    const text = [...Object.keys(widths).map(width => `![](a.png){width=${width}}`), '<img src="a.png" width="200">'].join('\n\n')
    const { sizes } = await print(text, { 'a.png': drawPng(400, 40, flag(40)) })
    assert.deepEqual(sizes.map(([width]) => width), [...Object.values(widths), 150])
  })

  test('are printed at the size that\'s set in their file, but with at least 150 dots per inch', async () => {
    const draw = (width: number, dpi?: number) => drawPng(width, width / 2, flag(width / 2), dpi ? resolution(dpi) : {})
    const files = { 'plain.png': draw(300), '96.png': draw(300, 96), '200.png': draw(300, 200), '300.png': draw(300, 300), 'wide.png': draw(600), 'tiny.png': draw(20, 300) }
    assert.deepEqual(await print(`${Object.keys(files).slice(0, -1).map(name => `![](${name})`).join('\n\n')}\n\nText ![](tiny.png)`, files), {
      sizes: [[144, 72], [144, 72], [108, 54], [72, 36], [252, 126], [5, 2]],
      notes: ['Images look their best in print from 300 DPI. At their size on the page, these have fewer: '
        + 'plain.png (150 DPI, should be 600 × 300 pixels, with 300 DPI in the file or {width=2in} in the text), '
        + '96.png (150 DPI, should be 600 × 300 pixels, with 300 DPI in the file or {width=2in} in the text), '
        + '200.png (200 DPI, should be 450 × 225 pixels, with 300 DPI in the file or {width=1.5in} in the text), '
        + 'wide.png (171 DPI, should be 1050 × 525 pixels).'],
    })
    // Whoever does what it says doesn't hear about it again
    for (const [width, file] of [['', draw(600, 300)], ['{width=2in}', draw(600)]] as const) assert.deepEqual(await print(`![](a.png)${width}`, { 'a.png': file }), { sizes: [[144, 72]], notes: [] })
  })

  test('are as large and the same way up as Typst would make them', async () => {
    const typst = await loadTypst(await host.typst(), [await host.font('merriweather/Regular.ttf')])
    const jpeg = await drawJpeg(300, 200)
    const files = {
      'PNG': drawPng(300, 200, flag(200)), 'PNG with 300 DPI': drawPng(300, 200, flag(200), resolution(300)), 'turned PNG': drawPng(300, 200, flag(200), { eXIf: exif(6, 150) }),
      'JPEG': jpeg, 'JPEG with 300 DPI': withDots(jpeg, 300, 1), 'JPEG with 118 dots per centimetre': withDots(jpeg, 118, 2), 'turned JPEG': withExif(jpeg, 6, 300), cmyk, gif,
    }
    for (const [name, bytes] of Object.entries(files)) {
      const layout = typst.layout({ '/main.typ': '#context { let (width, height) = measure(image("/image")); [#metadata((("size", (width / 1pt, height / 1pt), 1, 0, 0),))<marks>] }' }, new Map([['/image', bytes]]))
      const { pixels, dpi } = inspect(bytes)
      assert.deepEqual((layout.marks[0]!.data as number[]).map((side, i) => Math.round(pixels[i]! * 72 / side)), [dpi, dpi], name)
      layout.free()
    }
    // Typst takes these for inches
    assert.equal(Math.round(inspect(withExif(jpeg, 1, 118, 3)).dpi), 300)
  })

  test('have the pixels for their size on the page, but never more than they had', async () => {
    const sizeOf = async (width: number, dpi: number, print: boolean) => {
      const [png, jpeg] = [drawPng(width, width / 2, flag(width / 2)), await drawJpeg(width, width / 2)]
      return Promise.all([png, jpeg].map(async bytes => {
        const drawing = await images.fit(bytes, 144, 72, dpi, print) // Two inches wide
        return [drawing.pixels?.width ?? inspect(drawing.bytes).pixels[0], drawing.bytes === bytes]
      }))
    }
    assert.deepEqual(await sizeOf(1200, 72, false), [[144, false], [144, false]])
    assert.deepEqual(await sizeOf(1200, 150, false), [[300, false], [300, false]])
    assert.deepEqual(await sizeOf(1200, 300, true), [[600, false], [600, false]])
    assert.deepEqual(await sizeOf(800, 300, true), [[800, true], [800, true]], 'close enough to what paper needs')
    assert.deepEqual(await sizeOf(100, 300, true), [[100, true], [100, true]])
    assert.deepEqual(await sizeOf(100, 72, false), [[100, true], [100, true]])
  })

  test('stay the right way up, and show the paper where they\'re see-through', async () => {
    const turned = await pixelsOf(await images.fit(withExif(await drawJpeg(1200, 800), 6, 72), 48, 72, 72, false))
    assert.deepEqual([turned.width, turned.height], [48, 72])
    near(turned.at(40, 36), RED, 'the top, which is now on the right')
    near(turned.at(8, 36), BLUE, 'the bottom')

    const glass = await pixelsOf(await images.fit(drawPng(800, 800, x => x < 400 ? [...RED, 0] : [...RED, 128]), 72, 72, 72, false))
    near(glass.at(8, 36), [255, 255, 255], 'see-through')
    near(glass.at(64, 36), [255, 127, 127], 'half see-through')

    const grey = await images.fit(drawPng(800, 800, () => [90]), 72, 72, 300, true)
    assert.deepEqual(grey.pixels, { encoding: 'luma8', width: 300, height: 300 })
    assert.equal(grey.bytes[0], 90)
  })

  test('are left as they are if they can\'t be made smaller', async () => {
    const damaged = png.slice()
    damaged.fill(0, 60, 3000)
    const isSame = async (bytes: Uint8Array) => (await images.fit(bytes, 72, 48, 72, false)).bytes === bytes
    for (const [name, bytes] of Object.entries({ cmyk, gif, damaged, turned: drawPng(1200, 800, flag(800), { eXIf: exif(6, 72) }) })) assert.ok(await isSame(bytes), name)
    for (const bytes of [png, await drawJpeg(1200, 800)]) assert.ok(!await isSame(bytes), 'the ones after that')
  })

  test('give the back of the cover the colour at their left edge', async () => {
    const edge = async (color: number[]) => {
      const { color: drawing, dark } = (await images.leftEdge(drawPng(200, 100, x => x < 10 ? color : [...RED]), 300, 7))!
      return [drawing.pixels, [...new Set(Array.from({ length: 2100 }, (_, i) => drawing.bytes.subarray(3 * i, 3 * i + 3).join()))], dark]
    }
    assert.deepEqual(await edge([20, 40, 60]), [{ encoding: 'rgb8', width: 300, height: 7 }, ['20,40,60'], true])
    assert.deepEqual(await edge([232, 184, 72]), [{ encoding: 'rgb8', width: 300, height: 7 }, ['232,184,72'], false])
    assert.equal(await images.leftEdge(cmyk, 300, 7), undefined)
  })

  test('aren\'t made again if their size stays the same', async () => {
    const bytes = drawPng(1200, 800, flag(800))
    const first = await images.fit(bytes, 144, 96, 72, false)
    assert.ok(await images.fit(bytes, 144, 96, 300, true) !== first)
    assert.ok(await images.fit(bytes, 144, 96, 72, false) === first)
    assert.ok(await images.fit(bytes, 72, 48, 72, false) !== first)
  })
})
