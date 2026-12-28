// Gives every image in a PDF the pixels it needs, and no more. A photo can have a hundred times as many as a screen
// shows. Typst would unpack all of them and keep them, which takes gigabytes for a book full of photos.
import decodeJpeg, { init as startJpegDecoder } from '@jsquash/jpeg/decode.js'
import encodeJpeg, { init as startJpegEncoder } from '@jsquash/jpeg/encode.js'
import decodePng, { init as startPngDecoder } from '@jsquash/png/decode.js'
import decodeWebp, { init as startWebpDecoder } from '@jsquash/webp/decode.js'
import { unzlibSync, zlibSync } from 'fflate'
import { readImage, type ImageType } from './files.ts'

/** The programs that read and write images, and where npm puts them. The host gets them when they're needed. */
export const CODECS = {
  'jpeg-decoder': '@jsquash/jpeg/codec/dec/mozjpeg_dec.wasm',
  'jpeg-encoder': '@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm',
  'png-decoder': '@jsquash/png/codec/pkg/squoosh_png_bg.wasm',
  'webp-decoder': '@jsquash/webp/codec/dec/webp_dec.wasm',
}
export type Codec = keyof typeof CODECS

/** What Typst gets to draw: a file, or just pixels. */
export interface Drawing { bytes: Uint8Array, pixels?: { encoding: 'rgb8' | 'luma8', width: number, height: number }, jpeg?: boolean, /** What the colours are meant to look like (ICC). */ profile?: Uint8Array }

/** Four numbers for each pixel: red, green, blue and how opaque it is. */
interface Pixels { data: Uint8ClampedArray, width: number, height: number }

export type Images = ReturnType<typeof createImages>

export function createImages(load: (codec: Codec) => Promise<WebAssembly.Module>) {
  const started = new Map<Codec, Promise<unknown>>()
  /** The last version of each image, for screens and for print, so that a change to the settings doesn't mean making all of them again. */
  const kept = new WeakMap<Uint8Array, Map<boolean, { size: string, drawing: Promise<Drawing> }>>()

  function start(codec: Codec, begin: (module: never, options: never) => Promise<unknown>) {
    // They'd write to the console what's wrong with a file, even if they can read it
    const running = started.get(codec) ?? load(codec).then(module => begin(module as never, { printErr: () => {} } as never))
    started.set(codec, running)
    running.catch(() => started.delete(codec)) // To try again next time
    return running
  }

  async function decode(bytes: Uint8Array, type: ImageType): Promise<Pixels | undefined> {
    if (type === 'png' && !isIntact(bytes)) return undefined
    const codec = `${type}-decoder` as Codec
    await start(codec, type === 'jpeg' ? startJpegDecoder : type === 'png' ? startPngDecoder : startWebpDecoder)
    const file = bytes as unknown as ArrayBuffer // The types ask for less than these take
    try {
      return await (type === 'jpeg' ? decodeJpeg(file, { preserveOrientation: true }) : type === 'png' ? decodePng(file) : decodeWebp(file))
    } catch {
      started.delete(codec) // It may have crashed
      return undefined
    }
  }

  async function make(bytes: Uint8Array, width: number, height: number, print: boolean): Promise<Drawing> {
    const { type, colors, profile } = inspect(bytes)
    const original = { bytes }
    const pixels = await decode(bytes, type)
    if (!pixels) return original
    if (type !== 'jpeg') putOnWhite(pixels)
    const small = shrink(pixels, width, height)
    const channels = colors === 1 ? 1 : 3
    // A drawing with few colours can be smaller as plain pixels, which lose nothing. On paper, that matters more than size.
    const choices: { size: number, drawing: Drawing }[] = [{ size: bytes.length * 0.9, drawing: original }]
    if (type === 'png') {
      const plain = pack(small, channels)
      choices.push({ size: zlibSync(plain).length, drawing: { bytes: plain, pixels: { encoding: channels === 1 ? 'luma8' : 'rgb8', width: small.width, height: small.height }, profile } })
    }
    if (type !== 'png' || !print) {
      await start('jpeg-encoder', startJpegEncoder)
      const jpeg = new Uint8Array(await encodeJpeg(small as ImageData, { color_space: channels, ...print ? { quality: 92, progressive: false, auto_subsample: false, chroma_subsample: 1 } : { quality: 85 } }))
      choices.push({ size: jpeg.length, drawing: { bytes: jpeg, jpeg: true, profile } })
    }
    return choices.sort((a, b) => a.size - b.size)[0]!.drawing
  }

  return {
    /** The most usual colour at the left edge, where the front of a book meets its spine, as an image of this many pixels. `cut` is the part of its width that comes off first. */
    async leftEdge(bytes: Uint8Array, width: number, height: number, cut = 0): Promise<{ color: Drawing, dark: boolean } | undefined> {
      const image = inspect(bytes)
      const pixels = canRead(image) ? await decode(bytes, image.type) : undefined
      if (!pixels) return undefined
      if (image.type !== 'jpeg') putOnWhite(pixels)
      const strip = Math.ceil(pixels.width / 50)
      const start = Math.round(pixels.width * cut)
      const color = [0, 1, 2].map(channel => {
        const values = Uint8Array.from({ length: strip * pixels.height }, (_, i) => pixels.data[(Math.floor(i / strip) * pixels.width + start + i % strip) * 4 + channel]!)
        return values.sort()[values.length >> 1]!
      })
      // Pixels rather than a shape, as a printer may treat those another way than the image next to it
      const channels = image.colors === 1 ? 1 : 3
      const filled = new Uint8Array(width * height * channels)
      filled.set(color.slice(0, channels))
      for (let done = channels; done < filled.length; done *= 2) filled.copyWithin(done, 0, done)
      return {
        color: { bytes: filled, pixels: { encoding: channels === 1 ? 'luma8' : 'rgb8', width, height }, profile: image.profile },
        dark: [0.21, 0.72, 0.07].reduce((sum, share, i) => sum + share * color[i]! ** 2, 0) < 0.18 * 255 ** 2,
      }
    },

    /** The version of an image to draw at this size, in points. It's never larger than the original. */
    async fit(bytes: Uint8Array, width: number, height: number, dpi: number, print: boolean): Promise<Drawing> {
      const image = inspect(bytes)
      if (!canRead(image)) return { bytes }
      const { type, pixels } = image
      // An ornament the size of a line of text would only be a smudge
      const dots = Math.min(width, height) < 36 ? Math.max(dpi, 300) : dpi
      const wanted = [width, height].map(side => Math.max(1, Math.round(side * dots / 72))) as [number, number]
      // Saving an image again costs a little quality. Paper shows that, so there it has to have far too many pixels.
      const enough = pixels[0] <= wanted[0] * (print ? 1.5 : 1)
      // Only JPEGs go into a PDF as they are. Anything else can become a lot larger than its file.
      if (enough && (print || type === 'jpeg' || bytes.length < 1e5)) return { bytes }
      const target = enough ? pixels : wanted
      const size = target.join()
      const versions = kept.get(bytes) ?? new Map()
      kept.set(bytes, versions)
      if (versions.get(print)?.size !== size) versions.set(print, { size, drawing: make(bytes, ...target, print) })
      try {
        return await versions.get(print)!.drawing
      } catch (error) {
        versions.delete(print)
        throw error
      }
    },
  }
}

/** Not drawings, animations, CMYK (four colours), or anything but a JPEG that a camera has turned. */
const canRead = ({ type, colors, turn }: ReturnType<typeof inspect>) => ['jpeg', 'png', 'webp'].includes(type) && colors !== 4 && (turn === 1 || type === 'jpeg')

/** What a file says about its image. Its size is the right way up, and it has 72 DPI if the file has none. */
export function inspect(bytes: Uint8Array) {
  const { type, width, height } = readImage(bytes)!
  let [dpi, cameraDpi, turn, colors] = [0, 0, 1, 3]
  const profile: Uint8Array[] = []
  try {
    for (const [name, data] of partsOf(bytes, type)) {
      const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
      const startsWith = (text: string) => text === String.fromCharCode(...data.subarray(0, text.length))
      if (['FFE1', 'eXIf', 'EXIF'].includes(name) && (name !== 'FFE1' || startsWith('Exif\0\0'))) {
        const exif = readExif(name === 'FFE1' ? data.subarray(6) : data)
        turn = exif.get(0x112) ?? 1
        cameraDpi = Math.max(exif.get(0x11A) ?? 0, exif.get(0x11B) ?? 0) * (exif.get(0x128) === 3 ? 2.54 : 1)
      } else if (name === 'FFE0' && startsWith('JFIF\0') && data[7]) dpi = Math.max(view.getUint16(8), view.getUint16(10)) * (data[7] === 2 ? 2.54 : 1)
      else if (name === 'pHYs' && data[8] === 1) dpi = Math.max(view.getUint32(0), view.getUint32(4)) * 0.0254
      else if (/^FFC[^48C]$/.test(name)) colors = data[5]!
      else if (name === 'IHDR') colors = data[9]! % 4 ? 3 : 1
      else if (name === 'FFE2' && startsWith('ICC_PROFILE\0')) profile.push(data.subarray(14))
      else if (name === 'iCCP') profile.push(unzlibSync(data.subarray(data.indexOf(0) + 2)))
      else if (name === 'ICCP') profile.push(data)
    }
  } catch { /* It ends too soon. What came before is all there is. */ }
  return {
    // Files can have it in dots per metre or centimetre, where 200 DPI ends up as 199.9996
    dpi: Math.round(cameraDpi || dpi) || 72,
    type, colors, turn, pixels: (turn > 4 ? [height, width] : [width, height]) as [number, number],
    profile: profile.length ? new Uint8Array(profile.flatMap(part => [...part])) : undefined,
  }
}

/** The parts of a file that come before the image itself, and the names they have in it. */
function* partsOf(bytes: Uint8Array, type: ImageType): Generator<[name: string, data: Uint8Array]> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const nameAt = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4))
  if (type === 'jpeg') {
    for (let at = 2; view.getUint16(at) !== 0xFFDA;) {
      const marker = view.getUint16(at)
      const length = marker >> 8 === 0xFF && marker !== 0xFFFF ? 2 + view.getUint16(at + 2) : 1
      if (length > 1) yield [marker.toString(16).toUpperCase(), bytes.subarray(at + 4, at + length)]
      at += length
    }
  }
  if (type === 'png') for (let at = 8; nameAt(at + 4) !== 'IDAT'; at += 12 + view.getUint32(at)) yield [nameAt(at + 4), bytes.subarray(at + 8, at + 8 + view.getUint32(at))]
  if (type === 'webp') for (let at = 12; at < bytes.length; at += 8 + Math.ceil(view.getUint32(at + 4, true) / 2) * 2) yield [nameAt(at), bytes.subarray(at + 8, at + 8 + view.getUint32(at + 4, true))]
}

const CHECKSUMS = Uint32Array.from({ length: 256 }, (_, byte) => {
  for (let i = 0; i < 8; i++) byte = byte & 1 ? byte >>> 1 ^ 0xEDB88320 : byte >>> 1
  return byte
})

/** The parts of a PNG have checksums. The program that reads them doesn't look at those, and would make noise of a damaged one. */
function isIntact(png: Uint8Array): boolean {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength)
  for (let at = 8; at + 12 <= png.length;) {
    const end = at + 8 + view.getUint32(at)
    let sum = -1
    for (let i = at + 4; i < end; i++) sum = CHECKSUMS[(sum ^ png[i]!) & 255]! ^ sum >>> 8
    if (end + 4 > png.length || view.getInt32(end) !== ~sum) return false
    if (view.getUint32(at + 4) === 0x49454E44) return true // "IEND"
    at = end + 4
  }
  return false
}

/**
 * What a camera notes down, by its number: 0x112 is which way it was held, 0x11A and 0x11B are its dots per inch, or per
 * centimetre if 0x128 is 3. Photoshop writes these as well.
 */
function readExif(data: Uint8Array): Map<number, number> {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const little = data[0] === 0x49
  // Some programs put a word in front of it in a WebP. Typst doesn't read it then, and doesn't turn the image.
  if (view.getUint16(2, little) !== 42) return new Map()
  const list = view.getUint32(4, little)
  return new Map(Array.from({ length: view.getUint16(list, little) }, (_, i) => {
    const at = list + 2 + 12 * i
    const place = view.getUint32(at + 8, little)
    const fraction = view.getUint16(at + 2, little) === 5 && place + 8 <= data.length
    return [view.getUint16(at, little), fraction ? view.getUint32(place, little) / (view.getUint32(place + 4, little) || 1) : view.getUint16(at + 8, little)]
  }))
}

/** What's see-through shows the paper. */
function putOnWhite({ data }: Pixels) {
  for (let i = 0; i < data.length; i += 4) {
    const opacity = data[i + 3]! / 255
    if (opacity < 1) for (let j = i; j < i + 3; j++) data[j] = 255 + (data[j]! - 255) * opacity
  }
}

function pack({ data, width, height }: Pixels, channels: 1 | 3): Uint8Array {
  const packed = new Uint8Array(width * height * channels)
  for (let from = 0, to = 0; from < data.length; from += 4) for (let i = 0; i < channels; i++) packed[to++] = data[from + i]!
  return packed
}

/**
 * Makes an image smaller. Every new pixel is an average of the ones that were there, where the nearest count most (a
 * bicubic filter). It only uses sums that come out the same in every browser.
 */
export function shrink(pixels: Pixels, width: number, height: number): Pixels {
  if (pixels.width === width && pixels.height === height) return pixels
  const { data } = pixels
  const across = sharesOf(pixels.width, width)
  // First every row gets narrower, and then the rows are added up
  const rows = new Float32Array(width * 3 * pixels.height)
  for (let y = 0, at = 0; y < pixels.height; y++) {
    for (const { start, shares } of across) {
      let [red, green, blue] = [0, 0, 0]
      for (let i = 0, from = (y * pixels.width + start) * 4; i < shares.length; i++, from += 4) {
        const share = shares[i]!
        red += data[from]! * share
        green += data[from + 1]! * share
        blue += data[from + 2]! * share
      }
      rows[at++] = red
      rows[at++] = green
      rows[at++] = blue
    }
  }
  const small = new Uint8ClampedArray(width * height * 4).fill(255)
  const row = new Float64Array(width * 3)
  sharesOf(pixels.height, height).forEach(({ start, shares }, y) => {
    row.fill(0)
    shares.forEach((share, i) => {
      for (let x = 0, from = (start + i) * row.length; x < row.length; x++) row[x]! += rows[from + x]! * share
    })
    for (let x = 0, at = y * width * 4; x < width * 3; x += 3, at += 4) for (let i = 0; i < 3; i++) small[at + i] = row[x + i]!
  })
  return { data: small, width, height }
}

/** For each new pixel, which old ones it's made of, and how much each of them counts. */
function sharesOf(from: number, to: number) {
  const scale = from / to
  return Array.from({ length: to }, (_, i) => {
    const centre = (i + 0.5) * scale - 0.5
    const start = Math.max(0, Math.ceil(centre - 2 * scale))
    const end = Math.min(from - 1, Math.floor(centre + 2 * scale))
    const shares = Float64Array.from({ length: end - start + 1 }, (_, j) => {
      const x = Math.abs(start + j - centre) / scale
      return x < 1 ? 1.5 * x * x * x - 2.5 * x * x + 1 : x < 2 ? -0.5 * x * x * x + 2.5 * x * x - 4 * x + 2 : 0
    })
    const total = shares.reduce((sum, share) => sum + share, 0)
    return { start, shares: shares.map(share => share / total) }
  })
}
