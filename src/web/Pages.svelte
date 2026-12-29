<script module lang="ts">
  import { getDocument, PDFWorker, type PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
  import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'
  import { NO_DOWNLOAD } from './engines.ts'
  import { studio, type Made, type View } from './studio.svelte.ts'

  let shared: PDFWorker | undefined

  /** The same one for every change. PDF.js would download it again each time, which fails without a connection. */
  function pdfWorker(): PDFWorker {
    if (shared) return shared
    const port = new Worker(workerUrl, { type: 'module' })
    port.addEventListener('error', () => {
      shared = undefined
      studio.error = NO_DOWNLOAD
    })
    return shared = PDFWorker.create({ port })
  }
</script>

<script lang="ts">
  // Shows the finished pages, two at a time if there's room, the way they face each other in print
  import { untrack } from 'svelte'

  /** The whole cover for print has number 0. */
  interface Sheet { number: number, canvas: HTMLCanvasElement, width: number, height: number }

  const VIEWS = { screens: 'For screens', print: 'For print' }

  const { made }: { made: Made } = $props()
  let width = $state(0)
  let height = $state(0)
  let doc = $state.raw<{ made: Made, pdf: PDFDocumentProxy, wrap?: PDFDocumentProxy }>()
  // Not at the cover, as that's the one page that settings don't change
  let page = $state(untrack(() => made.start))
  let shown = $state.raw<{ made: Made, sheets: (Sheet | undefined)[] }>()
  let stage: HTMLElement

  const total = $derived(doc?.pdf.numPages ?? 0)
  const first = $derived(doc?.wrap ? 0 : 1)
  /** The size of a page, with what's around it for the printer. */
  const paper = $derived.by(() => {
    const { width, height, slug, spineSlug } = (doc?.made ?? made).shape
    return { width: width + slug + spineSlug, height: height + 2 * slug }
  })
  const two = $derived(width > 560 && width / height > paper.width / paper.height * 1.5)
  /** Odd pages are on the right, as in a real book. */
  const numbers = $derived(page < 1 ? [0] : (two ? [page - page % 2, page - page % 2 + 1] : [page]).map(n => n >= 1 && n <= total ? n : undefined))
  const visible = $derived(numbers.filter(n => n !== undefined))
  /** How large a point is on screen, with this many sheets next to each other. */
  const zoomFor = (sheet: { width: number, height: number }, across: number) => Math.min(width / sheet.width / across, height / sheet.height)
  const scale = $derived(page < 1 && doc?.wrap ? zoomFor(doc.made.wrap!.shape, 1) : zoomFor(paper, two ? 2 : 1))
  const outline = $derived(!doc ? [] : [...doc.wrap || doc.made.cover ? [{ title: 'Cover', page: first, inside: false }] : [], ...doc.made.outline])

  $effect(() => {
    const next = made
    const tasks = [next.bytes, ...next.wrap ? [next.wrap.bytes] : []].map(bytes => getDocument({ data: bytes.slice(), worker: pdfWorker() }))
    let cancelled = false
    void Promise.all(tasks.map(({ promise }) => promise)).then(([pdf, wrap]) => {
      if (cancelled) return close(pdf, wrap)
      const old = untrack(() => doc)
      page = Math.max(wrap ? 0 : 1, Math.min(untrack(() => samePlace(next)), pdf!.numPages))
      doc = { made: next, pdf: pdf!, wrap }
      close(old?.pdf, old?.wrap)
    }).catch(() => cancelled || studio.drew(next))
    return () => cancelled = true
  })

  const close = (...documents: (PDFDocumentProxy | undefined)[]) => documents.forEach(document => void document?.loadingTask.destroy())
  $effect(() => () => close(doc?.pdf, doc?.wrap))

  /** The other view starts with other pages. Whoever hasn't turned a page yet sees the cover for print first. */
  function samePlace(next: Made): number {
    if (!doc || doc.made.view === next.view) return page
    if (page === first || (next.wrap && page === doc.made.start)) return 0
    return page - doc.made.start + next.start
  }

  $effect(() => {
    if (!doc) return
    const [{ made, pdf, wrap }, wanted, zoom] = [doc, numbers, scale]
    // On a phone the settings may be on screen instead, so there's nothing to wait for
    if (!(zoom > 0)) return untrack(() => studio.drew(made))
    let cancelled = false
    // Drawn out of sight and then swapped, so the pages don't flicker
    void Promise.all(wanted.map(async (number): Promise<Sheet | undefined> => {
      if (number === undefined) return undefined
      const pdfPage = await (number ? pdf.getPage(number) : wrap!.getPage(1))
      const { width, height } = pdfPage.getViewport({ scale: 1 })
      // At least double size: letters are placed on whole pixels, which would look uneven on an ordinary screen
      const viewport = pdfPage.getViewport({ scale: zoom * Math.max(2, Math.min(3, devicePixelRatio)) })
      const canvas = Object.assign(document.createElement('canvas'), { width: Math.floor(viewport.width), height: Math.floor(viewport.height) })
      await pdfPage.render({ canvas, viewport }).promise
      return { number, canvas, width, height }
    })).then(sheets => {
      if (cancelled) return
      shown = { made, sheets }
      studio.drew(made)
    }, () => cancelled || studio.drew(made)) // The document was replaced meanwhile
    return () => cancelled = true
  })

  /** What's on screen, at its size there. */
  const sheets = $derived(shown?.sheets.map(sheet => {
    const size = sheet ?? paper
    const zoom = zoomFor(size, shown!.sheets.length)
    return { sheet, width: size.width * zoom, height: size.height * zoom, over: sheet && drawOver(sheet, shown!.made) }
  }))

  /** What goes over a page: what the printer cuts off, and the margins and lines if they're wanted. Odd pages have the spine on their left. */
  function drawOver({ number, width, height }: Sheet, { shape, wrap, cover }: Made) {
    const { cut } = number ? shape : wrap!.shape
    const edges = [number ? shape.spineSlug : cut, cut]
    const [left, right] = number % 2 || !number ? edges : edges.reverse()
    // Drawn a little larger than the page, so that no line of white is left where its edge is between two pixels
    const outside = cut ? `M-9 -9H${width + 9}V${height + 9}H-9ZM${left} ${cut}H${width - right!}V${height - cut}H${left}Z` : ''
    if (!studio.guides || (cover && number === 1)) return outside ? { outside } : undefined
    if (!number) return { outside, folds: wrap!.shape.folds.map(x => `M${x} ${cut}V${height - cut}`).join(''), barcode: wrap!.shape.barcode }
    const { inside, top, bottom, lines, step, lastBaseline } = shape
    const [from, to] = number % 2 ? [inside, width - shape.outside] : [shape.outside, width - inside]
    return {
      outside, margins: `M${from} ${top}H${to}V${height - bottom}H${from}Z`,
      lines: Array.from({ length: lines }, (_, i) => `M${left} ${lastBaseline - i * step}H${width - right!}`).join(''),
    }
  }

  const turn = (by: 1 | -1) => page = Math.max(first, Math.min(total, two && page > 0 ? page - page % 2 + (by > 0 ? 2 : -1) : page + by))

  let touched = 0
</script>

<svelte:window onkeydown={event => {
  if (event.target !== document.body && !stage.contains(event.target as Node)) return
  if (event.key === 'ArrowRight' || event.key === 'PageDown') turn(1)
  else if (event.key === 'ArrowLeft' || event.key === 'PageUp') turn(-1)
}} />

<div class="viewer">
  <div class="views">
    <div role="radiogroup" aria-labelledby="show">
      <span id="show">Show:</span>
      {#each Object.entries(VIEWS) as [view, label] (view)}<label><input type="radio" name="view" checked={studio.view === view} onchange={() => studio.look(view as View)}> {label}</label>{/each}
    </div>
    {#if sheets?.some(({ over }) => over?.outside)}<span class="legend"><svg viewBox="0 0 10 10" aria-hidden="true"><path class="outside" d="M0 0H10V10H0Z" /></svg> Cut off by the printer</span>{/if}
  </div>

  <!-- Swiping is a shortcut for the buttons below -->
  <div class="stage" bind:this={stage} role="presentation" bind:clientWidth={width} bind:clientHeight={height} onpointerdown={event => touched = event.clientX} onpointerup={event => {
    const by = event.clientX - touched
    if (event.pointerType !== 'mouse' && Math.abs(by) > 40) turn(by < 0 ? 1 : -1)
  }}>
    {#if sheets}
      <div class={['spread', { outdated: studio.outdated, quick: studio.quick }]} role="img" aria-label={page < 1 ? 'The back, the spine and the front of the cover' : `${visible.length > 1 ? 'Pages' : 'Page'} ${visible.join(' and ')}`}>
        {#each sheets as { sheet, width, height, over }, i}
          <div class={['page', { blank: !sheet }, sheets.length > 1 && (i ? 'right' : 'left')]} style:width="{width}px" style:height="{height}px">
            <div class="paper" {@attach node => node.replaceChildren(...sheet ? [sheet.canvas] : [])}></div>
            {#if over}
              <svg viewBox="0 0 {sheet!.width} {sheet!.height}" aria-hidden="true">
                {#if over.outside}<path class="outside" d={over.outside} />{/if}
                {#if over.margins}<path class="lines" d={over.lines} /><path class="margins" d={over.margins} />{/if}
                {#if over.barcode}
                  <path class="folds" d={over.folds} />
                  {#if !over.barcode.filled}
                    <rect class="barcode" x={over.barcode.x} y={over.barcode.y} width={over.barcode.width} height={over.barcode.height} />
                    <text x={over.barcode.x + over.barcode.width / 2} y={over.barcode.y + over.barcode.height / 2}>Barcode</text>
                  {/if}
                {/if}
              </svg>
            {/if}
          </div>
        {/each}
      </div>
    {/if}
  </div>

  {#if total}<div class="bar">
    <button onclick={() => turn(-1)} disabled={visible[0] === first} aria-label="Previous page">&#8249;</button>
    <button onclick={() => turn(1)} disabled={visible.at(-1) === total} aria-label="Next page">&#8250;</button>
    <span>{page < 1 ? `Cover, then 1–${total}` : `${visible.join('–')} of ${total}`}</span>
    <input type="range" min={first} max={total} bind:value={page} aria-label="Go to page">
    <select value="" onchange={event => {
      page = Number(event.currentTarget.value)
      event.currentTarget.value = ''
    }} aria-label="Go to">
      <option value="" disabled>Go to</option>
      {#each outline as { title, page: to, inside }, i (i)}<option value={to}>{inside ? '\u2003' : ''}{title}</option>{/each}
    </select>
    <label title="Only here: they're never in the files you download"><input type="checkbox" checked={studio.guides} onchange={event => studio.showGuides(event.currentTarget.checked)}> Margins and lines</label>
  </div>{/if}
</div>

<style>
  .viewer {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
  }

  .views {
    align-items: center;
    display: flex;
    flex-wrap: wrap;
    gap: 0.2em 1.6em;
    justify-content: center;
    padding: 0.9rem 1rem 0;
  }

  .views > div {
    display: flex;
    gap: 1em;
  }

  .views label {
    cursor: pointer;
  }

  .legend {
    align-items: center;
    display: flex;
    gap: 0.45em;
  }

  .legend svg {
    border: 1px solid #a8a49e;
    height: 1em;
    overflow: hidden;
    position: static;
    width: 1em;
  }

  .stage {
    flex: 1;
    margin: 0.9rem 1.4rem 0.6rem;
    min-height: 0;
    position: relative;
    touch-action: pan-y pinch-zoom;
  }

  .spread {
    align-items: center;
    display: flex;
    inset: 0;
    justify-content: center;
    position: absolute;
  }

  .outdated {
    opacity: 0.35;
    transition: opacity 0.2s;
  }

  .outdated.quick {
    transition-delay: 0.3s;
  }

  .page {
    background: #ffffff;
    box-shadow: 0 2px 10px rgb(0 0 0 / 22%);
    flex: none;
    overflow: hidden;
    position: relative;
  }

  .page.blank {
    background: none;
    box-shadow: none;
  }

  .left:not(.blank) {
    clip-path: inset(-20px 0 -20px -20px);
  }

  .right:not(.blank) {
    clip-path: inset(-20px -20px -20px 0);
  }

  .paper, .paper :global(canvas) {
    display: block;
    height: 100%;
    width: 100%;
  }

  svg {
    fill: none;
    inset: 0;
    overflow: visible;
    position: absolute;
  }

  path {
    stroke-width: 1;
    vector-effect: non-scaling-stroke;
  }

  .lines {
    stroke: rgb(0 140 255 / 40%);
  }

  .margins {
    stroke: rgb(178 0 89 / 60%);
  }

  /* As visible on a black cover as on white paper */
  .outside {
    fill: rgb(128 122 114 / 60%);
    fill-rule: evenodd;
    stroke: none;
  }

  .folds, .barcode {
    stroke: rgb(178 0 89 / 80%);
    stroke-dasharray: 5 4;
  }

  .barcode {
    fill: rgb(255 255 255 / 60%);
    stroke-width: 1;
    vector-effect: non-scaling-stroke;
  }

  text {
    dominant-baseline: central;
    fill: #b20059;
    font-size: 11px;
    stroke: none;
    text-anchor: middle;
  }

  /* The fold */
  .left:not(.blank)::after, .right:not(.blank)::after {
    background: linear-gradient(to right, transparent, rgb(0 0 0 / 14%));
    content: '';
    inset: 0 0 0 auto;
    position: absolute;
    width: 1.1rem;
  }

  .right:not(.blank)::after {
    inset: 0 auto 0 0;
    rotate: 180deg;
  }

  .bar {
    align-items: center;
    display: flex;
    flex-wrap: wrap;
    gap: 0.6em;
    justify-content: center;
    padding: 0 1rem 0.9rem;
  }

  .bar button {
    font-size: 1.3em;
    line-height: 1;
    padding: 0.25em 0.75em 0.4em;
  }

  .bar span {
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .bar [type='range'] {
    flex: 0 1 14em;
    min-width: 0;
  }

  .bar select {
    max-width: 9em;
    width: auto;
  }

  .bar label {
    align-items: center;
    cursor: pointer;
    display: flex;
    gap: 0.4em;
    white-space: nowrap;
  }

  .bar label input {
    flex: none;
    height: 1.05em;
    margin: 0;
    width: 1.05em;
  }

  @media (max-width: 30rem) {
    .stage {
      margin: 0.8rem 0.8rem 0.5rem;
    }

    .bar [type='range'] {
      display: none;
    }
  }
</style>
