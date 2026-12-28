// What a typesetter does by hand once the text is on the pages. Typst reports where each line ended up, and this
// decides on changes too small to notice that make the pages come out right in the next layout.
import type { Mark } from './typst.ts'

/**
 * Extra space above a paragraph or around a break, and between lines (both in points) or letters (in em). Images can get
 * a height, in lines.
 */
export interface Tuning { gap?: number, leading?: number, tracking?: number, visible?: boolean, rows?: number }

export interface PageShape { size: number, step: number, lines: number, lastBaseline: number, textWidth: number, inside: number, outside: number }

/** Letter spacing to try, in em, for one line more or one line less. Readers start to notice at around 0.02. */
const TRACKING = { longer: [0.015, 0.01, 0.005], shorter: [-0.01, -0.005] }
type Change = keyof typeof TRACKING

/** A chapter shouldn't end with fewer lines than this on a page of its own. */
const FEWEST_LINES = 4

/** An image may shrink this much to stay on its page. */
const SMALLEST_IMAGE = 0.6

/** Extra space between lines stays under this share of a line. */
const MOST_LEADING = 0.09

interface Paragraph { id: string, start: number, end: number, rows: number, fill: number }

export type Pages = ReturnType<typeof createPages>

export function createPages(shape: PageShape, bottoms: string) {
  const tuning = new Map<string, Tuning>()
  /** Paragraphs that Typst should try to set in this many lines, and the least letter spacing that did it, if any. */
  const probes = new Map<string, { rows: number, trackings: number[] }>()
  const results = new Map<string, number | null>()
  /** Images that go to the top of the next page, with the text flowing on before them. */
  const floating = new Set<string>()
  /** Images on whole pages that wait for a later paragraph, or for the end of the section, so that double-page ones start on a left-hand page. */
  const moved = new Map<string, string>()
  /** Paragraphs that Typst should mark every line of, as nothing else tells how many of them are on which page. */
  const unclear = new Set<string>()
  const attempts = new Map<unknown, string[]>()
  /** Once the pages are level: where everything should be, and which changes belong to which page. */
  let expected: Map<string, number> | undefined
  const levelled = new Map<number, string[]>()

  /** Looks at the last layout and decides what to change in the next one. Call it until nothing changes. */
  function review(marks: Mark[]) {
    const ofKind = (...kinds: string[]) => marks.filter(({ kind }) => kinds.includes(kind))
    for (const { data } of ofKind('probe')) results.set(...data as [string, number | null])
    if (expected) return checkLevel()

    const ends = new Map(ofKind('to').map(mark => [mark.data, mark]))
    const whole = ofKind('from').filter(({ data }) => data !== 'drop-cap').map(from => ({ id: from.data as string, from, to: ends.get(from.data)! }))
    // A paragraph that runs over the end of a page fills that page, and goes on at the top of the next. That's not certain
    // if two lines are left, as one more may have come along to keep the last one company.
    const firstBaseline = shape.lastBaseline - (shape.lines - 1) * shape.step
    const special = new Set(ofKind('note', 'stop').map(({ page }) => page))
    const shared = new Set([...special, ...ofKind('picture').map(({ page }) => page)])
    const doubtful = whole.filter(({ id, from, to }) => from.page !== to.page && !unclear.has(id) &&
      (to.page > from.page + 1 || to.y < firstBaseline + 1.5 * shape.step || shared.has(from.page) || shared.has(to.page)))
    if (doubtful.length) return doubtful.forEach(({ id }) => unclear.add(id))
    const lines = whole.filter(({ id }) => !unclear.has(id)).flatMap(({ id, from, to }) => {
      const step = shape.step + (tuning.get(id)?.leading ?? 0)
      const between = (first: number, last: number, page: number) => Array.from({ length: Math.floor((last - first) / step + 1.05) }, (_, i): Mark => ({ ...from, kind: 'line', page, y: first + i * step }))
      const others = from.page === to.page ? between(from.y, to.y - step, to.page) : [...between(from.y, shape.lastBaseline, from.page), ...between(firstBaseline, to.y - step, to.page)]
      return [...others, { ...to, kind: 'line' }]
    })
    // Everything that takes up room on a page, from top to bottom
    const items = Map.groupBy([...lines, ...ofKind('line', 'break', 'blank', 'picture')].map(({ kind, data, page, y }) =>
      ({ kind, id: data, page, y: kind === 'line' ? y : y - 0.2 * shape.size })).sort((a, b) => a.page - b.page || a.y - b.y), ({ page }) => page)
    const missing = (page: number) => (shape.lastBaseline - (items.get(page)?.at(-1)?.y ?? shape.lastBaseline)) / shape.step
    const rowsOn = (page: number) => [...new Set(items.get(page)?.filter(({ kind }) => kind === 'line').map(({ y }) => Math.round(y * 10) / 10))]

    const paragraphs = whole.map(({ id, from, to }): Paragraph => {
      let rows = 0
      for (let page = from.page; page <= to.page; page++) rows += rowsOn(page).filter(y => (page > from.page || y > from.y - 1) && (page < to.page || y < to.y + 1)).length
      return { id, start: from.page, end: to.page, rows, fill: (to.x - (to.page % 2 ? shape.inside : shape.outside)) / shape.textWidth }
    })
    const starts = ofKind('section')
    const sections = starts.map(({ data, page }, i) => {
      // The images before a title belong to it
      const next = Math.min(...[starts[i + 1], ...ofKind('before').filter(before => before.data === starts[i + 1]?.data)].map(mark => mark?.page ?? Infinity))
      return { id: data as string, start: page, end: Math.max(page, ...[...items.keys()].filter(other => other < next)), next }
    })

    if (moveImages() || placePlates() || fixLastPages()) return
    levelPages()

    /**
     * Paragraphs that can take one line more or one line less, best first. Undefined if Typst has to try some first.
     * Where the last line ends tells which ones aren't worth trying.
     */
    function candidates(paragraphs: Paragraph[], change: Change): { id: string, tracking: number }[] | undefined {
      const likely = paragraphs.filter(({ id, rows, fill }) => rows && !tuning.has(id) && (change === 'longer' ? 1 - fill : fill) / rows < 0.06 && (change === 'longer' || rows > 1))
      const found: { id: string, tracking: number }[] = []
      let unknown = false
      for (const { id, rows } of likely) {
        const key = `${id} ${change}`
        const tracking = results.get(key)
        if (tracking === undefined) {
          probes.set(key, { rows: rows + (change === 'longer' ? 1 : -1), trackings: TRACKING[change] })
          unknown = true
        } else if (tracking !== null) found.push({ id, tracking })
      }
      return unknown ? undefined : found.sort((a, b) => Math.abs(a.tracking) - Math.abs(b.tracking))
    }

    /** Images that don't fit on their page leave a hole. The text after them can fill it. */
    function moveImages(): boolean {
      const before = floating.size + tuning.size
      for (const { start, end } of sections) {
        for (let page = start + 1; page <= end; page++) {
          const first = items.get(page)?.[0]
          if (first?.kind !== 'picture' || missing(page - 1) <= 2 || tuning.has(first.id as string)) continue
          const wanted = shape.lines - (shape.lastBaseline - first.y) / shape.step
          const room = Math.floor(missing(page - 1) + 0.05) - 1
          if (room >= wanted * SMALLEST_IMAGE) tuning.set(first.id as string, { rows: room })
          else floating.add(first.id as string)
        }
      }
      return floating.size + tuning.size > before
    }

    /** The halves of a double-page image have to face each other. */
    function placePlates(): boolean {
      const plates = [...Map.groupBy(ofKind('plate'), ({ data }) => data as string)].map(([id, halves]) => ({ id, page: halves[0]!.page, double: halves.length > 1 }))
      const ofSection = sections.map(section => ({ ...section, plates: plates.filter(({ page }) => page >= section.start && page < section.next) }))
      let changed = false
      // Without any text to carry on, the template can leave a page empty to start on the left. It keeps them in order.
      for (const { id, end, plates } of ofSection) {
        const last = plates.filter(({ page }) => page > end)
        if (!last.some(({ double }) => double)) continue
        for (const plate of last) moved.set(plate.id, id)
        changed = true
      }
      if (changed) return true // This can shift all the pages after it
      // The others wait for the next page of text. That's always further on, so it ends.
      for (const { id, end, plates } of ofSection) {
        for (const { id: plate, page, double } of plates) {
          if (!double || page % 2 === 0) continue
          moved.set(plate, paragraphs.find(({ start }) => start > page + 1 && start <= end)?.id ?? id)
          changed = true
        }
      }
      return changed
    }

    /** If a chapter ends with a line or two on a page of its own, draws it in to save the page, or lets it out. */
    function fixLastPages(): boolean {
      let waiting = false
      for (const { id, start, end } of sections) {
        const left = rowsOn(end).length
        const stub = end > start && left > 0 && left < FEWEST_LINES && items.get(end)!.every(({ kind }) => kind === 'line')
        const before = attempts.get(id)
        if (!stub) continue
        if (before) {
          // That didn't work, so it goes back to how it was
          for (const changed of before) waiting = tuning.delete(changed) || waiting
          continue
        }
        const near = paragraphs.filter(paragraph => paragraph.start >= start && paragraph.end === end - 1)
        // Two lines of a paragraph have to stay together on both pages
        const shorter = candidates(near.filter(paragraph => paragraph.start === paragraph.end || paragraph.rows > 4), 'shorter')
        const longer = candidates(near, 'longer')
        if (!shorter || !longer) {
          waiting = true
          continue
        }
        const toLose = Math.max(1, left - Math.round(missing(end - 1)))
        const toGain = FEWEST_LINES - left
        const chosen = shorter.length >= toLose ? shorter.slice(0, toLose) : longer.length >= toGain ? longer.slice(0, toGain) : []
        for (const { id, tracking } of chosen) tuning.set(id, { tracking })
        attempts.set(id, chosen.map(({ id }) => id))
        waiting ||= chosen.length > 0
      }
      return waiting
    }

    /** Pages end up short when the next lines have to stay together. This gives each its full height again. */
    function levelPages() {
      const change = (page: number, id: string, more: Tuning) => {
        tuning.set(id, { ...tuning.get(id), ...more })
        levelled.set(page, [...levelled.get(page) ?? [], id])
      }
      const short = bottoms === 'ragged' ? [] : sections.flatMap(({ start, end }) => Array.from({ length: end - start }, (_, i) => start + i))
        .filter(page => missing(page) > 0.2 && !special.has(page))
      // A paragraph that ends on the page can take another line without any effect on the other pages
      const endings = (page: number) => paragraphs.filter(({ end }) => end === page)
      const plain = short.filter(page => !edgesFor(page, missing(page)).length)
      if (plain.map(page => candidates(endings(page), 'longer')).includes(undefined)) return

      for (const page of short) {
        const onPage = items.get(page)!
        let left = missing(page)
        const fillEdges = () => {
          const edges = edgesFor(page, left)
          for (const id of edges) change(page, id, { gap: left * shape.step / edges.length })
          return edges.length > 0
        }
        if (fillEdges()) continue
        const breaks = onPage.filter(({ kind }, i) => (kind === 'break' || kind === 'blank') && i > 0 && i < onPage.length - 1)
        if (breaks.length && left < 2.1) {
          change(page, String(breaks[0]!.id), { gap: left * shape.step })
          continue
        }
        const longer = candidates(endings(page), 'longer')!.slice(0, Math.floor(left + 0.05))
        for (const { id, tracking } of longer) change(page, id, { tracking })
        left -= longer.length
        if (left < 0.05 || fillEdges() || bottoms !== 'flush') continue
        // Otherwise it takes a hair more space between the lines, and three times that between paragraphs
        const complete = paragraphs.filter(({ start, end }) => start === page && end === page)
        const beginnings = paragraphs.filter(({ start, id }) => start === page && !(onPage[0]!.kind === 'line' && id === complete[0]?.id && !paragraphs.some(({ start, end }) => start < page && end === page)))
        const share = left * shape.step / (complete.reduce((sum, { id, rows }) => sum + rows - (longer.some(other => other.id === id) ? 0 : 1), 0) + 3 * beginnings.length)
        if (share > MOST_LEADING * shape.step) continue
        for (const { id } of beginnings) change(page, id, { gap: 3 * share })
        for (const { id } of complete) change(page, id, { leading: share })
      }
      // Blank space at the top or bottom of a page doesn't look like a break between scenes
      for (const [page, onPage] of items) {
        const edges = sections.some(({ start }) => start === page) ? [onPage.at(-1)!] : [onPage[0]!, onPage.at(-1)!]
        for (const { kind, id } of edges) if (kind === 'blank') tuning.set(String(id), { ...tuning.get(String(id)), visible: true })
      }
      expected = new Map(landmarks().map(({ kind, data, page }) => [`${kind} ${data}`, page]))
    }

    /**
     * Where quotations, poems and lists begin and end, if a little more space there can fill the page. Not at the top or
     * the bottom of the page, where there's no space to add to.
     */
    function edgesFor(page: number, left: number): string[] {
      const onPage = items.get(page)!
      const edges = ofKind('edge').filter(edge => edge.page === page && edge.y > onPage[0]!.y + 1 && edge.y < onPage.at(-1)!.y)
      return left / edges.length < 1.1 ? edges.map(({ data }) => data as string) : []
    }

    function landmarks() {
      return ofKind('from', 'to', 'edge', 'break', 'blank', 'picture', 'section').filter(({ data }) => data !== 'drop-cap')
    }

    /** Levelling a page must not push anything to another page. If it did, that page goes back to how it was. */
    function checkLevel() {
      const wrong = landmarks().map(({ kind, data, page }) => Math.min(page, expected!.get(`${kind} ${data}`)!) - (expected!.get(`${kind} ${data}`) === page ? Infinity : 0)).filter(Number.isFinite)
      if (!wrong.length) return
      const from = Math.min(...wrong)
      const page = [...levelled.keys()].filter(page => page <= from).sort((a, b) => b - a)[0]
      if (page === undefined) return
      for (const id of levelled.get(page)!) tuning.delete(id)
      levelled.delete(page)
    }
  }

  return { tuning, probes, unclear, floating, moved, review }
}
