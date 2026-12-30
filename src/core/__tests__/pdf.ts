// Reads a PDF back, to check what's really in it.
import { getDocument, OPS, VerbosityLevel } from 'pdfjs-dist/legacy/build/pdf.mjs'

/** Everything is in points, from the bottom left corner of the page. */
export interface Box { left: number, bottom: number, right: number, top: number }
export interface Line { x: number, y: number, /** Of the letters. */ size: number, text: string }
export interface Image extends Box { dpi: number }

type Matrix = [number, number, number, number, number, number]
const times = ([a, b, c, d, e, f]: Matrix, [g, h, i, j, k, l]: Matrix): Matrix => [a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f]
function boxOf([a, b, c, d, e, f]: Matrix, [left, bottom, right, top]: number[] = [0, 0, 1, 1]): Box {
  const [xs, ys] = [[left!, right!].flatMap(x => [bottom!, top!].map(y => a * x + c * y + e)), [left!, right!].flatMap(x => [bottom!, top!].map(y => b * x + d * y + f))]
  return { left: Math.min(...xs), bottom: Math.min(...ys), right: Math.max(...xs), top: Math.max(...ys) }
}

export async function readPdf(bytes: Uint8Array) {
  const task = getDocument({ data: bytes.slice(), verbosity: VerbosityLevel.ERRORS })
  const pdf = await task.promise
  const { info } = await pdf.getMetadata() as { info: Record<string, unknown> }
  /** Whether each font is in the file. */
  const fonts = new Map<string, boolean>()
  const pages = await Promise.all(Array.from({ length: pdf.numPages }, async (_, i) => {
    const page = await pdf.getPage(i + 1)
    const [, , width, height] = page.view
    const rows = new Map<number, { x: number, size: number, text: string }>()
    for (const item of (await page.getTextContent()).items) {
      if (!('str' in item)) continue
      const y = Math.round(10 * item.transform[5]) / 10
      const row = rows.get(y)
      rows.set(y, { x: row?.x ?? item.transform[4], size: Math.max(row?.size ?? 0, Math.hypot(item.transform[2], item.transform[3])), text: (row?.text ?? '') + item.str })
    }
    /** From top to bottom. */
    const lines = [...rows].map(([y, { x, size, text }]): Line => ({ x, y, size, text: text.replaceAll('\u2060', '').trim() })).filter(({ text }) => text).sort((a, b) => b.y - a.y)

    const images: Image[] = []
    /** Lines that are drawn, such as crop marks. */
    const strokes: Box[] = []
    /** Shapes that are filled, such as the bars of a barcode. */
    const fills: Box[] = []
    const { fnArray, argsArray } = await page.getOperatorList()
    let matrix: Matrix = [1, 0, 0, 1, 0, 0]
    const outer: Matrix[] = []
    fnArray.forEach((operation, i) => {
      const values = argsArray[i]
      if (operation === OPS.save || operation === OPS.paintFormXObjectBegin) outer.push(matrix)
      if (operation === OPS.restore || operation === OPS.paintFormXObjectEnd) matrix = outer.pop()!
      if (operation === OPS.transform) matrix = times(matrix, values)
      if (operation === OPS.paintFormXObjectBegin && values[0]) matrix = times(matrix, values[0])
      if (operation === OPS.setFont) {
        const { loadedName, missingFile } = page.commonObjs.get(values[0])
        fonts.set(loadedName, !missingFile)
      }
      if (operation === OPS.paintImageXObject) images.push({ ...boxOf(matrix), dpi: Math.round(values[1] / Math.hypot(matrix[0], matrix[1]) * 72) })
      if (operation === OPS.constructPath && values[0] === OPS.stroke) strokes.push(boxOf(matrix, Object.values(values[2])))
      if (operation === OPS.constructPath && (values[0] === OPS.fill || values[0] === OPS.eoFill)) fills.push(boxOf(matrix, Object.values(values[2])))
    })
    return { width: width! / 72, height: height! / 72, links: (await page.getAnnotations()).length, lines, images, strokes, fills }
  }))
  const outline = (await pdf.getOutline() ?? []).map(({ title }) => title)
  const labels = await pdf.getPageLabels()
  await task.destroy()
  return { pages, outline, labels, fonts, title: info.Title, author: info.Author }
}
