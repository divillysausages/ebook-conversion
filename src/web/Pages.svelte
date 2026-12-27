<script module lang="ts">
  import { getDocument, PDFWorker, type PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
  import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'
  import { NO_DOWNLOAD } from './engines.ts'
  import { studio, type Made } from './studio.svelte.ts'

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
  // Shows the pages of the finished PDF, two at a time if there's room, the way they face each other in print
  import { untrack } from 'svelte'

  interface Sheet { number: number, canvas: HTMLCanvasElement, width: number, height: number }

  const { made }: { made: Made } = $props()
  let width = $state(0)
  let height = $state(0)
  let doc = $state.raw<{ pdf: PDFDocumentProxy, made: Made }>()
  // Not at the cover, as that's the one page that settings don't change
  let page = $state(untrack(() => made.start))
  let outline = $state.raw<{ title: string, page: number }[]>([])
  let shown = $state.raw<{ made: Made, sheets: (Sheet | undefined)[] }>()
  let stage: HTMLElement

  const total = $derived(doc?.pdf.numPages ?? 0)
  const size = $derived((doc?.made ?? made).shape)
  const two = $derived(width > 560 && width / height > size.width / size.height * 1.5)
  /** Odd pages are on the right, as in a real book. */
  const numbers = $derived((two ? [page - page % 2, page - page % 2 + 1] : [page]).map(n => n >= 1 && n <= total ? n : undefined))
  const scale = $derived(Math.min(width / (size.width * (two ? 2 : 1)), height / size.height))
  const visible = $derived(numbers.filter(n => n !== undefined))

  $effect(() => {
    const next = made
    const task = getDocument({ data: next.bytes.slice(), worker: pdfWorker() })
    let cancelled = false
    void task.promise.then(async pdf => {
      const entries = await readOutline(pdf)
      if (cancelled) return void task.destroy()
      const old = untrack(() => doc)
      outline = entries
      page = Math.min(untrack(() => page), pdf.numPages)
      doc = { pdf, made: next }
      void old?.pdf.loadingTask.destroy()
    }).catch(() => cancelled || studio.drew(next))
    return () => cancelled = true
  })

  $effect(() => {
    if (!doc) return
    const [{ pdf, made }, wanted, zoom] = [doc, numbers, scale]
    // On a phone the settings may be on screen instead, so there's nothing to wait for
    if (!(zoom > 0)) return untrack(() => studio.drew(made))
    let cancelled = false
    // Drawn out of sight and then swapped, so the pages don't flicker
    void Promise.all(wanted.map(async (number): Promise<Sheet | undefined> => {
      if (!number) return undefined
      const pdfPage = await pdf.getPage(number)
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

  $effect(() => () => void doc?.pdf.loadingTask.destroy())

  async function readOutline(next: PDFDocumentProxy) {
    const entries: { title: string, page: number }[] = []
    type Item = NonNullable<Awaited<ReturnType<PDFDocumentProxy['getOutline']>>>[number]
    const visit = async (items: Item[], depth: number) => {
      for (const { title, dest, items: inside } of items) {
        const target = typeof dest === 'string' ? await next.getDestination(dest) : dest
        if (target) entries.push({ title: '\u2003'.repeat(depth) + title, page: await next.getPageIndex(target[0]) + 1 })
        await visit(inside, depth + 1)
      }
    }
    await visit(await next.getOutline() ?? [], 0)
    return entries
  }

  /** What's on screen, at its size there. The cover can have another shape than the pages, and has no margins. */
  const sheets = $derived(shown?.sheets.map(sheet => {
    const { width, height: tall } = sheet ?? size
    const zoom = Math.min(scale, height / tall)
    return { sheet, width: width * zoom, height: tall * zoom, guides: sheet && studio.guides && !(shown!.made.cover && sheet.number === 1) ? guides(sheet, shown!.made.shape) : undefined }
  }))

  /** The edges of the text, and the lines it stands on. Odd pages have the inside margin on their left. */
  function guides({ number, width, height }: Sheet, { inside, outside, top, bottom, lines, step, lastBaseline }: Made['shape']) {
    const [left, right] = number % 2 ? [inside, width - outside] : [outside, width - inside]
    return {
      margins: `M${left} ${top}H${right}V${height - bottom}H${left}Z`,
      lines: Array.from({ length: lines }, (_, i) => `M0 ${lastBaseline - i * step}H${width}`).join(''),
    }
  }

  const turn = (by: 1 | -1) => page = Math.max(1, Math.min(total, two ? page - page % 2 + (by > 0 ? 2 : -1) : page + by))

  let touched = 0
</script>

<svelte:window onkeydown={event => {
  if (event.target !== document.body && !stage.contains(event.target as Node)) return
  if (event.key === 'ArrowRight' || event.key === 'PageDown') turn(1)
  else if (event.key === 'ArrowLeft' || event.key === 'PageUp') turn(-1)
}} />

<div class="viewer">
  <!-- Swiping is a shortcut for the buttons below -->
  <div class="stage" bind:this={stage} role="presentation" bind:clientWidth={width} bind:clientHeight={height} onpointerdown={event => touched = event.clientX} onpointerup={event => {
    const by = event.clientX - touched
    if (event.pointerType !== 'mouse' && Math.abs(by) > 40) turn(by < 0 ? 1 : -1)
  }}>
    {#if sheets}
      <div class={['spread', { outdated: studio.outdated }]} role="img" aria-label="{visible.length > 1 ? 'Pages' : 'Page'} {visible.join(' and ')}">
        {#each sheets as { sheet, width, height, guides }, i}
          <div class={['page', { blank: !sheet }, sheets.length > 1 && (i ? 'right' : 'left')]} style:width="{width}px" style:height="{height}px">
            <div class="paper" {@attach node => node.replaceChildren(...sheet ? [sheet.canvas] : [])}></div>
            {#if guides}<svg viewBox="0 0 {sheet!.width} {sheet!.height}" aria-hidden="true"><path class="lines" d={guides.lines} /><path class="margins" d={guides.margins} /></svg>{/if}
          </div>
        {/each}
      </div>
    {/if}
  </div>

  {#if total}<div class="bar">
    <button onclick={() => turn(-1)} disabled={visible[0] === 1} aria-label="Previous page">&#8249;</button>
    <button onclick={() => turn(1)} disabled={visible.at(-1) === total} aria-label="Next page">&#8250;</button>
    <span>{visible.join('–')} of {total}</span>
    <input type="range" min="1" max={total} bind:value={page} aria-label="Go to page">
    {#if outline.length}
      <select value="" onchange={event => {
        page = Number(event.currentTarget.value)
        event.currentTarget.value = ''
      }} aria-label="Go to">
        <option value="" disabled>Go to</option>
        {#each outline as { title, page: to }, i (i)}<option value={to}>{title}</option>{/each}
      </select>
    {/if}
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

  .stage {
    flex: 1;
    margin: 1.4rem 1.4rem 0.6rem;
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

  .page {
    background: #ffffff;
    box-shadow: 0 2px 10px rgb(0 0 0 / 22%);
    flex: none;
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
