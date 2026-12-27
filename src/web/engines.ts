// What the page needs to know about the two engines before it has them.
import { runsPandoc } from '../core/supported.ts'
import { pandoc, typst } from './engines/engines.json'

/** In MB, with a little extra for the first fonts. */
export const DOWNLOAD = Math.round((pandoc.size + typst.size + 1.4e6) / 1e6)
export const ENGINE_BYTES = pandoc.size + typst.size
export const supported = runsPandoc()
export const NO_DOWNLOAD = 'A download didn\'t work. Check your internet connection, and try again.'
