<script lang="ts">
  import Editor from './Editor.svelte'
  import Start from './Start.svelte'
  import { fromDrop } from './intake.ts'
  import { studio } from './studio.svelte.ts'

  let over = $state(false)
  // The browser's Back button goes back to the start page, rather than away from here
  const book = () => history.state?.book as string | undefined
  const follow = () => {
    const id = book()
    if (id !== studio.open?.id) studio.show(id ?? '')
  }
  follow()
  $effect(() => {
    const id = studio.open?.id
    if (id && id !== book()) history[book() ? 'replaceState' : 'pushState']({ book: id }, '')
  })

  const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes('Files') ?? false

  function drop(event: DragEvent) {
    if (!hasFiles(event)) return
    event.preventDefault()
    over = false
    void studio.receive(fromDrop(event.dataTransfer!))
  }
</script>

<svelte:window
  onpopstate={follow}
  ondragover={event => {
    if (!hasFiles(event)) return
    event.preventDefault()
    over = true
  }}
  ondragleave={event => {
    if (!event.relatedTarget) over = false
  }}
  ondrop={drop}
/>

{#if studio.open}
  <Editor />
{:else}
  <Start {over} />
{/if}

{#if over && studio.open}
  <div class="drop">Let go to add these files</div>
{/if}

<style>
  .drop {
    align-items: center;
    background: rgb(178 0 89 / 88%);
    color: #ffffff;
    display: flex;
    font-size: 1.8em;
    inset: 0;
    justify-content: center;
    pointer-events: none;
    position: fixed;
    z-index: 10;
  }
</style>
