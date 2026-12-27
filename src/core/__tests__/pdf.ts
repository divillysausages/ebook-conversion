// Reads a PDF back, to check what's really in it.
import { getDocument, VerbosityLevel } from 'pdfjs-dist/legacy/build/pdf.mjs'

export interface Line { y: number, text: string }

export async function readPdf(bytes: Uint8Array) {
  const task = getDocument({ data: bytes.slice(), verbosity: VerbosityLevel.ERRORS })
  const pdf = await task.promise
  const { info } = await pdf.getMetadata() as { info: Record<string, unknown> }
  const pages = await Promise.all(Array.from({ length: pdf.numPages }, async (_, i) => {
    const page = await pdf.getPage(i + 1)
    const [, , width, height] = page.view
    const rows = new Map<number, string>()
    for (const item of (await page.getTextContent()).items) {
      if (!('str' in item)) continue
      const y = Math.round(10 * item.transform[5]) / 10
      rows.set(y, (rows.get(y) ?? '') + item.str)
    }
    /** From top to bottom. */
    const lines = [...rows].map(([y, text]): Line => ({ y, text: text.replaceAll('\u2060', '').trim() })).filter(({ text }) => text).sort((a, b) => b.y - a.y)
    return { width: width! / 72, height: height! / 72, links: (await page.getAnnotations()).length, lines }
  }))
  const outline = (await pdf.getOutline() ?? []).map(({ title }) => title)
  const labels = await pdf.getPageLabels()
  await task.destroy()
  return { pages, outline, labels, title: info.Title, author: info.Author }
}
