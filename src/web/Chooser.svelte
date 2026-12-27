<script lang="ts">
  // The buttons that open the browser's own file picker
  import { fromInput } from './intake.ts'
  import { studio } from './studio.svelte.ts'

  const { again = false }: { again?: boolean } = $props()
  let folder = $state<HTMLInputElement>()
  let files: HTMLInputElement
  const canChooseFolders = 'webkitdirectory' in HTMLInputElement.prototype

  async function chosen(event: Event & { currentTarget: HTMLInputElement }) {
    const input = event.currentTarget
    if (!input.files?.length) return
    await studio.receive(fromInput([...input.files]))
    input.value = '' // So that choosing the same files again does something
  }
</script>

<div>
  {#if canChooseFolders}
    <button class={again ? '' : 'main'} onclick={() => folder?.click()}>Choose {again ? 'the' : 'a'} folder</button>
    <input bind:this={folder} type="file" webkitdirectory hidden onchange={chosen} aria-label="A folder with your chapters">
  {/if}
  <button class={again || canChooseFolders ? '' : 'main'} onclick={() => files.click()}>Choose files</button>
  <input bind:this={files} type="file" multiple hidden onchange={chosen} aria-label="Your chapters and images">
</div>

<style>
  div {
    display: flex;
    flex-wrap: wrap;
    gap: 0.6em;
    justify-content: center;
  }

  button {
    padding: 0.6em 1.2em;
  }
</style>
