// The few words the book itself needs, and chapter numbers in every style.

const WORDS: Record<string, { chapter: string, contents: string, part: string, rights: string }> = {
  en: { chapter: 'Chapter', contents: 'Contents', part: 'Part', rights: 'All rights reserved.' },
  fr: { chapter: 'Chapitre', contents: 'Sommaire', part: 'Partie', rights: 'Tous droits réservés.' },
  de: { chapter: 'Kapitel', contents: 'Inhalt', part: 'Teil', rights: 'Alle Rechte vorbehalten.' },
  es: { chapter: 'Capítulo', contents: 'Índice', part: 'Parte', rights: 'Todos los derechos reservados.' },
  it: { chapter: 'Capitolo', contents: 'Indice', part: 'Parte', rights: 'Tutti i diritti riservati.' },
  pt: { chapter: 'Capítulo', contents: 'Índice', part: 'Parte', rights: 'Todos os direitos reservados.' },
  nl: { chapter: 'Hoofdstuk', contents: 'Inhoud', part: 'Deel', rights: 'Alle rechten voorbehouden.' },
  sv: { chapter: 'Kapitel', contents: 'Innehåll', part: 'Del', rights: 'Alla rättigheter förbehållna.' },
  da: { chapter: 'Kapitel', contents: 'Indhold', part: 'Del', rights: 'Alle rettigheder forbeholdes.' },
  no: { chapter: 'Kapittel', contents: 'Innhold', part: 'Del', rights: 'Alle rettigheter forbeholdt.' },
  fi: { chapter: 'Luku', contents: 'Sisällys', part: 'Osa', rights: 'Kaikki oikeudet pidätetään.' },
  pl: { chapter: 'Rozdział', contents: 'Spis treści', part: 'Część', rights: 'Wszelkie prawa zastrzeżone.' },
  cs: { chapter: 'Kapitola', contents: 'Obsah', part: 'Část', rights: 'Všechna práva vyhrazena.' },
  hu: { chapter: 'Fejezet', contents: 'Tartalom', part: 'Rész', rights: 'Minden jog fenntartva.' },
  ro: { chapter: 'Capitolul', contents: 'Cuprins', part: 'Partea', rights: 'Toate drepturile rezervate.' },
}

export const wordsFor = (language: string) => WORDS[language.split('-')[0]!.replace(/^n[bn]$/, 'no')] ?? WORDS.en!

const ONES = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen']
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']

function inWords(value: number): string {
  if (value < 20) return ONES[value]!
  if (value < 100) return TENS[Math.floor(value / 10)]! + (value % 10 ? `-${ONES[value % 10]}` : '')
  return `${ONES[Math.floor(value / 100)]} hundred${value % 100 ? ` and ${inWords(value % 100)}` : ''}`
}

export function roman(value: number): string {
  const steps: [number, string][] = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']]
  let left = value
  let result = ''
  for (const [amount, letters] of steps) for (; left >= amount; left -= amount) result += letters
  return result
}

/** A chapter number in the style of the setting: "Chapter One", "Chapter 1", "I"... Only English has number words. */
export function chapterNumber(value: number, style: string, language: string): string {
  const word = wordsFor(language).chapter
  const words = inWords(value)
  const number = /one$/i.test(style) ? (language.startsWith('en') && value < 1000 ? words[0]!.toUpperCase() + words.slice(1).replace(/-(\w)/, (_, letter: string) => `-${letter.toUpperCase()}`) : String(value))
    : /I$/.test(style) ? roman(value) : String(value)
  return /^chapter/i.test(style) ? `${word} ${number}` : number
}

const CHAPTER_WORDS = [...new Set(Object.values(WORDS).map(({ chapter }) => chapter.toLowerCase())), 'chap.', 'ch.'].map(word => word.replace('.', '\\.')).join('|')

function readNumber(value: string): number | undefined {
  if (/^\d{1,3}$/.test(value)) return Number(value)
  const lower = value.toLowerCase().replace(/[\s-]+/g, '-')
  for (let i = 1; i <= 150; i++) if (inWords(i).replace(/\s+/g, '-') === lower || roman(i).toLowerCase() === lower) return i
  return undefined
}

/**
 * Splits "Chapter 5: The Storm" into 5 and "The Storm", so that the number can be shown in the style of the book
 * without appearing twice. A number without the word "Chapter" only counts if it's the one that comes next, as a
 * chapter could be called "1984".
 */
export function splitNumber(heading: string, next: number): { number?: number, title: string } {
  const labelled = new RegExp(`^(?:${CHAPTER_WORDS})\\s+([\\p{L}\\d]+(?:-[\\p{L}]+)?)(?:\\s*[:.\\-–—|]\\s*|\\s*$|\\s+)(.*)$`, 'iu').exec(heading)
  const number = labelled ? readNumber(labelled[1]!) : undefined
  if (number !== undefined) return { number, title: labelled![2]!.trim() }
  const bare = /^([\p{L}\d]+(?:-[\p{L}]+)?)(?:\s*[:.–—]\s+(.*)|\.?\s*)$/u.exec(heading)
  if (bare && readNumber(bare[1]!) === next) return { number: next, title: (bare[2] ?? '').trim() }
  return { title: heading }
}
