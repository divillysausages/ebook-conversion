// Writes the book as Typst code: calls to the functions in template.ts.
import { dropStart, isEmptyLine, isPageBreak, loneImage, plainText, text, type Attributes, type Node } from './ast.ts'
import { captionOf, placementOf, type Picture } from './read.ts'
import type { Settings } from './settings.ts'

/** Any value as Typst code. */
export function typst(value: unknown): string {
  if (value === null || value === undefined) return 'none'
  if (typeof value === 'string') return string(value)
  if (typeof value === 'number') return String(Math.round(value * 1e4) / 1e4)
  if (typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) return `(${value.map(item => typst(item) + ',').join(' ')})`
  const pairs = Object.entries(value).filter(([, item]) => item !== undefined)
  return pairs.length ? `(${pairs.map(([key, item]) => `${string(key)}: ${typst(item)}`).join(', ')})` : '(:)'
}

const string = (value: string) => `"${value.replace(/[\\"]/g, '\\$&').replaceAll('\n', '\\n')}"`

/** A few pieces of content in a row. `{a; b}` rather than `a + b`, as a long sum would be nested very deeply. */
const sequence = (parts: string[]) => parts.length === 1 ? parts[0]! : parts.length ? `{${parts.join('; ')}}` : '""'

const WRAPPERS: Record<string, string> = {
  Emph: 'emph', Strong: 'strong', Underline: 'underline', Strikeout: 'strike', Superscript: 'super', Subscript: 'sub', SmallCaps: 'small-caps',
}

export interface WriterOptions {
  pictures: Map<string, Picture>
  settings: Settings
  /** Lines and words in the opening of a chapter, or all the words on its first line. */
  dropCap: number
  smallCaps: number | 'line'
  /** Every id that something can link to. */
  ids: Set<string>
}

export type Writer = ReturnType<typeof createWriter>

export function createWriter({ pictures, settings, dropCap, smallCaps, ids }: WriterOptions) {
  let section = ''
  let count = 0
  /** An id, for pages.ts to adjust the space around it. Every section counts on its own, so that a change in one leaves the others as they are. */
  const next = () => `${section}.${++count}`
  /** Only the outer one of nested lists gets space around it. */
  let inList = false
  const listing = (write: () => string) => {
    if (inList) return write()
    inList = true
    const code = `listing(${string(next())}, ${write()})`
    inList = false
    return code
  }
  /** Images on whole pages by id, as pages.ts may have to move them: to a later paragraph, or to pages of their own after the text. */
  const plates = new Map<string, { moved: unknown[], own: string }>()

  /** `at` is its place among its neighbours. */
  function inline(node: Node, at: number): string {
    const wrapper = WRAPPERS[node.t]
    if (wrapper) return `${wrapper}(${inlines(node.c)})`
    switch (node.t) {
      case 'Str': return string(node.c.replace(at ? /(?<!\s)—/g : /(?<=\S)—/g, '\u2060—')) // A line can end with a dash, but shouldn't start with one
      case 'Space': case 'SoftBreak': return '" "'
      case 'LineBreak': return 'linebreak()'
      case 'Quoted': case 'Cite': return inlines(node.c[1])
      case 'Code': return `raw(${string(node.c[1])})`
      case 'Math': return `emph(${string(node.c[1])})`
      case 'Note': return `footnote(${nested(node.c.map((block: Node, i: number) => i || block.t !== 'Para' ? block : { t: 'Plain', c: block.c }))})`
      case 'Image': return !pictures.has(node.c[2][0]) ? '' : `inline-picture(${string(`/images/${node.c[2][0]}`)}, ${string(plainText(node.c[1]))})`
      case 'Span': {
        const [[id, classes], inside] = node.c as [Attributes, Node[]]
        const body = classes.includes('smallcaps') ? `small-caps(${inlines(inside)})` : inlines(inside)
        return id && ids.has(id) ? sequence([`anchor(${string(id)})`, body]) : body
      }
      case 'Link': {
        const url = node.c[2][0] as string
        if (url.startsWith('#')) return ids.has(url.slice(1)) ? `link(label(${string(url.slice(1))}), ${inlines(node.c[1])})` : inlines(node.c[1])
        return `link(${string(url)}, ${inlines(node.c[1])})`
      }
      default: return ''
    }
  }
  const inlines = (nodes: Node[]) => sequence(nodes.map(inline).filter(Boolean))

  /** Blocks inside a list, a quotation, a note or a table. They aren't part of the fine-tuning of pages. */
  function nested(nodes: Node[], indent = true): string {
    let first = true
    return sequence(nodes.map(node => {
      const plain = node.t === 'Plain' || (node.t === 'Para' && !loneImage(node))
      const code = node.t === 'Plain' ? inlines(node.c) : plain ? `paragraph(indent: ${indent && !first}, ${inlines(node.c)})` : block(node)
      first = false
      return code
    }).filter(Boolean))
  }

  function block(node: Node): string {
    switch (node.t) {
      case 'Header': {
        const [level, [id], heading] = node.c as [number, Attributes, Node[]]
        return `subheading(${typst(id && ids.has(id) ? id : null)}, ${Math.max(1, level - 1)}, ${inlines(heading)})`
      }
      case 'HorizontalRule': return `scene-break(${string(next())})`
      case 'BlockQuote': return `quotation(${string(next())}, ${nested(node.c)})`
      case 'LineBlock': return `verse(${string(next())}, (${node.c.map((row: Node[]) => inlines(row.map((part, i) => i || part.t !== 'Str' ? part : text((part.c as string).replace(/^\s+/, space => '\u00A0'.repeat(space.length))))) + ',').join(' ')}))`
      case 'BulletList': return listing(() => `list(${node.c.map((item: Node[]) => nested(item, false)).join(', ')})`)
      case 'OrderedList': {
        const [[start, style, delimiter], items] = node.c as [[number, Node, Node], Node[][]]
        const sign = ({ LowerAlpha: 'a', UpperAlpha: 'A', LowerRoman: 'i', UpperRoman: 'I' } as Record<string, string>)[style.t] ?? '1'
        return listing(() => `enum(start: ${start}, numbering: ${string(delimiter.t === 'TwoParens' ? `(${sign})` : delimiter.t === 'OneParen' ? `${sign})` : `${sign}.`)}, ${items.map(item => nested(item, false)).join(', ')})`)
      }
      case 'DefinitionList': return listing(() => `terms(${node.c.map(([term, definitions]: [Node[], Node[][]]) => `terms.item(${inlines(term)}, ${sequence(definitions.map(definition => nested(definition, false)))})`).join(', ')})`)
      case 'CodeBlock': return `code(${string(next())}, raw(block: true, ${string(node.c[1])}))`
      case 'Table': return table(node)
      case 'Div': {
        const [[id, classes], inside] = node.c as [Attributes, Node[]]
        if (isPageBreak(node)) return '{ mark("stop", none); pagebreak(weak: true) }'
        if (isEmptyLine(node)) return `blank-line(${string(next())})`
        const side = classes.includes('center') ? 'center' : classes.includes('right') ? 'right' : ''
        const body = side ? `aligned(${side}, {\n${flow(inside, { indent: false })}\n})` : flow(inside)
        return `{\n${id && ids.has(id) ? `anchor(${string(id)})\n` : ''}${body}\n}`
      }
      case 'Para': case 'Plain': {
        const image = loneImage(node)
        return image ? picture(image) : `p(${string(next())}, ${inlines(node.c)})`
      }
      default: return ''
    }
  }

  function picture(node: Node, before = false): string {
    const [[, , pairs], alt, [name]] = node.c as [Attributes, Node[], [string, string]]
    if (!pictures.has(name)) return ''
    const words = plainText(alt)
    const placement = placementOf(node)
    const path = string(`/images/${name}`)
    const caption = captionOf(node, settings)
    if (placement !== 'in the text') {
      const kind = placement.replace(' ', '-')
      const code = [path, typst(words || null), ...placement === 'text area' ? [caption.length ? inlines(caption) : 'none'] : []].join(', ')
      const own = `own-${kind}(${code})`
      if (before) return own
      const id = next()
      plates.set(id, { moved: [id, `/images/${name}`, words || null], own })
      return `${kind}(${string(id)}, ${code})`
    }
    // As Pandoc has it for the EPUB: with "in" or "inch", and in pixels if there's no unit
    const size = pairs.find(([key]) => key === 'width')?.[1].replace(/inch$/, 'in') ?? ''
    const [, amount, unit = 'px'] = /^(\d*\.?\d+)(px|in|cm|mm|pt|%)?$/.exec(size) ?? []
    const width = !amount ? 'auto' : unit === 'px' ? `${Number(amount) * 0.75}pt` : size
    return `picture(${string(next())}, ${path}, width: ${width}, alt: ${typst(words || null)}${caption.length ? `, caption: ${inlines(caption)}` : ''})`
  }

  function table(node: Node): string {
    type Cell = [Attributes, Node, number, number, Node[]]
    type Row = [Attributes, Cell[]]
    const [, [, caption], columns, head, bodies, foot] = node.c as [Attributes, [unknown, Node[]], [Node, Node][], [Attributes, Row[]], [Attributes, number, Row[], Row[]][], [Attributes, Row[]]]
    const cell = ([, , rows, wide, content]: Cell) => rows > 1 || wide > 1 ? `table.cell(rowspan: ${rows}, colspan: ${wide}, ${nested(content, false)})` : nested(content, false)
    const cells = (rows: Row[]) => rows.flatMap(([, row]) => row.map(cell))
    const widths = columns.map(([, width]) => width.t === 'ColWidth' ? `${Math.round(width.c * 1000)}fr` : 'auto')
    const aligns = columns.map(([align]) => align.t === 'AlignRight' ? 'right' : align.t === 'AlignCenter' ? 'center' : 'left')
    const heads = cells(head[1]).some(content => content !== '""') ? cells(head[1]) : []
    const rest = [...bodies.flatMap(([, , heads, rows]) => cells([...heads, ...rows])), ...cells(foot[1])]
    const list = (items: string[]) => `(${items.map(item => `${item},`).join(' ')})`
    return `tabular(${list(widths)}, ${list(heads)}, ${list(aligns)}, ${list(rest)}, ${typst(plainText(caption) || null)})`
  }

  /** The blocks of a chapter, one by one. The first paragraph, and the first after a break or a heading, has no indent. */
  function statements(nodes: Node[], { indent = true, opening = false } = {}): string[] {
    const lines: string[] = []
    let first = true
    let opened = !opening
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i]!
      if ((node.t !== 'Para' && node.t !== 'Plain') || loneImage(node)) {
        lines.push(block(node))
        first = node.t === 'Header' || node.t === 'HorizontalRule' || isEmptyLine(node) || isPageBreak(node)
        // An epigraph or an image may come before the real start
        if (!['BlockQuote', 'Div'].includes(node.t) && !loneImage(node)) opened = true
        continue
      }
      const start = !opened && dropCap ? withDropCap(nodes.slice(i)) : undefined
      if (start) {
        lines.push(start.code)
        i += start.used - 1
        count += start.used // So that the others have the same ids as without a drop cap
      } else lines.push(`p(${string(next())}${first || !indent ? ', indent: false' : ''}${hasLongWord(node) ? ', justify: false' : ''}, ${!opened && smallCaps ? withSmallCaps(node.c) : inlines(node.c)})`)
      opened = true
      first = false
    }
    return lines.filter(Boolean) // Nothing is left of an image that's skipped, for one
  }

  const flow = (...given: Parameters<typeof statements>) => statements(...given).join('\n')

  const isBreak = ([node]: Node[]) => node!.t === 'LineBreak'
  const list = (words: Node[][]) => `(${words.map(word => `${isBreak(word) ? 'none' : inlines(word)},`).join(' ')})`

  /** The opening words, as far as they're on the first line. Only Typst knows how many words fit on it. */
  function capitals(words: Node[][]): Node[][] {
    const end = words.findIndex(isBreak)
    return smallCaps === 'line' ? words : words.map((word, i) => i < smallCaps && (end < 0 || i < end) ? [{ t: 'SmallCaps', c: word }] : word)
  }

  const withSmallCaps = (nodes: Node[]) => `${smallCaps === 'line' ? 'opening-line' : 'joined'}(${list(capitals(splitWords(nodes, 40)))})`

  /** The paragraphs that go beside a drop cap: enough of them to fill its height. */
  function withDropCap(nodes: Node[]): { code: string, used: number } | undefined {
    const [, quote, letter] = /^([“‘«„»‹"'¿¡]{0,2}\u202F?)(\p{L}\s?)/u.exec(plainText(nodes[0]!.c)) ?? []
    if (!letter) return undefined
    const paragraphs: string[] = []
    const enough = (dropCap + 1) * 14
    for (let found = 0; found < enough && paragraphs.length <= dropCap;) {
      const node = nodes[paragraphs.length]
      if (!node || node.t !== 'Para' || loneImage(node)) break
      const words = splitWords(paragraphs.length ? node.c : dropStart(node.c, (quote + letter).length, true), enough)
      paragraphs.push(list(paragraphs.length ? words : capitals(words)))
      found += words.length
    }
    return { code: `drop-cap(${typst(quote || null)}, ${string(letter)}, (${paragraphs.join(', ')},))`, used: paragraphs.length }
  }

  /** Everything after this is in another section. */
  function start(id: string) {
    section = id
    count = 0
  }

  return { start, inlines, nested, flow, statements, picture, plates }
}

/** Web addresses don't break well, which would leave big holes in justified lines. */
const hasLongWord = (node: Node) => /https?:|www\.|[^\s\u2013\u2014-]{24}/.test(plainText([node]))

/** Splits text at its first spaces, keeping the formatting. Line breaks are items too. The last one is whatever is left after `limit` items. */
function splitWords(nodes: Node[], limit: number): Node[][] {
  const words: Node[][] = [[]]
  const add = (nodes: Node[], wrap: (inside: Node[]) => Node[]) => {
    nodes.forEach(node => {
      if (node.t === 'Str') {
        let left = node.c as string
        while (left) {
          const space = words.length > limit ? -1 : left.indexOf(' ')
          const piece = space < 0 ? left : left.slice(0, space)
          if (piece) words.at(-1)!.push(...wrap([text(piece)]))
          if (space < 0) break
          if (words.at(-1)!.length) words.push([])
          left = left.slice(space + 1)
        }
      } else if (node.t in WRAPPERS && words.length <= limit) add(node.c, inside => wrap([{ t: node.t, c: inside }]))
      else if (node.t === 'LineBreak' && words.length < limit) words.push([node], [])
      else words.at(-1)!.push(...wrap([node]))
    })
  }
  add(nodes, inside => inside)
  return words.filter(word => word.length)
}
