<script lang="ts">
  import { LOOKS, SETTINGS, type SettingKey } from '../core/settings.ts'
  import { studio } from './studio.svelte.ts'

  const names = Object.fromEntries(SETTINGS.find(({ key }) => key === 'look')!.options!)
  /** Everything the author changed that isn't about this book in particular. */
  const changes = $derived(Object.keys(studio.open?.book.settings ?? {}).filter(key => key !== 'look' && SETTINGS.find(setting => setting.key === key)?.group !== 'Book') as SettingKey[])
  const lines = (from: number, step: number, left = 9) => Array.from({ length: Math.floor((66 - from) / step) }, (_, i) => ({ y: from + i * step, x: left, width: 48 - left - (i % 4 === 3 ? 14 : 0) }))
</script>

<div class="looks" role="radiogroup" aria-label="Look">
  {#each Object.entries(LOOKS) as [look, { summary }] (look)}
    <label class={{ chosen: studio.settings.look === look }}>
      <input class="hidden" type="radio" name="look" value={look} checked={studio.settings.look === look} onchange={() => studio.set('look', look)}>
      <svg viewBox="0 0 48 72" aria-hidden="true">
        {#if look === 'standard'}
          <path class="ink" d="M14 13h20v2H14zM10 18h28v4.500H10zM9 31h5v7.500H9z" />
          {#each lines(31.5, 3.2) as { x, y, width }, i}<path class="text" d="M{i < 3 ? x + 7 : x} {y}h{i < 3 ? width - 16 : width - 9}" />{/each}
        {:else if look === 'classic'}
          <path class="ink" d="M20 13h8v1.200h-8zM13 18h22v2.600H13zM9 30h6v8.500H9z" />
          {#each lines(30.8, 2.7) as { x, y, width }, i}<path class="text thin" d="M{i < 3 ? x + 8 : x} {y}h{i < 3 ? width - 17 : width - 9}" />{/each}
        {:else if look === 'modern'}
          <path class="ink" d="M9 10h3.500v10H9zM9 24h22v3.500H9z" />
          {#each lines(36, 3) as { x, y, width }}<path class="text" d="M{x} {y}h{width - 9}" />{/each}
        {:else}
          <path class="ink" d="M12 10h24v2.500H12zM9 15.500h30v5.500H9z" />
          {#each lines(29, 5.4, 7) as { x, y, width }}<path class="text thick" d="M{x} {y}h{width - 7}" />{/each}
        {/if}
      </svg>
      <span><strong>{names[look]}</strong> {summary}</span>
    </label>
  {/each}
</div>
{#if changes.length}
  <p>You've changed {changes.length === 1 ? 'one setting' : `${changes.length} settings`} from the look as it comes. <button class="plain" onclick={() => studio.resetLook(changes)}>Undo {changes.length === 1 ? 'it' : 'them all'}</button></p>
{/if}

<style>
  .looks {
    display: grid;
    gap: 0.7em;
    grid-template-columns: 1fr 1fr;
  }

  label {
    border: 1px solid var(--line);
    border-radius: 8px;
    cursor: pointer;
    display: flex;
    flex-direction: column;
    font-size: 0.86em;
    gap: 0.7em;
    line-height: 1.35;
    padding: 0.8em;
  }

  label:hover {
    border-color: var(--pink);
  }

  label.chosen {
    background: var(--pink-pale);
    border-color: var(--pink);
    box-shadow: inset 0 0 0 1px var(--pink);
  }

  label:focus-within {
    outline: 3px solid #6b9cff;
    outline-offset: 2px;
  }

  strong {
    display: block;
    font-size: 1.12em;
  }

  svg {
    align-self: center;
    background: #ffffff;
    box-shadow: 0 1px 4px rgb(0 0 0 / 25%);
    width: 4.6rem;
  }

  .ink {
    fill: #3a3733;
  }

  .text {
    stroke: #a5a09a;
    stroke-width: 1.1;
  }

  .thin {
    stroke-width: 0.8;
  }

  .thick {
    stroke-width: 2;
  }

  p {
    font-size: 0.9em;
    margin-top: 0.9em;
  }
</style>
