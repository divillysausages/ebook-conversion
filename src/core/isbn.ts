// Reads the number of a book, and draws it as the barcode that shops scan (an EAN-13).

export interface Isbn {
  /** All 13 of them. */
  digits: string
  /** With its dashes, if the author wrote them. */
  text: string
  /** What the author wrote, if that's the older kind with 10 digits. */
  short?: string
}

/** Many authors write "ISBN" or "ISBN-13:" in front of the number. */
export const withoutLabel = (written: string) => written.trim().replace(/^isbn(?:[- ]?1[03](?=[:\s]))?[:\s]*/i, '')

/** Books have had 13 digits since 2007. Older ones have 10, which become 13 with 978 in front and another check digit. */
export function readIsbn(written: string): Isbn | { problem: string } {
  // Which edition it's for often comes after it, as in "978-0-306-40615-7 (paperback)"
  const text = withoutLabel(written).replace(/\([^()]*\)$/, '').replace(/[\s\-\u2010-\u2015\u2212]+/g, '-').replace(/^-|-$/g, '').toUpperCase()
  const digits = text.replaceAll('-', '')
  const typo = { problem: `the ISBN ${text} has a typo: its last digit doesn't match the others` }
  if (/^97[89]\d{10}$/.test(digits)) return checkDigit(digits) === digits[12] ? { digits, text } : typo
  if (!/^\d{9}[\dX]$/.test(digits)) return { problem: `"${written.trim()}" isn't an ISBN. It should have 13 digits, and start with 978 or 979` }
  const sum = [...digits].reduce((sum, digit, i) => sum + (digit === 'X' ? 10 : Number(digit)) * (10 - i), 0)
  if (sum % 11) return typo
  const check = checkDigit(`978${digits}`)
  return { digits: `978${digits.slice(0, 9)}${check}`, text: `978${text.includes('-') ? '-' : ''}${text.slice(0, -1)}${check}`, short: text }
}

/** The last of 13 digits follows from the first 12, so that a scanner notices when it misreads one. */
const checkDigit = (digits: string) => String((10 - [...digits.slice(0, 12)].reduce((sum, digit, i) => sum + Number(digit) * (i % 2 ? 3 : 1), 0) % 10) % 10)

/** How wide the white and the black stripes of each digit are, in the left half. */
const STRIPES = ['3211', '2221', '2122', '1411', '1132', '1231', '1114', '1312', '1213', '3112']
/** The first digit has no stripes of its own. It decides which of the next six are drawn back to front. */
const REVERSED = ['000000', '001011', '001101', '001110', '010011', '011001', '011100', '010101', '010110', '011010']

/** A black bar: where it starts and how wide it is, counted in the narrowest ones, and whether it's one of the longer ones at the ends and in the middle. */
export type Bar = [start: number, width: number, long: boolean]

/** The bars are 95 of the narrowest ones wide. */
export function barsOf(digits: string): Bar[] {
  const [first, ...rest] = [...digits].map(Number)
  const stripes = (digit: number, i: number) => {
    const widths = [...STRIPES[digit]!]
    return i < 6 && REVERSED[first!]![i] === '1' ? widths.reverse() : widths
  }
  // It starts with black. The middle starts and ends with white, so black and white take turns all the way.
  const parts: [widths: string[], long: boolean][] = [
    [['1', '1', '1'], true], ...rest.slice(0, 6).map((digit, i): [string[], boolean] => [stripes(digit, i), false]),
    [['1', '1', '1', '1', '1'], true], ...rest.slice(6).map((digit, i): [string[], boolean] => [stripes(digit, i + 6), false]), [['1', '1', '1'], true],
  ]
  const bars: Bar[] = []
  let at = 0
  let black = true
  for (const [widths, long] of parts) {
    for (const width of widths.map(Number)) {
      if (black) bars.push([at, width, long])
      at += width
      black = !black
    }
  }
  return bars
}
