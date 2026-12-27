// What the page needs to know about the engines before it has them.
import { runsPandoc } from '../core/supported.ts'
import engines from './engines/engines.json'

export const ENGINE_BYTES = Object.values(engines).reduce((sum, { size }) => sum + size, 0)
/** In MB, with a little extra for the first fonts. */
export const DOWNLOAD = Math.round((ENGINE_BYTES + 1.4e6) / 1e6)
export const supported = runsPandoc()
export const NO_DOWNLOAD = 'A download didn\'t work. Check your internet connection, and try again.'
