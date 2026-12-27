// The fonts that come with the tool, and what an author's own font file says about itself.

export interface FontFamily { family: string, folder: string, type: 'ttf' | 'otf', summary: string }

/** All of them may be used in any book, sold or free: they have the SIL Open Font License. */
export const FAMILIES: FontFamily[] = [
  { family: 'Merriweather', folder: 'merriweather', type: 'ttf', summary: 'Sturdy and open. Looks large for its size.' },
  { family: 'EB Garamond', folder: 'eb-garamond', type: 'otf', summary: 'The classic look of printed novels.' },
  { family: 'Crimson Text', folder: 'crimson-text', type: 'ttf', summary: 'A quiet book face, close to Minion.' },
  { family: 'Libre Baskerville', folder: 'libre-baskerville', type: 'ttf', summary: 'Wide and formal. Try it at 9pt.' },
  { family: 'Spectral', folder: 'spectral', type: 'ttf', summary: 'Light and elegant.' },
  { family: 'Source Serif 4', folder: 'source-serif-4', type: 'otf', summary: 'Clean and modern.' },
  { family: 'Source Sans 3', folder: 'source-sans-3', type: 'otf', summary: 'Without serifs. Best for titles.' },
  { family: 'Cormorant Garamond', folder: 'cormorant-garamond', type: 'otf', summary: 'Delicate and dramatic. Best for titles.' },
]

/** Has the ornaments, Greek and Cyrillic that other fonts may lack, so it stands in for missing characters. */
export const FALLBACK = 'EB Garamond'

/** Paths in the `fonts` folder. */
export const fontFiles = ({ folder, type }: FontFamily) => ['Regular', 'Italic', 'Bold', 'BoldItalic'].map(style => `${folder}/${style}.${type}`)

export const builtIn = (name: string) => FAMILIES.find(({ family }) => family.toLowerCase() === name.trim().toLowerCase())

export interface FontDetails { family: string, smallCaps: boolean, /** Typst can only use fonts with a file for each style. */ variable: boolean }

/** Where everything is in a .ttf or .otf file (https://learn.microsoft.com/typography/opentype/spec/). */
function openFont(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const tag = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4))
  const tables = new Map<string, number>()
  for (let i = 0; i < view.getUint16(4); i++) tables.set(tag(12 + i * 16), view.getUint32(12 + i * 16 + 8))
  return { view, tag, tables }
}

/** Undefined if it isn't a font. */
export function readFont(bytes: Uint8Array): FontDetails | undefined {
  try {
    const { view, tag, tables } = openFont(bytes)
    if (![0x00010000, 0x4F54544F, 0x74727565].includes(view.getUint32(0))) return undefined // 1.0, OTTO, true

    const names = new Map<number, string>()
    const start = tables.get('name')!
    const strings = start + view.getUint16(start + 4)
    for (let i = 0; i < view.getUint16(start + 2); i++) {
      const [platform, , language, id, length, offset] = Array.from({ length: 6 }, (_, field) => view.getUint16(start + 6 + i * 12 + field * 2)) as [number, number, number, number, number, number]
      if (platform !== 3 || (names.has(id) && language !== 0x409)) continue
      names.set(id, new TextDecoder('utf-16be').decode(bytes.subarray(strings + offset, strings + offset + length)))
    }
    const family = names.get(16) ?? names.get(1)
    if (!family) return undefined

    let smallCaps = false
    const substitutions = tables.get('GSUB')
    if (substitutions !== undefined) {
      const features = substitutions + view.getUint16(substitutions + 6)
      for (let i = 0; i < view.getUint16(features); i++) smallCaps ||= tag(features + 2 + i * 6) === 'smcp'
    }
    return { family, smallCaps, variable: tables.has('fvar') }
  } catch {
    return undefined
  }
}

/** The code points of every character in some fonts. */
export function charactersIn(fonts: Uint8Array[]): Set<number> {
  const found = new Set<number>()
  for (const { view, tables } of fonts.map(openFont)) {
    const start = tables.get('cmap')!
    const subtables = new Set(Array.from({ length: view.getUint16(start + 2) }, (_, i) => start + view.getUint32(start + 4 + i * 8 + 4)))
    for (const at of subtables) {
      const format = view.getUint16(at)
      if (format === 4) {
        const size = view.getUint16(at + 6) // Two bytes for each range of characters
        for (let i = 0; i < size; i += 2) {
          const [last, first, delta] = [view.getUint16(at + 14 + i), view.getUint16(at + 16 + size + i), view.getUint16(at + 16 + 2 * size + i)] as const
          const glyphs = at + 16 + 3 * size + i
          const offset = view.getUint16(glyphs)
          for (let code = first; code <= last && code < 0xFFFF; code++) {
            if (offset ? view.getUint16(glyphs + offset + (code - first) * 2) : (code + delta) & 0xFFFF) found.add(code)
          }
        }
      } else if (format === 12) {
        for (let i = 0; i < view.getUint32(at + 12); i++) {
          for (let code = view.getUint32(at + 16 + i * 12); code <= view.getUint32(at + 20 + i * 12); code++) found.add(code)
        }
      }
    }
  }
  return found
}
