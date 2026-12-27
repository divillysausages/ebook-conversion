// What the page needs to know about the two engines before it has them.
import { pandoc, typst } from './engines/engines.json'

/** In MB, with a little extra for the first fonts. */
export const DOWNLOAD = Math.round((pandoc.size + typst.size + 1.4e6) / 1e6)
export const ENGINE_BYTES = pandoc.size + typst.size

/** Pandoc's build uses WebAssembly's new exceptions, so this asks the browser if it understands the smallest program that has them. */
export const supported = typeof WebAssembly === 'object' && WebAssembly.validate(new Uint8Array([
  0x00, 0x61, 0x73, 0x6D, 0x01, 0x00, 0x00, 0x00, // A module
  0x01, 0x04, 0x01, 0x60, 0x00, 0x00, // One type: a function without parameters or results
  0x03, 0x02, 0x01, 0x00, // One function of that type
  0x0A, 0x08, 0x01, 0x06, 0x00, 0x1F, 0x40, 0x00, 0x0B, 0x0B, // Its code: an empty try_table
]))
