<script lang="ts">
  // One setting from the table in settings.ts
  import { complete, hint, readValue, type Setting } from '../core/settings.ts'
  import { studio } from './studio.svelte.ts'
  import Text from './Text.svelte'

  const { setting, options = setting.options ?? [] }: { setting: Setting, options?: [value: string, label: string][] } = $props()
  const id = $props.id()
  const { key, type, label, group } = $derived(setting)
  /** What a font is when it's left empty is in the list here. */
  const help = $derived(type === 'font' && !setting.default ? undefined : setting.help)
  const chosen = $derived(studio.open?.book.settings[key])
  const usual = $derived(complete({ look: studio.settings.look })[key])
  const value = $derived(studio.settings[key])
  const off = $derived(!(setting.applies?.(studio.settings) ?? true))
  /** These accept other values than the ones in the list. */
  const open = $derived(options.length > 0 && (type !== 'choice' || key === 'page-size') && type !== 'font' && type !== 'image')
  const listed = $derived(options.some(([option]) => option === value))
  let other = $state(false)
  let wrong = $state('')

  function enter(raw: string) {
    const read = raw === '' ? undefined : readValue(setting, raw)
    wrong = read === undefined && raw !== '' ? hint(setting).trim() : ''
    if (!wrong) studio.set(key, read)
  }

  function pick(picked: string) {
    other = picked === '\0'
    if (!other) enter(picked)
  }
</script>

{#if type === 'toggle'}
  <div class={['field', { half: setting.half, off }]}>
    <label class="toggle">
      <input type="checkbox" disabled={off} checked={value as boolean} onchange={event => studio.set(key, event.currentTarget.checked)} aria-describedby={help && `${id}-help`}>
      {label}
    </label>
    {#if help}<p class="help" id="{id}-help">{help}</p>{/if}
  </div>
{:else}
  <div class={['field', { half: setting.half, off }]}>
    <div class="top">
      <label for={id}>{label}</label>
      {#if chosen !== undefined && group !== 'Book' && !off}
        <button class="plain" onclick={() => {
          other = false
          enter('')
        }} aria-label="{label}: go back to {usual || 'the usual'}">Reset</button>
      {/if}
    </div>
    {#if type === 'long'}
      <textarea {id} rows="4" value={String(value)} oninput={event => enter(event.currentTarget.value)} aria-describedby={help && `${id}-help`}></textarea>
    {:else if options.length}
      <select {id} disabled={off} value={other || !listed ? '\0' : value} onchange={event => pick(event.currentTarget.value)} aria-describedby={help && `${id}-help`}>
        {#each options as [option, name] (option)}<option value={option}>{name}</option>{/each}
        {#if open || !listed}<option value={'\0'}>Something else</option>{/if}
      </select>
      {#if open && (other || !listed)}
        <div class="other"><Text value={listed ? '' : String(value)} {enter} whole keep={!!wrong} aria-label="{label}: something else" aria-invalid={!!wrong} /></div>
      {/if}
    {:else}
      <div class={{ short: type !== 'text' }}>
        <Text {id} disabled={off} value={String(value)} {enter} whole={type !== 'text'} keep={!!wrong} {...type === 'number' ? { type, min: setting.min, max: setting.max, step: setting.step } : {}} aria-describedby={help && `${id}-help`} aria-invalid={!!wrong} />
      </div>
    {/if}
    {#if wrong}<p class="wrong" role="alert">{wrong}</p>{/if}
    {#if help}<p class="help" id="{id}-help">{help}</p>{/if}
  </div>
{/if}

<style>
  .field {
    grid-column: 1 / -1;
    margin-bottom: 1.1em;
  }

  .half {
    grid-column: auto;
  }

  .off {
    opacity: 0.5;
  }

  .top {
    align-items: baseline;
    display: flex;
    gap: 1em;
    justify-content: space-between;
    margin-bottom: 0.25em;
  }

  .top button {
    font-size: 0.85em;
  }

  .other {
    margin-top: 0.4em;
  }

  .short {
    max-width: 8em;
  }

  .toggle {
    align-items: baseline;
    cursor: pointer;
    display: flex;
    gap: 0.6em;
  }

  .toggle input {
    flex: none;
    height: 1.05em;
    margin: 0;
    position: relative;
    top: 0.15em;
    width: 1.05em;
  }

  .help {
    color: var(--quiet);
    font-size: 0.88em;
    line-height: 1.4;
    margin-top: 0.25em;
  }

  .wrong {
    color: #a30000;
    font-size: 0.9em;
    margin-top: 0.25em;
  }

  .field :global([aria-invalid='true']) {
    border-color: #a30000 !important;
  }
</style>
