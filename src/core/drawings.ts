// Hands images to Typst. It first lays everything out with blank ones, which tells how large each of them is, and only
// then gets the images, with the pixels for that size.
import { inspect, type Drawing, type Images } from './images.ts'
import { typst as value } from './typst-writer.ts'
import type { Layout, Mark, Typst } from './typst.ts'

/** Dots per inch of the images in the PDFs for print. It's as much as anyone can see on paper. */
export const PRINT_DPI = 300

/** An image as the author made it. `path` is where it is in their folder. `room` is the space it should fill, if it has to. An `exact` one is never made smaller, as that would blur it. */
export interface Original { path: string, bytes: Uint8Array, room?: [width: number, height: number], exact?: boolean }

/** An image and the size it's drawn at, in points. If that's its own size, one with more pixels would be larger. */
export interface Placed extends Original { size: [width: number, height: number], ownSize: boolean }

export type Drawings = ReturnType<typeof createDrawings>

/** The originals are by the path they have for Typst. */
export function createDrawings(typst: Typst, images: Images, originals: Map<string, Original>) {
  const drawings = new Map<string, Drawing>()
  const sizes: Record<string, [width: number, height: number, dpi: number]> = {}
  for (const [path, { bytes }] of originals) {
    if (path.endsWith('.svg')) {
      drawings.set(path, { bytes }) // These are light, and Typst measures them itself
      continue
    }
    const { pixels, dpi } = inspect(bytes)
    sizes[path] = [...pixels, dpi]
  }

  /** What to give Typst's `image` for each of them, and the files that needs. */
  function forTypst(chosen: Map<string, Drawing>): { code: string, files: Map<string, Uint8Array> } {
    const files = new Map<string, Uint8Array>()
    const code = [...chosen].map(([path, { bytes, pixels, jpeg, profile }]) => {
      files.set(path, bytes)
      if (profile) files.set(`${path}.icc`, profile)
      const more = [pixels ? `format: ${value(pixels)}` : jpeg ? 'format: "jpg"' : '', profile ? `icc: ${value(`${path}.icc`)}` : ''].filter(Boolean)
      return `${value(path)}: arguments(${[pixels ? `read(${value(path)}, encoding: none)` : value(path), ...more].join(', ')})`
    })
    return { code: `#let sizes = ${value(sizes)}\n#let files = (${code.join(', ') || ':'})`, files }
  }

  function layout(sources: Record<string, string>, chosen = drawings): Layout {
    const { code, files } = forTypst(chosen)
    return typst.layout({ ...sources, '/images.typ': code }, files)
  }

  return {
    layout: (sources: Record<string, string>) => layout(sources),

    /** Something to draw that isn't one of the originals. */
    add: (path: string, drawing: Drawing) => drawings.set(path, drawing),

    /** Gives every image the pixels for its size in this layout. Returns the ones that are made of pixels, and whether they had others. */
    async sharpen(marks: Mark[], dpi: number, print: boolean): Promise<{ placed: Placed[], changed: boolean }> {
      const placed = new Map<string, Placed>()
      for (const { kind, data } of marks) {
        if (kind !== 'image') continue
        const [path, width, height, ownSize] = data as [string, number, number, boolean]
        if (path in sizes && width > (placed.get(path)?.size[0] ?? 0)) placed.set(path, { ...originals.get(path)!, size: [width, height], ownSize })
      }
      let changed = false
      for (const [path, { bytes, size, exact }] of placed) {
        const drawing = exact ? { bytes } : await images.fit(bytes, ...size, dpi, print)
        changed ||= drawings.get(path)?.bytes !== drawing.bytes
        drawings.set(path, drawing)
      }
      return { placed: [...placed.values()], changed }
    },

    /** An image can look fine until Typst reads all of it. These are the ones that it can't. */
    broken: (): string[] => [...drawings].filter(([path, drawing]) => {
      try {
        layout({ '/main.typ': `#import "/images.typ": files\n#image(..files.at(${value(path)}))#metadata(())<marks>` }, new Map([[path, drawing]])).free()
        return false
      } catch {
        return true
      }
    }).map(([path]) => path),
  }
}

/** How many pixels it takes to fill this much paper. */
export const dots = (size: Placed['size']) => size.map(side => Math.ceil(side / 72 * PRINT_DPI)) as Placed['size']

/** The images that don't have enough pixels for paper. One that's made for a page without bleed ends up a little below 300. */
export function tooSmall(images: Placed[]): string[] {
  const small = images.map(image => ({ ...image, dpi: Math.round(inspect(image.bytes).pixels[0] / image.size[0] * 72) })).filter(({ dpi }) => dpi < PRINT_DPI * 0.95)
  if (!small.length) return []
  const list = small.map(({ path, size, room, ownSize, dpi }) => {
    const keepSize = ownSize ? `, with ${PRINT_DPI} DPI in the file or {width=${Number((size[0] / 72).toFixed(2))}in} in the text` : ''
    return `${path} (${dpi} DPI, should be ${dots(room ?? size).join(' × ')} pixels${keepSize})`
  })
  return [`Images look their best in print from ${PRINT_DPI} DPI. At their size on the page, ${small.length > 1 ? 'these have' : 'this one has'} fewer: ${list.join(', ')}.`]
}
