// Pictures for the tests.
import { crc32, deflateSync } from 'node:zlib'

function chunk(type: string, data: Uint8Array): Buffer {
  const named = Buffer.concat([Buffer.from(type), data])
  const around = Buffer.alloc(8)
  around.writeUInt32BE(data.length)
  around.writeUInt32BE(crc32(named), 4)
  return Buffer.concat([around.subarray(0, 4), named, around.subarray(4)])
}

/** `pixel` gives a shade of grey, or red, green and blue. Either can have one more number, for how opaque it is. */
export function drawPng(width: number, height: number, pixel: (x: number, y: number) => number[], extra: Record<string, Uint8Array> = {}): Uint8Array {
  const channels = pixel(0, 0).length
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width)
  header.writeUInt32BE(height, 4)
  header.set([8, [0, 4, 2, 6][channels - 1]!], 8) // Eight bits for each number, and what they stand for
  const rows = Buffer.alloc((1 + width * channels) * height)
  for (let y = 0, at = 0; y < height; y++) {
    at++ // Each row starts with a number for how it's packed, which is 0 here
    for (let x = 0; x < width; x++) for (const value of pixel(x, y)) rows[at++] = value
  }
  const chunks = Object.entries({ IHDR: header, ...extra, IDAT: deflateSync(rows), IEND: new Uint8Array() })
  return new Uint8Array(Buffer.concat([Buffer.from('\x89PNG\r\n\x1A\n', 'latin1'), ...chunks.map(([type, data]) => chunk(type, data))]))
}

/** The resolution of a PNG. The file has it in dots per metre: across, down, and a 1 for the metre. */
export function resolution(dpi: number): Record<string, Uint8Array> {
  const pHYs = Buffer.alloc(9, 1)
  for (const at of [0, 4]) pHYs.writeUInt32BE(Math.round(dpi / 0.0254), at)
  return { pHYs }
}

let seed = 1
const noise = () => (seed = seed * 48271 % 2147483647) % 256

/** 1500 pixels wide. Its first rows are noise, so that there's enough of it to cut off or damage. */
export const png = drawPng(1500, 2400, (_, y) => [y < 40 ? noise() : 200])
