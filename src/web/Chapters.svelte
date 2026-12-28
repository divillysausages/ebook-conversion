<script lang="ts">
  import { tick } from 'svelte'
  import { CONTENTS_PAGE } from '../core/files.ts'
  import { KINDS, type ChapterEntry, type Kind } from '../core/settings.ts'
  import { studio, type ChapterRow } from './studio.svelte.ts'
  import Text from './Text.svelte'

  const { scroller }: { scroller?: HTMLElement } = $props()
  let opened = $state('')
  let list: HTMLElement
  /** While dragging, nothing moves in the list itself: rows only slide out of the way. */
  let drag = $state.raw<{ from: number, to: number, by: number, height: number }>()

  const name = ({ title, number, inside, file }: ChapterRow) => title || (number === undefined ? file : `Chapter ${number}`) || inside[0]!
  const shift = (i: number) => {
    if (!drag) return ''
    const { from, to, by, height } = drag
    if (i === from) return `translateY(${by}px)`
    return i > from && i <= to ? `translateY(${-height}px)` : i < from && i >= to ? `translateY(${height}px)` : ''
  }

  function change(i: number, edit: (entry: ChapterEntry) => void) {
    studio.arrange(entries => edit(entries[i]!))
  }

  async function move(from: number, to: number, focus = false) {
    if (to < 0 || to >= studio.rows.length || to === from) return
    studio.arrange(entries => entries.splice(to, 0, ...entries.splice(from, 1)))
    if (!focus) return
    await tick()
    list.querySelectorAll<HTMLElement>('.grip')[to]?.focus()
  }

  function grab(event: PointerEvent, from: number) {
    if (event.button) return
    event.preventDefault()
    opened = ''
    const height = (event.currentTarget as HTMLElement).closest('li')!.offsetHeight
    const start = event.clientY
    const scrolled = scroller?.scrollTop ?? 0
    let y = start
    let frame = 0
    const update = () => {
      // Near the edges, the list scrolls along
      const box = scroller?.getBoundingClientRect()
      if (box) scroller!.scrollTop += y < box.top + 50 ? -9 : y > box.bottom - 50 ? 9 : 0
      const by = y - start + (scroller?.scrollTop ?? 0) - scrolled
      drag = { from, by, height, to: Math.max(0, Math.min(studio.rows.length - 1, from + Math.round(by / height))) }
      frame = requestAnimationFrame(update)
    }
    const follow = (event: PointerEvent) => y = event.clientY
    const stop = (event: Event) => {
      cancelAnimationFrame(frame)
      removeEventListener('pointermove', follow)
      removeEventListener('pointerup', stop)
      removeEventListener('pointercancel', stop)
      const to = drag?.to ?? from
      drag = undefined
      if (event.type === 'pointerup') void move(from, to)
    }
    addEventListener('pointermove', follow)
    addEventListener('pointerup', stop)
    addEventListener('pointercancel', stop)
    update()
  }
</script>

<ol bind:this={list} class={{ dragging: drag }}>
  {#each studio.rows as row, i (row.file)}
    <li style:transform={shift(i)} class={{ held: drag?.from === i }}>
      <div class="row">
        <button class="grip" aria-label="Move {name(row)}. Drag it, or use the up and down arrow keys." onpointerdown={event => grab(event, i)} onkeydown={event => {
          if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
          event.preventDefault()
          void move(i, event.key === 'ArrowUp' ? i - 1 : i + 1, true)
        }}><svg viewBox="0 0 10 16" aria-hidden="true"><path d="M3 3h.01M7 3h.01M3 8h.01M7 8h.01M3 13h.01M7 13h.01" /></svg></button>
        <button class="name" aria-expanded={opened === row.file} onclick={() => opened = opened === row.file ? '' : row.file}>
          <span class="number">{row.number ?? ''}</span>
          <span class="title">{name(row)}</span>
          <span class="note">{row.inside.length ? `${row.inside.length} chapters` : row.kind === 'chapter' ? '' : row.kind ? KINDS[row.kind] : 'Contents page'}</span>
        </button>
      </div>
      {#if opened === row.file}
        <div class="more">
          {#if row.kind}<p class="quiet file">{row.file}</p>{/if}
          {#if !row.kind}
            {#if row.before}<p class="quiet">It's inside {studio.rows[i + 1]!.file}, before {row.before}.</p>{/if}
            <label>Title <Text value={row.title} enter={title => studio.set('contents-title', title.trim())} /></label>
          {:else if row.inside.length}
            <p class="quiet">Has these chapters: {row.inside.join(', ')}. To change their order, move them in the file itself.</p>
          {:else}
            <label>Title <Text value={row.entry.title ?? row.title} enter={title => change(i, entry => title.trim() ? entry.title = title : delete entry.title)} /></label>
            <label>This is <select value={row.kind} onchange={event => {
              const kind = event.currentTarget.value as Kind
              change(i, entry => entry.kind = kind)
            }}>{#each Object.entries(KINDS) as [kind, label] (kind)}<option value={kind}>{label}</option>{/each}</select></label>
            <label class="check"><input type="checkbox" checked={row.listed} onchange={event => {
              const { checked } = event.currentTarget
              change(i, entry => entry.contents = checked)
            }}> List it in the table of contents</label>
          {/if}
          <div class="buttons">
            <button disabled={i === 0} onclick={() => move(i, i - 1)}>Move up</button>
            <button disabled={i === studio.rows.length - 1} onclick={() => move(i, i + 1)}>Move down</button>
            <button disabled={row.kind && studio.chapters.length === 1} onclick={() => studio.leaveOut(row.file)}>Leave out</button>
          </div>
        </div>
      {/if}
    </li>
  {/each}
</ol>

{#if studio.leftOut.length}
  <p class="out">Left out of the book:</p>
  <ul>
    {#each studio.leftOut as file (file)}<li>{file === CONTENTS_PAGE ? 'The contents page' : file} <button class="plain" onclick={() => studio.putBack(file)}>Put back</button></li>{/each}
  </ul>
{/if}
{#if studio.open?.book.chapters}
  <p class="out"><button class="plain" onclick={() => studio.usualOrder()}>Go back to the order of the file names</button></p>
{/if}

<style>
  ol, ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }

  ol li {
    background: var(--paper);
    border-bottom: 1px solid var(--line);
  }

  .dragging li {
    transition: transform 0.15s;
  }

  .dragging .held {
    box-shadow: 0 3px 12px rgb(0 0 0 / 25%);
    position: relative;
    transition: none;
    z-index: 1;
  }

  .row {
    align-items: stretch;
    display: flex;
  }

  .grip {
    border: 0;
    cursor: grab;
    padding: 0 0.6em 0 0.2em;
    touch-action: none;
  }

  .grip svg {
    display: block;
    height: 1.1em;
    stroke: #8d8983;
    stroke-linecap: round;
    stroke-width: 2.4;
  }

  .name {
    align-items: baseline;
    background: none;
    border: 0;
    border-radius: 4px;
    display: flex;
    flex: 1;
    gap: 0.6em;
    min-width: 0;
    padding: 0.5em 0.2em;
    text-align: left;
  }

  .number {
    color: var(--quiet);
    flex: none;
    font-variant-numeric: tabular-nums;
    min-width: 1.4em;
    text-align: right;
  }

  .title {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .note {
    color: var(--quiet);
    flex: none;
    font-size: 0.85em;
  }

  .more {
    display: grid;
    gap: 0.7em;
    padding: 0.2em 0.2em 1em 1.6em;
  }

  .file {
    font-size: 0.88em;
    overflow-wrap: anywhere;
  }

  .check {
    display: flex;
    gap: 0.5em;
  }

  .buttons {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5em;
  }

  .out {
    margin-top: 1em;
  }

  @media (pointer: coarse) {
    .grip {
      padding: 0 1em 0 0.5em;
    }

    .name {
      padding-block: 0.75em;
    }
  }
</style>
