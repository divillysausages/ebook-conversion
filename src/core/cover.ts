// Makes the cover for print: the back, the spine and the front in one piece, which the printer puts around the book.
import { createDrawings, dots, PRINT_DPI, tooSmall, type Original, type Placed } from './drawings.ts'
import type { Images } from './images.ts'
import { barsOf, readIsbn } from './isbn.ts'
import { DAMAGED, describe, measurePage, missingCharacters, withMarks } from './pdf.ts'
import type { Book, CoverImage } from './read.ts'
import { pageSize, toPoints } from './settings.ts'
import { TEMPLATE } from './template.ts'
import { createWriter, typst as value } from './typst-writer.ts'
import { TypstError, type Typst } from './typst.ts'

export interface Cover {
  /** Missing if there's no image for the front. */
  pdf?: Uint8Array
  /** Of the whole sheet, and of the spine alone, for people to compare with what their printer says. */
  size: string
  spine: string
  shape: CoverShape
  skipped: string[]
  notes: string[]
}

/** Where everything is on the sheet, in points from its top left corner. */
export interface CoverShape {
  width: number
  height: number
  /** How far the edges of the sheet are from where it's cut. */
  cut: number
  /** At the left and the right of the spine. */
  folds: [number, number]
  /** Where the printer puts it, unless it's there already. Missing if the book won't have one. */
  barcode?: { x: number, y: number, width: number, height: number, filled: boolean }
}

/** How thick a page is, in inches. These are Amazon's numbers. */
const THICKNESS: Record<string, number> = { 'cream': 0.0025, 'white': 0.002252, 'premium-color': 0.002347 }

/** Amazon refuses text on the spine of a thinner book, as it could end up on the front or the back. */
const FEWEST_PAGES = 80

const inches = (points: number) => String(Math.round(points / 72 * 1000) / 1000)
const length = (points: number) => `${inches(points)}in (${(points / 72 * 25.4).toFixed(1)}mm)`

/** `pages` is how many the PDF for print has. */
export async function makeCover(typst: Typst, images: Images, book: Book, pages: number, now: Date): Promise<Cover> {
  const { settings, cover: front, back, barcode, blurb } = book
  const [width, height] = pageSize(settings['page-size'])!
  const bleed = toPoints(settings.bleed) || 9
  const estimate = pages * THICKNESS[settings.paper]! * 72
  const spine = toPoints(settings['spine-width']) ?? estimate
  const cut = settings['crop-marks'] ? withMarks(bleed) : bleed
  const sheet = [2 * width + spine + 2 * cut, height + 2 * cut] as const
  const folds: CoverShape['folds'] = [cut + width, cut + width + spine]
  const [wide, high] = [144, 86.4]
  const corner = { x: folds[0] - 18 - wide, y: sheet[1] - cut - 18 - high, width: wide, height: high }
  const reserved = settings.barcode !== 'none'
  const isbn = !barcode && settings.barcode === 'isbn' ? settings.isbn ? readIsbn(settings.isbn) : { problem: 'it\'s made from the ISBN, which isn\'t set' } : undefined
  const generated = isbn && 'digits' in isbn ? isbn : undefined
  const about = {
    size: `${inches(sheet[0])} × ${inches(sheet[1])}in`, spine: length(spine),
    shape: { width: sheet[0], height: sheet[1], cut, folds, ...reserved && { barcode: { ...corner, filled: !!(front && (barcode || generated)) } } },
  }
  if (!front) return { ...about, skipped: [], notes: ['There\'s no cover for print, as it needs an image for the front. Put one called cover.jpg or cover.png in the book\'s folder.'] }

  const original = (image: CoverImage, path: string): [string, Original & { room: Placed['size'] }] => {
    const [left, right, ends] = image.bleed
    return [`/images/${image.name}`, { path, bytes: image.bytes, room: [width + left + right, height + 2 * ends] }]
  }
  const originals = new Map<string, Original>([original(front, settings.cover), ...back ? [original(back, settings['back-cover'])] : []])
  if (barcode) originals.set(`/images/${barcode.name}`, { path: settings.barcode, bytes: barcode.bytes, exact: true })
  const drawings = createDrawings(typst, images, originals)
  const edge = await images.leftEdge(front.bytes, ...dots([sheet[0] - 2 * (cut - bleed), height + 2 * bleed]), front.bleed[0] / (width + front.bleed[0] + front.bleed[1]))
  if (edge) drawings.add('/images/color', edge.color)
  const text = back || !blurb.blocks.length ? null : createWriter({ pictures: new Map(), ids: new Set(), settings, dropCap: 0, smallCaps: 0 }).nested(blurb.blocks, false)
  const titled = pages >= FEWEST_PAGES
  const points = (length: number) => `${value(length)}pt`
  const place = [corner.x - cut + bleed, corner.y - cut + bleed, wide, high]
  const main = [
    '#import "/template.typ": *',
    '#show: book',
    `#set page(width: ${points(sheet[0])}, height: ${points(sheet[1])}, margin: ${points(cut - bleed)}, header: none, footer: none, foreground: ${settings['crop-marks'] ? `crop-marks(${points(cut)}, folds: (${folds.map(points).join(', ')}))` : 'none'})`,
    `#wrap(${[width, height, spine, bleed].map(points).join(', ')}, ${value(edge ? '/images/color' : null)}, ${edge?.dark ? 'white' : 'black'}, ${value([`/images/${front.name}`, ...front.bleed])}, ${value(back ? [`/images/${back.name}`, ...back.bleed] : null)}, ${text ?? 'none'}, ${value(titled ? settings.title : null)}, ${value(settings.author)}, ${value(reserved)}, ${value(barcode ? [`/images/${barcode.name}`, ...place] : null)}, ${value(generated ? [barsOf(generated.digits), [...generated.digits], `ISBN ${generated.text}`, ...place] : null)})`,
  ].join('\n')
  const data = `${describe(book, measurePage(settings, 0, false), now, true)}\n#let (pages, tune, probes, unclear, floating, moved, after) = ((), (:), (:), (), (), (:), (:))\n#if breaks.kind == "blank" { breaks.kind = "text" }`
  const typeset = () => drawings.layout({ '/main.typ': main, '/template.typ': TEMPLATE, '/data.typ': data })
  try {
    const blank = typeset()
    const { placed } = await drawings.sharpen(blank.marks, PRINT_DPI, true)
    const fits = (kind: string) => blank.marks.find(mark => mark.kind === kind)?.data
    blank.free()
    const layout = typeset()
    const pdf = layout.pdf()
    layout.free()

    const notes = missingCharacters([['the cover', (titled ? settings.title + settings.author : '') + (text ? blurb.text : '')]], typst.characters)
    if (settings['spine-width'] === 'auto') notes.push(`The spine is ${about.spine} wide, for ${pages} pages of ${settings.paper === 'cream' ? 'cream' : 'white'} paper. If your printer gives you another width, set that instead.`)
    else if (Math.abs(spine - estimate) > 4.5) notes.push(`The spine is set to ${about.spine}, but ${pages} pages should be about ${length(estimate)} thick.`)
    if (!fits('spine')) notes.push(`There's no title on the spine, as ${titled ? 'it\'s too narrow' : `Amazon only allows that from ${FEWEST_PAGES} pages`}.`)
    if (!back && !text) notes.push('The back of the cover is empty, as the book has no description.')
    if (fits('blurb') === false) notes.push(`The description is too long for the back of the cover${reserved ? ', and runs into the space for the barcode' : ''}.`)
    if (isbn && 'problem' in isbn) notes.push(`There's no barcode yet: ${isbn.problem}.`)
    if (generated?.short) notes.push(`The barcode has the ISBN ${generated.text}, which is ${generated.short} in the 13 digits that shops use.`)
    if (!reserved && text) notes.push('There\'s no barcode, so the description can use its space. If your printer adds one, choose to leave its space for the printer.')
    for (const [path, { bleed: [left, right, ends] }] of [[settings.cover, front], ...back ? [[settings['back-cover'], back] as const] : []] as const) {
      if (ends && settings['cover-image-bleed'] === 'auto') notes.push(`${path} has the shape of the page with ${length(ends)} of bleed ${left && right ? 'around it' : 'on three sides'}, so that's cut off. If it has no bleed, set "Bleed in the cover images" to 0.`)
    }
    for (const { path, size, room } of placed) {
      if (!room) continue
      const lost = Math.round((1 - room[0] * room[1] / (size[0] * size[1])) * 100)
      if (lost > 2) notes.push(`${path} has another shape than the page, so ${lost}% of it is cut off. It would fit at ${dots([width, height]).join(' × ')} pixels, or ${dots([width + 2 * bleed, height + 2 * bleed]).join(' × ')} with bleed.`)
    }
    return { pdf, ...about, skipped: [], notes: [...notes, ...tooSmall(placed)] }
  } catch (error) {
    const broken = error instanceof TypstError ? drawings.broken() : []
    if (!broken.length) throw error
    const { cover: _, back: __, barcode: ___, ...rest } = book
    const works = (image?: { name: string }) => image && !broken.includes(`/images/${image.name}`)
    const made = await makeCover(typst, images, { ...rest, ...works(front) && { cover: front }, ...works(back) && { back }, ...works(barcode) && { barcode } }, pages, now)
    return { ...made, skipped: [...broken.map(path => `${originals.get(path)!.path}, in the cover for print: ${DAMAGED}`), ...made.skipped] }
  }
}
