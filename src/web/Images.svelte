<script lang="ts">
  import { baseName, findCover, isIgnored, isImage } from '../core/files.ts'
  import { PLACEMENTS, type Placement } from '../core/settings.ts'
  import { studio } from './studio.svelte.ts'

  const id = $props.id()
  const files = $derived([...studio.files?.keys() ?? []].filter(path => isImage(path) && !isIgnored(path)))
  /** Before the book has been read, this is a good guess. */
  const cover = $derived(studio.overview ? studio.overview.settings.cover : studio.settings.cover === 'none' ? '' : studio.settings.cover || findCover(files, new Set()))
  /** Images that are left out aren't in the book any more, but have to be here to put them back. */
  const placed = $derived.by(() => {
    const found = new Map(studio.overview?.images.map(({ path, placement }) => [path, placement]))
    for (const [path, placement] of Object.entries(studio.open?.book.images ?? {})) if (found.has(path) || placement === 'leave out') found.set(path, placement)
    return [...found].filter(([path]) => path !== cover)
  })
  const LABELS: Record<Placement, string> = {
    'in the text': 'In the text', 'text area': 'A page, inside the margins', 'full page': 'A page, to the edges',
    'double page': 'Two pages, to the edges', 'leave out': 'Leave it out',
  }

  /** Shows an image, wherever it came from. */
  const show = (path: string) => (img: HTMLImageElement) => {
    let url = ''
    let gone = false
    void studio.picture(path).then(bytes => {
      if (!bytes || gone) return
      url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: /\.svg$/i.test(path) ? 'image/svg+xml' : '' }))
      img.src = url
    })
    return () => {
      gone = true
      URL.revokeObjectURL(url)
    }
  }
</script>

<div class="image">
  {#if cover}<img alt="The cover" {@attach show(cover)}>{:else}<span class="none">No cover</span>{/if}
  <div>
    <label for={id}>Cover</label>
    <select {id} value={cover || 'none'} onchange={event => studio.set('cover', event.currentTarget.value)}>
      <option value="none">None</option>
      {#each files as path (path)}<option value={path}>{path}</option>{/each}
    </select>
    {#if !files.length}<p class="quiet">Add an image to your book's folder, and drop the folder again. You can also drop just the image here.</p>{/if}
  </div>
</div>

{#each placed as [path, placement] (path)}
  <div class="image">
    <img alt="" {@attach show(path)}>
    <div>
      <label for="{id}{path}">{baseName(path)}</label>
      <select id="{id}{path}" value={placement} onchange={event => studio.place(path, event.currentTarget.value as Placement)}>
        {#each PLACEMENTS as option (option)}<option value={option}>{LABELS[option]}</option>{/each}
      </select>
    </div>
  </div>
{/each}

<style>
  .image {
    align-items: center;
    display: grid;
    gap: 0.9em;
    grid-template-columns: 3.6em 1fr;
    margin-bottom: 1em;
  }

  img, .none {
    background: var(--off-white);
    border: 1px solid var(--line);
    height: 5em;
    object-fit: contain;
    width: 3.6em;
  }

  .none {
    align-content: center;
    color: var(--quiet);
    font-size: 0.8em;
    height: 6.25em;
    text-align: center;
    width: 4.5em;
  }

  label {
    display: block;
    margin-bottom: 0.2em;
    overflow-wrap: anywhere;
  }

  p {
    font-size: 0.88em;
    margin-top: 0.3em;
  }
</style>
