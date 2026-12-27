// Pandoc's document tree, and the clean-up that both the EPUB and the PDF are made from.
// The node types are described at https://hackage.haskell.org/package/pandoc-types

export interface Node { t: string, c?: any }
export type Attributes = [id: string, classes: string[], pairs: [string, string][]]
export interface Document { 'pandoc-api-version': number[], meta: Record<string, Node>, blocks: Node[] }

export const text = (value: string): Node => ({ t: 'Str', c: value })
export const space: Node = { t: 'Space' }
export const attributes = (id = '', classes: string[] = [], pairs: [string, string][] = []): Attributes => [id, classes, pairs]
export const div = (name: string, blocks: Node[]): Node => ({ t: 'Div', c: [attributes('', [name]), blocks] })

const WITH_INLINES = new Set(['Emph', 'Strong', 'Underline', 'Strikeout', 'Superscript', 'Subscript', 'SmallCaps', 'Para', 'Plain'])
const WITH_ATTRIBUTES = new Set(['Span', 'Div'])

/**
 * Rebuilds a tree from the bottom up. `inlines` and `blocks` get each finished list of siblings, which is what most
 * of the clean-up needs: an opening HTML tag and its closing tag, for example, are siblings.
 */
export function rebuild(blocks: Node[], change: { inlines?: (nodes: Node[]) => Node[], blocks?: (nodes: Node[]) => Node[] }): Node[] {
  const inlines = (nodes: Node[]): Node[] => {
    const inside = nodes.map((node): Node => {
      if (WITH_INLINES.has(node.t)) return { t: node.t, c: inlines(node.c) }
      switch (node.t) {
        case 'Quoted': return { t: node.t, c: [node.c[0], inlines(node.c[1])] }
        case 'Cite': return { t: node.t, c: [node.c[0], inlines(node.c[1])] }
        case 'Span': return { t: node.t, c: [node.c[0], inlines(node.c[1])] }
        case 'Link':
        case 'Image': return { t: node.t, c: [node.c[0], inlines(node.c[1]), node.c[2]] }
        case 'Note': return { t: node.t, c: walk(node.c) }
        default: return node
      }
    })
    return change.inlines ? change.inlines(inside) : inside
  }
  const row = ([attr, cells]: [Attributes, unknown[][]]) => [attr, cells.map(([a, align, rows, columns, content]) => [a, align, rows, columns, walk(content as Node[])])]
  const caption = ([short, long]: [Node[] | null, Node[]]) => [short, walk(long)]
  const walk = (nodes: Node[]): Node[] => {
    const inside = nodes.map((node): Node => {
      switch (node.t) {
        case 'Para':
        case 'Plain': return { t: node.t, c: inlines(node.c) }
        case 'Header': return { t: node.t, c: [node.c[0], node.c[1], inlines(node.c[2])] }
        case 'LineBlock': return { t: node.t, c: node.c.map(inlines) }
        case 'BlockQuote': return { t: node.t, c: walk(node.c) }
        case 'BulletList': return { t: node.t, c: node.c.map(walk) }
        case 'OrderedList': return { t: node.t, c: [node.c[0], node.c[1].map(walk)] }
        case 'DefinitionList': return { t: node.t, c: node.c.map(([term, definitions]: [Node[], Node[][]]) => [inlines(term), definitions.map(walk)]) }
        case 'Div': return { t: node.t, c: [node.c[0], walk(node.c[1])] }
        case 'Figure': return { t: node.t, c: [node.c[0], caption(node.c[1]), walk(node.c[2])] }
        case 'Table': {
          const [attr, title, columns, head, bodies, foot] = node.c
          return { t: node.t, c: [attr, caption(title), columns, [head[0], head[1].map(row)],
            bodies.map(([a, n, heads, rows]: [Attributes, number, [Attributes, unknown[][]][], [Attributes, unknown[][]][]]) => [a, n, heads.map(row), rows.map(row)]),
            [foot[0], foot[1].map(row)]] }
        }
        default: return node
      }
    })
    return change.blocks ? change.blocks(inside) : inside
  }
  return walk(blocks)
}

/** Every node in the tree, parents first. */
export function* everyNode(value: unknown): Generator<Node> {
  if (Array.isArray(value)) for (const item of value) yield* everyNode(item)
  else if (typeof value === 'object' && value !== null && 't' in value) {
    yield value as Node
    yield* everyNode((value as Node).c)
  }
}

/** The words in some nodes, without formatting or footnotes. */
export function plainText(nodes: Node[]): string {
  return nodes.map((node): string => {
    if (WITH_INLINES.has(node.t)) return plainText(node.c)
    if (WITH_ATTRIBUTES.has(node.t)) return plainText(node.c[1])
    switch (node.t) {
      case 'Str': return node.c
      case 'Space': case 'SoftBreak': case 'LineBreak': return ' '
      case 'Quoted': case 'Cite': case 'Link': return plainText(node.c[1])
      case 'Code': case 'Math': return node.c[1]
      case 'Header': return plainText(node.c[2])
      case 'LineBlock': return node.c.map(plainText).join(' ')
      case 'BlockQuote': return plainText(node.c)
      default: return ''
    }
  }).join('')
}

export const isBlank = (nodes: Node[]) => plainText(nodes).trim() === '' && ![...everyNode(nodes)].some(({ t }) => t === 'Image' || t === 'Note')

/** Removes the first characters of some text, keeping the formatting of the rest. `keep` is for what has no characters, such as notes and the targets of links. */
export function dropStart(nodes: Node[], count: number, keep = false): Node[] {
  const [first, ...rest] = nodes
  if (!first || count <= 0) return nodes
  const length = plainText([first]).length
  if (length <= count) return [...keep && !length ? [first] : [], ...dropStart(rest, count - length, keep)]
  if (first.t === 'Str') return [text(first.c.slice(count).trimStart()), ...rest]
  if (WITH_INLINES.has(first.t)) return [{ t: first.t, c: dropStart(first.c, count, keep) }, ...rest]
  const [details, inside, ...others] = first.c // of a link, a span or code
  return [{ t: first.t, c: [details, typeof inside === 'string' ? inside.slice(count) : dropStart(inside, count, keep), ...others] }, ...rest]
}

// --- Raw HTML -------------------------------------------------------------------------------------------------------

interface Tag { name: string, closing: boolean, pairs: [string, string][] }

/** Tags that never have a closing tag. */
const EMPTY = new Set(['hr', 'br', 'img', 'wbr', 'input', 'meta', 'link'])
const FORMATTING: Record<string, string> = {
  em: 'Emph', i: 'Emph', cite: 'Emph', strong: 'Strong', b: 'Strong', u: 'Underline', ins: 'Underline', s: 'Strikeout', strike: 'Strikeout', del: 'Strikeout', sup: 'Superscript', sub: 'Subscript',
}

function readTag(html: string): Tag | undefined {
  const match = /^\s*<\s*(\/)?\s*([a-z][a-z0-9]*)\b([^>]*?)\/?>\s*$/i.exec(html)
  if (!match) return undefined
  const pairs = [...match[3]!.matchAll(/([a-z-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi)]
    .map(([, name, a, b, c]): [string, string] => [name!.toLowerCase(), unescapeHtml(a ?? b ?? c ?? '')])
  return { name: match[2]!.toLowerCase(), closing: !!match[1], pairs }
}

const unescapeHtml = (value: string) => value.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&#39;', '\'').replaceAll('&amp;', '&')

const isHtml = (node: Node) => (node.t === 'RawInline' || node.t === 'RawBlock') && /^html/.test(node.c[0])

function image(pairs: [string, string][]): Node | undefined {
  const get = (name: string) => pairs.find(([key]) => key === name)?.[1]
  const source = get('src')
  if (!source) return undefined
  const sizes = pairs.filter(([key, value]) => (key === 'width' || key === 'height') && value).map(([key, value]): [string, string] => [key, /^\d+$/.test(value) ? `${value}px` : value])
  return { t: 'Image', c: [attributes('', (get('class') ?? '').split(/\s+/).filter(Boolean), sizes), get('alt') ? [text(get('alt')!)] : [], [source, get('title') ?? '']] }
}

/**
 * Pandoc keeps HTML tags as raw text, which would make an invalid EPUB and vanish from the PDF. This turns the ones
 * people use in manuscripts into the real thing, and drops the other tags but never the words inside them.
 */
function pairTags(nodes: Node[], wrap: (tag: Tag, inside: Node[]) => Node[], single: (tag: Tag) => Node[]): Node[] {
  const open: { tag: Tag, before: Node[] }[] = []
  let current: Node[] = []
  for (const node of nodes) {
    if (node.t !== 'RawInline' && node.t !== 'RawBlock') {
      current.push(node)
      continue
    }
    const tag = isHtml(node) ? readTag(node.c[1]) : undefined
    if (!tag) continue // Comments, scripts and other formats
    if (EMPTY.has(tag.name)) current.push(...single(tag))
    else if (!tag.closing) {
      open.push({ tag, before: current })
      current = []
    } else if (open.some(({ tag: { name } }) => name === tag.name)) {
      for (;;) {
        const last = open.pop()!
        const matches = last.tag.name === tag.name
        current = [...last.before, ...matches ? wrap(last.tag, current) : current]
        if (matches) break
      }
    }
  }
  while (open.length) current = [...open.pop()!.before, ...current]
  return current
}

export const PAGE_BREAK: Node = div('page-break', [])

const alignment = ({ name, pairs }: Tag) => {
  const css = pairs.map(([key, value]) => key === 'align' ? value : key === 'style' ? /text-align:\s*(\w+)/.exec(value)?.[1] ?? '' : '').join('').toLowerCase()
  return name === 'center' || css === 'center' ? 'center' : css === 'right' ? 'right' : undefined
}

const htmlInlines = (nodes: Node[]) => nodes.some(node => node.t === 'RawInline') ? pairTags(nodes, (tag, inside) => {
  const link = tag.name === 'a' && tag.pairs.find(([key]) => key === 'href')?.[1]
  if (link) return [{ t: 'Link', c: [attributes(), inside, [link, '']] }]
  if (tag.name === 'q') return [{ t: 'Quoted', c: [{ t: 'DoubleQuote' }, inside] }]
  if (tag.name === 'span' && tag.pairs.some(([, value]) => /small-?caps/i.test(value))) return [{ t: 'SmallCaps', c: inside }]
  return FORMATTING[tag.name] ? [{ t: FORMATTING[tag.name]!, c: inside }] : inside
}, tag => {
  if (tag.name === 'br') return [{ t: 'LineBreak' }]
  const picture = tag.name === 'img' && image(tag.pairs)
  return picture ? [picture] : []
}) : nodes

const htmlBlocks = (nodes: Node[]) => nodes.some(node => node.t === 'RawBlock') ? pairTags(nodes, (tag, inside) => {
  // Text inside block tags comes out as Plain, which has no paragraph of its own
  const paragraphs = inside.map(node => node.t === 'Plain' ? { t: 'Para', c: node.c } : node)
  const aligned = alignment(tag)
  if (aligned) return [div(aligned, paragraphs)]
  return tag.name === 'blockquote' ? [{ t: 'BlockQuote', c: paragraphs }] : paragraphs
}, tag => {
  if (tag.name === 'hr') return [{ t: 'HorizontalRule' }]
  const picture = tag.name === 'img' && image(tag.pairs)
  return picture ? [{ t: 'Para', c: [picture] }] : []
}) : nodes

// --- Quotes and dashes ----------------------------------------------------------------------------------------------

type Quotes = [open: string, close: string, innerOpen: string, innerClose: string]
const ENGLISH: Quotes = ['“', '”', '‘', '’']
const QUOTES: Record<string, Quotes> = {
  fr: ['«\u202F', '\u202F»', '“', '”'], 'fr-CH': ['«\u202F', '\u202F»', '‹\u202F', '\u202F›'], de: ['„', '“', '‚', '‘'], 'de-CH': ['«', '»', '‹', '›'],
  es: ['«', '»', '“', '”'], it: ['«', '»', '“', '”'], 'pt-PT': ['«', '»', '“', '”'], pl: ['„', '”', '«', '»'], cs: ['„', '“', '‚', '‘'], sk: ['„', '“', '‚', '‘'],
  da: ['»', '«', '›', '‹'], sv: ['”', '”', '’', '’'], fi: ['”', '”', '’', '’'], no: ['«', '»', '‘', '’'], nb: ['«', '»', '‘', '’'], nn: ['«', '»', '‘', '’'],
  ru: ['«', '»', '„', '“'], uk: ['«', '»', '„', '“'], hu: ['„', '”', '»', '«'], ro: ['„', '”', '«', '»'], el: ['«', '»', '“', '”'],
}

export const quotesFor = (language: string): Quotes => QUOTES[language] ?? QUOTES[language.split('-')[0]!] ?? ENGLISH

/** Words that start with an apostrophe, which look like the start of a quote: ’til, ’em, ’90s. */
const DROPPED = /(^|[\s“(\u2014\u2013])‘(?=(?:til|till|tis|twas|twere|twill|em|cause|cos|cuz|bout|round|n|tween|neath|gainst|nother|fraid|\d\ds?)(?![\p{L}\p{N}]))/giu

/** Joins neighbouring text, and applies the dashes that a typesetter would use. */
function typeset(nodes: Node[]): Node[] {
  const joined: Node[] = []
  for (const node of nodes) {
    const last = joined.at(-1)
    const value = node.t === 'Str' ? node.c as string : node.t === 'Space' || node.t === 'SoftBreak' ? ' ' : undefined
    if (value === undefined) joined.push(node)
    else if (last?.t === 'Str') last.c += value
    else joined.push(text(value))
  }
  return joined.map(node => node.t !== 'Str' ? node : text((node.c as string)
    .replace(DROPPED, '$1’')
    // A spaced hyphen between words is a dash, and a line shouldn't start with one
    .replace(/(?<=[^\s\d]|^) (?:-|--|–) (?=\S|$)/g, '\u00A0– ')
    // "But I never-" is someone being cut off
    .replace(/(?<=\p{L})-(?=[”’](?!\p{L}))/gu, '—')
    // "Mr. Hyde" and "6 p.m." stay on one line
    .replace(/(?<=(?:^|[\s“‘(—])(?:(?:Mr|Mrs|Ms|Dr|St|M|Mme|Mlle)\.?|(?:Prof|Sgt|Lt|Capt|Col|Gen|Rev|No)\.)) (?=[\p{Lu}\d])/gu, '\u00A0')
    .replace(/(?<=\d) (?=[ap]\.?m\b)/g, '\u00A0')))
}

/** Pandoc only curls quotes in Markdown, so this does it for .docx files that have straight ones. */
function curl(blocks: Node[], quotes: Quotes): Node[] {
  const paragraph = (nodes: Node[]) => {
    let before = ' '
    const next = (value: string) => value.replace(/--+|["']/g, (mark, at: number) => {
      const previous = at ? value[at - 1]! : before
      if (mark.startsWith('-')) return '—'
      const opens = /[\s([{\u2014\u2013“‘«„-]/.test(previous) && !/^\s|^$/.test(value.slice(at + 1, at + 2) || 'x')
      return mark === '"' ? (opens ? quotes[0] : quotes[1]) : opens ? quotes[2] : quotes[3] === '’' ? '’' : /\p{L}/u.test(previous) && /^\p{L}/u.test(value.slice(at + 1)) ? '’' : quotes[3]
    })
    const visit = (list: Node[]): Node[] => list.map(node => {
      if (node.t === 'Str') {
        const curled = text(next(node.c))
        before = (node.c as string).at(-1) ?? before
        return curled
      }
      if (node.t === 'Space' || node.t === 'SoftBreak' || node.t === 'LineBreak') before = ' '
      if (WITH_INLINES.has(node.t)) return { t: node.t, c: visit(node.c) }
      if (node.t === 'Span' || node.t === 'Link') return { t: node.t, c: [node.c[0], visit(node.c[1]), ...node.c.slice(2)] }
      return node
    })
    // Dialogue that opens with a dash, as in French or Spanish
    const [first] = nodes
    const dashed = first?.t === 'Str' && /^[-–] ?$/.test(first.c) && nodes[1]?.t === 'Space' ? [text('—'), ...nodes.slice(1)] : nodes
    return visit(dashed)
  }
  const inTree = (nodes: Node[]): Node[] => nodes.map(node => {
    if (node.t === 'Para' || node.t === 'Plain') return { t: node.t, c: paragraph(node.c) }
    if (node.t === 'Header') return { t: node.t, c: [node.c[0], node.c[1], paragraph(node.c[2])] }
    if (node.t === 'BlockQuote') return { t: node.t, c: inTree(node.c) }
    if (node.t === 'Div') return { t: node.t, c: [node.c[0], inTree(node.c[1])] }
    return node
  })
  return inTree(blocks)
}

// --- Scene breaks ---------------------------------------------------------------------------------------------------

/** "***", "#", "~" or "- - -" on a line of its own. */
const isSceneBreak = (value: string) => /^[*#~•·⁂❦❧☙◆◇◊✦✧★☆]{1,15}$|^[-–—_=+]{3,}$/.test(value.replace(/[\s\u00A0\\]/g, ''))

const hasClass = (node: Node, name: string) => node.t === 'Div' && (node.c[0] as Attributes)[1].includes(name)
export const isEmptyLine = (node: Node) => hasClass(node, 'blank-line')
export const isPageBreak = (node: Node) => hasClass(node, 'page-break')
export const isBreak = (node: Node) => node.t === 'HorizontalRule' || isEmptyLine(node)
export const loneImage = (node: Node): Node | undefined => node.t === 'Para' && node.c.length === 1 && node.c[0].t === 'Image' ? node.c[0] : undefined

/** Images with a caption, from Word. They become images like any other, marked so that the caption always shows. */
const figures = (nodes: Node[]) => nodes.flatMap((node): Node[] => {
  if (node.t !== 'Figure') return [node]
  const [, [, caption], content] = node.c as [Attributes, [unknown, Node[]], Node[]]
  const words = caption.filter(({ t }) => t === 'Para' || t === 'Plain').flatMap(({ c }, i): Node[] => i ? [space, ...c] : c)
  return content.map((inside, i) => {
    const block = inside.t === 'Plain' ? { t: 'Para', c: inside.c } : inside
    const image = loneImage(block)
    if (!image || !words.length || i < content.length - 1) return block
    const [[id, classes, pairs], , target] = image.c as [Attributes, Node[], unknown]
    return { t: 'Para', c: [{ t: 'Image', c: [[id, [...classes, 'captioned'], pairs], words, target] }] }
  })
})

const BLANK_LINE = div('blank-line', [{ t: 'Para', c: [text('\u00A0')] }])

function sceneBreaks(nodes: Node[]): Node[] {
  const marked = nodes.flatMap((node): Node[] => {
    // A "#" on its own is how manuscripts mark a new scene, but Markdown takes it for a heading
    if (node.t === 'Header' && /^[#*\s]*$/.test(plainText(node.c[2])) && isBlank(node.c[2].filter(({ t }: Node) => t !== 'Str'))) return [{ t: 'HorizontalRule' }]
    if (node.t !== 'Para' && node.t !== 'Plain') return [node]
    if (isBlank(node.c)) return [BLANK_LINE]
    if (/^\s*\\(newpage|pagebreak|clearpage)\s*$/.test(plainText([node]))) return [PAGE_BREAK]
    if (isSceneBreak(plainText([node]))) return [{ t: 'HorizontalRule' }]
    // Images on a line of their own become blocks of their own
    const pictures = (node.c as Node[]).filter(({ t }) => t === 'Image')
    return pictures.length && pictures.length === (node.c as Node[]).filter(({ t, c }) => t !== 'LineBreak' && !(t === 'Str' && !c.trim())).length
      ? pictures.map(picture => ({ t: 'Para', c: [picture] }))
      : [node]
  })
  // A break needs a scene on both sides, and one break is enough
  const kept: Node[] = []
  for (const node of marked) {
    const last = kept.at(-1)
    if (isBreak(node)) {
      if (!last || last.t === 'Header') continue
      if (isBreak(last)) {
        if (node.t === 'HorizontalRule') kept[kept.length - 1] = node
        continue
      }
      if (isEmptyLine(node) && loneImage(last)) continue
    } else if (last && isEmptyLine(last) && (node.t === 'Header' || loneImage(node))) kept.pop()
    kept.push(node)
  }
  while (kept.length && isBreak(kept.at(-1)!)) kept.pop()
  return kept
}

/**
 * Word files often separate scenes with an empty paragraph. If they're rare they mean something; if they're everywhere
 * they're just how the author spaces paragraphs.
 */
function wordBlankLines(nodes: Node[]): Node[] {
  const blank = nodes.filter(node => node.t === 'Para' && isBlank(node.c)).length
  const written = nodes.filter(node => node.t === 'Para').length - blank
  return blank > written * 0.25 ? nodes.filter(node => !(node.t === 'Para' && isBlank(node.c))) : nodes
}

const ATTRIBUTES_AT: Record<string, number> = { Header: 1, Span: 0, Div: 0, Link: 0, Image: 0, Code: 0, CodeBlock: 0, Figure: 0, Table: 0 }

/** Keeps only the attributes that a book has a use for. Others, such as onclick, would make the EPUB invalid. */
function tidyAttributes(nodes: Node[]): Node[] {
  for (const { t, c } of everyNode(nodes)) {
    const at = ATTRIBUTES_AT[t]
    if (at === undefined) continue
    const [id, classes, pairs] = c[at] as Attributes
    c[at] = attributes(id, classes, pairs.filter(([key]) => ['width', 'height', 'lang', 'dir'].includes(key)))
  }
  return nodes
}

export interface CleanOptions { language: string, smart: boolean, word: boolean }

export function clean(blocks: Node[], { language, smart, word }: CleanOptions): Node[] {
  const [open, close, innerOpen, innerClose] = quotesFor(language)
  const spread = (nodes: Node[]) => nodes.flatMap((node): Node[] => {
    if (node.t !== 'Quoted') return [node]
    const double = node.c[0].t === 'DoubleQuote'
    return [text(double ? open : innerOpen), ...node.c[1], text(double ? close : innerClose)]
  })
  const start = word ? wordBlankLines(smart ? curl(blocks, quotesFor(language)) : blocks) : blocks
  return tidyAttributes(rebuild(start, {
    inlines: nodes => smart ? typeset(spread(htmlInlines(nodes))) : join(spread(htmlInlines(nodes))),
    blocks: nodes => sceneBreaks(figures(htmlBlocks(nodes))),
  }))
}

function join(nodes: Node[]): Node[] {
  const joined: Node[] = []
  for (const node of nodes) {
    const value = node.t === 'Str' ? node.c as string : node.t === 'Space' || node.t === 'SoftBreak' ? ' ' : undefined
    if (value === undefined) joined.push(node)
    else if (joined.at(-1)?.t === 'Str') joined.at(-1)!.c += value
    else joined.push(text(value))
  }
  return joined
}
