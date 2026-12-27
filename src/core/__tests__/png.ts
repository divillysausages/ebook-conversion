// A picture for the tests, 1500 pixels wide. Its first rows are noise, so that there's enough of it to cut off or damage.
import { crc32, deflateSync } from 'node:zlib'

const [WIDTH, HEIGHT, NOISE] = [1500, 2400, 40]

function chunk(type: string, data: Uint8Array): Buffer {
  const named = Buffer.concat([Buffer.from(type), data])
  const around = Buffer.alloc(8)
  around.writeUInt32BE(data.length)
  around.writeUInt32BE(crc32(named), 4)
  return Buffer.concat([around.subarray(0, 4), named, around.subarray(4)])
}

const header = Buffer.alloc(13)
header.writeUInt32BE(WIDTH)
header.writeUInt32BE(HEIGHT, 4)
header[8] = 8 // bits for each pixel, in shades of grey

const rows = Buffer.alloc((WIDTH + 1) * HEIGHT, 200)
let seed = 1
for (let i = 0; i < HEIGHT; i++) rows[i * (WIDTH + 1)] = 0
for (let i = 0; i < NOISE * (WIDTH + 1); i++) if (i % (WIDTH + 1)) rows[i] = (seed = seed * 48271 % 2147483647) % 256

export const png = new Uint8Array(Buffer.concat([Buffer.from('\x89PNG\r\n\x1A\n', 'latin1'), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', new Uint8Array())]))
