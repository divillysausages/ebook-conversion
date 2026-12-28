// Changes one file in a zip and leaves the others as they are. Packing a book full of photos again would take seconds.
import { strFromU8, zipSync } from 'fflate'

interface Entry { path: string, /** Its line in the list at the end. */ line: Uint8Array, /** Its own header and content. */ packed: Uint8Array }

function entries(zip: Uint8Array): Entry[] {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength)
  const end = zip.length - 22
  const list = view.getUint32(end + 16, true)
  const found: { path: string, line: Uint8Array, start: number }[] = []
  for (let at = list; at < end; at += found.at(-1)!.line.length) {
    const [path, extra, comment] = [28, 30, 32].map(field => view.getUint16(at + field, true)) as [number, number, number]
    found.push({ path: strFromU8(zip.subarray(at + 46, at + 46 + path)), line: zip.slice(at, at + 46 + path + extra + comment), start: view.getUint32(at + 42, true) })
  }
  found.sort((a, b) => a.start - b.start)
  return found.map(({ path, line, start }, i) => ({ path, line, packed: zip.subarray(start, found[i + 1]?.start ?? list) }))
}

/** The new version keeps the date of the old one. */
export function replaceInZip(zip: Uint8Array, path: string, content: Uint8Array): Uint8Array {
  const files = entries(zip)
  const old = files.find(entry => entry.path === path)
  if (!old) throw new Error(`There's no ${path} in this file.`)
  const [fresh] = entries(zipSync({ [path]: [content, { mtime: new Date(2000, 0, 1) }] })) as [Entry]
  fresh.line.set(old.line.subarray(12, 16), 12)
  fresh.packed.set(old.packed.subarray(10, 14), 10)
  files[files.indexOf(old)] = fresh

  let start = 0
  for (const { line, packed } of files) {
    new DataView(line.buffer).setUint32(42, start, true)
    start += packed.length
  }
  const end = zip.slice(-22)
  const view = new DataView(end.buffer)
  view.setUint32(12, files.reduce((sum, { line }) => sum + line.length, 0), true)
  view.setUint32(16, start, true)
  const parts = [...files.map(({ packed }) => packed), ...files.map(({ line }) => line), end]
  const result = new Uint8Array(parts.reduce((sum, { length }) => sum + length, 0))
  let at = 0
  for (const part of parts) {
    result.set(part, at)
    at += part.length
  }
  return result
}
