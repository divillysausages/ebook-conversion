<script lang="ts">
  import { isIgnored, isImage } from '../core/files.ts'
  import { FAMILIES } from '../core/fonts.ts'
  import { SETTINGS, type Setting } from '../core/settings.ts'
  import Chapters from './Chapters.svelte'
  import Chooser from './Chooser.svelte'
  import { DOWNLOAD, ENGINE_BYTES, supported } from './engines.ts'
  import Field from './Field.svelte'
  import Images from './Images.svelte'
  import Looks from './Looks.svelte'
  import { studio } from './studio.svelte.ts'

  let scroller = $state<HTMLElement>()
  /** On a phone, one of the two is on screen. The pages come first, as that's where it asks for the download. */
  let view = $state<'settings' | 'pages'>('pages')

  const groups = [...Map.groupBy(SETTINGS.filter(({ group, key }) => !['Look', 'Images', 'Book'].includes(group) && key !== 'cover'), ({ group }) => group)]
  const about = SETTINGS.filter(({ group, key }) => group === 'Book' && key !== 'cover')
  /** The same setting as the one under "Your book", for whoever has to fill it in to get a barcode. */
  const number = SETTINGS.find(({ key }) => key === 'isbn')!
  const isbn: Setting = { ...number, label: 'ISBN-13 for the barcode', help: `${number.help} It has to be the ISBN of the printed book. The e-book has it too, and so does the copyright page if you didn't write one yourself.` }
  const images = $derived(SETTINGS.filter(({ group, key }) => group === 'Images' && (key !== 'image-captions' || studio.overview?.images.length)))
  const fonts = $derived([...studio.overview?.fonts ?? [], ...FAMILIES.map(({ family }) => family)])
  $effect(() => window.scrollTo(0, 0)) // The start page may have been scrolled down

  function optionsFor({ key, type, options }: Setting): [string, string][] | undefined {
    if (type === 'font') return [...key === 'font' ? [] : [['', 'Same as the text']] as [string, string][], ...fonts.map((font): [string, string] => {
      const { summary } = FAMILIES.find(({ family }) => family === font) ?? {}
      return [font, `${font}: ${summary ?? 'your own font'}`]
    })]
    // What it is without any choice comes first. It has to be written down if the folder has an image with that name.
    const usual: [string, string][] = key === 'barcode' ? options!.toReversed().map(([value, label]) => [value === 'printer' && !studio.settings[key] ? '' : value, label]) : [[studio.settings[key] ? 'none' : '', 'None: print the description']]
    if (key === 'back-cover' || key === 'barcode') return [...usual, ...[...studio.files?.keys() ?? []].filter(path => isImage(path) && !isIgnored(path)).map((path): [string, string] => [path, path])]
    return options
  }
</script>

{#snippet list(settings: Setting[])}
  {#if settings.length}
    <div class="fields">
      {#each settings as setting (setting.key)}
        <Field {setting} options={optionsFor(setting)} />
        {#if setting.key === 'barcode' && studio.settings.barcode === 'isbn'}<Field setting={isbn} />{/if}
      {/each}
    </div>
  {/if}
{/snippet}

{#snippet fields(settings: Setting[])}
  {@render list(settings.filter(({ more }) => !more))}
  {#if settings.some(({ more }) => more)}
    <details class="extra">
      <summary>More options</summary>
      {@render list(settings.filter(({ more }) => more))}
    </details>
  {/if}
{/snippet}

{#snippet downloads()}
  <span>Download</span>
  {#each [['epub', 'EPUB'], ['pdf', 'PDF'], ['print', 'PDF for print'], ['cover', 'Cover for print']] as const as [kind, label] (kind)}
    <button class="main" aria-label="Download {label}" disabled={studio.engines !== 'ready' || !(kind === 'epub' ? studio.overview : studio.pdf) || !!studio.saving} onclick={() => studio.save(kind)}>{label}</button>
  {/each}
{/snippet}

<div class="editor" data-view={view}>
  <header>
    <button class="plain back" onclick={() => history.back()}>All books</button>
    <h1>{studio.settings.title || 'Your book'}</h1>
    <div class="downloads">{@render downloads()}</div>
  </header>

  <div class="settings" bind:this={scroller}>
    {#each studio.notices as { text, action, run } (text)}
      <p class="notice" role="status">{text} {#if action}<button class="plain" onclick={run}>{action}</button>{/if}</p>
    {/each}

    <section>
      <h2>Your book</h2>
      {@render fields(about)}
    </section>

    {#if studio.files}
      <section>
        <h2>Chapters</h2>
        <Chapters {scroller} />
      </section>
      <section>
        <h2>Cover and images</h2>
        <Images />
        {@render fields(images)}
      </section>
    {/if}

    <section>
      <h2>Look</h2>
      <Looks />
    </section>

    {#each groups as [group, settings] (group)}
      <details class="group">
        <summary><h2>{group}</h2></summary>
        <div>
          {#if group === 'For print' && studio.pdf && studio.view === 'screens'}
            <p class="quiet">The pages are shown for screens now, without any of this. <button class="plain" onclick={() => {
              view = 'pages'
              studio.look('print')
            }}>Show them for print</button></p>
          {/if}
          {@render fields(settings)}
        </div>
      </details>
    {/each}

    <section>
      <h2>Keep your settings</h2>
      <p>This browser remembers the settings of this book, although Safari forgets them if you stay away for a week. To be sure you never lose them, or to use them on another device, download them as a file called book.yaml and put it in your book's folder. They're used whenever you add that folder here.</p>
      {#if studio.staleBookFile}<p class="notice">The book.yaml in your folder doesn't have your latest changes. Replace it with this one, or you'll lose them the next time you add the folder.</p>{/if}
      <button onclick={() => studio.saveBookFile()}>Download book.yaml</button>
    </section>
  </div>

  <div class="desk">
    {#if studio.error}
      <div class="card" role="alert">
        <p>{studio.error}</p>
        {#if studio.files && studio.engines === 'ready'}<button onclick={() => studio.retry()}>Try again</button>{/if}
      </div>
    {/if}
    {#if studio.skipped.length || studio.notes.length}
      <details class="card list" open>
        <summary>{studio.skipped.length ? 'Some images were skipped' : 'Good to know'}</summary>
        <ul>{#each [...studio.skipped, ...studio.notes] as line, i (i)}<li>{line}</li>{/each}</ul>
      </details>
    {/if}

    {#if studio.engines === 'checking'}
      <!-- Only for a moment -->
    {:else if !supported}
      <div class="card"><p>This browser can't run the converter. It needs Chrome or Edge 137, Firefox 131, or Safari 18.4 (iOS 18.4 on an iPhone or iPad), or anything newer.</p></div>
    {:else if !studio.files}
      <div class="card">
        <h2>Add the text again</h2>
        <p>Your settings for this book are here, but a web page can't keep access to your files. Drop the book's folder anywhere on this page, or choose it.</p>
        <Chooser again />
      </div>
    {:else if studio.engines === 'missing'}
      <div class="card">
        <h2>One download first</h2>
        <p>Two free programs turn your text into a book: Pandoc and Typst. They run in your browser, which has to download them the first time. It's {DOWNLOAD} MB, and it keeps them for the next book.</p>
        <button class="main" onclick={() => studio.download()}>Download them and make my book</button>
        <p class="quiet">Your text stays on this device. <a href="./licences.txt" target="_blank">Licences and source code</a></p>
      </div>
    {:else if studio.engines === 'downloading'}
      <div class="card">
        <h2>Downloading</h2>
        <progress max={ENGINE_BYTES} value={studio.received} aria-label="Download"></progress>
        <p class="quiet">{Math.floor(100 * studio.received / ENGINE_BYTES)}%</p>
      </div>
    {:else if studio.pdf}
      {#await import('./Pages.svelte') then { default: Pages }}
        <div class="pages"><Pages made={studio.pdf} /></div>
      {:catch}
        <!-- Nothing will be drawn, so nobody should wait for it -->
        <div class="card" role="alert" {@attach () => studio.drew(studio.pdf!)}><p>A part of this page didn't load, so it can't show your book. Reload it to try again. Your settings are safe.</p></div>
      {/await}
    {/if}
  </div>

  {#if studio.status}
    <div class={['busy', { quick: studio.quick }]} role="status">
      <span class="spinner"></span>{studio.status}
      <!-- As far as it should be by now, going by how long the last change took. It slows down if this one takes longer. -->
      {#if studio.outdated && studio.took && !studio.saving}{#key `${studio.view} ${studio.changes}`}<span class="progress" style:animation-duration="{3 * studio.took}ms"></span>{/key}{/if}
    </div>
  {/if}

  <nav aria-label="View">
    <button aria-pressed={view === 'pages'} onclick={() => view = 'pages'}>Pages</button>
    <button aria-pressed={view === 'settings'} onclick={() => view = 'settings'}>Settings</button>
  </nav>
</div>

<style>
  .editor {
    display: grid;
    grid-template: auto minmax(0, 1fr) / minmax(21rem, 27rem) minmax(0, 1fr);
    height: 100dvh;
  }

  header {
    align-items: center;
    border-bottom: 1px solid var(--line);
    display: flex;
    gap: 1.2em;
    grid-column: 1 / -1;
    padding: 0.6em 1.2em;
  }

  .back {
    flex: none;
  }

  h1 {
    flex: 1;
    font: 1.5em Calibri, Helvetica, Arial, sans-serif;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .downloads {
    align-items: center;
    display: flex;
    flex: none;
    gap: 0.6em;
  }

  .fields {
    align-items: end;
    display: grid;
    gap: 1.1em 1em;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    margin-bottom: 1.1em;
  }

  .settings {
    border-right: 1px solid var(--line);
    grid-area: 2 / 1;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 1.2em 1.2em 3em;
    position: relative;
  }

  section {
    margin-bottom: 2.2em;
  }

  h2 {
    font: 1.35em/1.2 Calibri, Helvetica, Arial, sans-serif;
    margin-bottom: 0.7em;
  }

  .group {
    border-top: 1px solid var(--line);
  }

  .group:last-of-type {
    border-bottom: 1px solid var(--line);
    margin-bottom: 2.2em;
  }

  .group > summary {
    cursor: pointer;
    padding: 0.8em 0;
  }

  .group h2 {
    display: inline;
  }

  .group > div {
    padding: 0.3em 0 0.8em;
  }

  .group p {
    margin-bottom: 1.1em;
  }

  .extra {
    margin-top: 1.2em;
  }

  .extra summary {
    color: var(--pink);
    cursor: pointer;
    margin-bottom: 1em;
  }

  .notice {
    background: var(--warning);
    border-left: 4px solid #d9a400;
    margin-bottom: 1.2em;
    padding: 0.7em 0.9em;
  }

  section > .notice {
    margin-top: 1em;
  }

  section > button {
    margin-top: 1em;
  }

  section > .notice + button {
    margin-top: 0;
  }

  .desk {
    background: var(--desk);
    display: flex;
    flex-direction: column;
    grid-area: 2 / 2;
    min-width: 0;
    overflow-y: auto;
    position: relative;
  }

  .pages {
    flex: 1;
    min-height: 16rem;
  }

  .card {
    background: #ffffff;
    border-radius: 10px;
    box-shadow: 0 1px 6px rgb(0 0 0 / 14%);
    display: grid;
    gap: 1em;
    justify-items: center;
    margin: auto;
    max-width: 30rem;
    padding: 1.6em;
    text-align: center;
    width: calc(100% - 2rem);
  }

  .card h2 {
    margin: 0;
  }

  .card[role='alert'] {
    margin: 1rem auto;
  }

  .list {
    display: block;
    flex: none;
    margin: 1rem auto 0;
    max-height: 40%;
    max-width: 44rem;
    overflow-y: auto;
    padding: 0.8em 1.2em;
    text-align: left;
  }

  .list summary {
    cursor: pointer;
    font-weight: bold;
  }

  .list ul {
    margin: 0.5em 0 0;
    padding-left: 1.2em;
  }

  progress {
    accent-color: var(--pink);
    width: 100%;
  }

  /* In front of the pages */
  .busy {
    align-items: center;
    background: #ffffff;
    border-radius: 10px;
    box-shadow: 0 3px 20px rgb(0 0 0 / 30%);
    display: flex;
    font-size: 1.25em;
    gap: 0.7em;
    grid-area: 2 / 2;
    overflow: hidden;
    padding: 0.9em 1.4em;
    place-self: center;
    position: relative;
    z-index: 1;
  }

  /* Most of these are done before anyone could read the message. It would only flash. */
  .quick {
    animation: appear 0.2s 0.3s backwards;
  }

  .spinner {
    animation: spin 0.9s linear infinite;
    border: 4px solid var(--line);
    border-radius: 50%;
    border-top-color: var(--pink);
    flex: none;
    height: 1.5em;
    width: 1.5em;
  }

  .progress {
    animation: progress linear forwards;
    background: var(--pink);
    height: 5px;
    inset: auto 0 0;
    position: absolute;
    transform-origin: left;
  }

  @keyframes appear {
    from {
      opacity: 0;
    }
  }

  @keyframes spin {
    to {
      rotate: 1turn;
    }
  }

  @keyframes progress {
    from {
      scale: 0 1;
    }

    33% {
      scale: 0.85 1;
    }

    to {
      scale: 0.98 1;
    }
  }

  nav {
    display: none;
  }

  @media (max-width: 52rem) {
    .editor {
      grid-template: auto minmax(0, 1fr) auto / minmax(0, 1fr);
    }

    header {
      flex-wrap: wrap;
      gap: 0.5em 1em;
      padding: 0.6em 1em;
    }

    .downloads {
      display: grid;
      flex: 1 0 100%;
      gap: 0.4em;
      grid-template-columns: repeat(6, 1fr);
    }

    .downloads > * {
      grid-column: span 2;
      padding-inline: 0;
    }

    /* The two for print */
    .downloads > :nth-last-child(-n + 2) {
      grid-column: span 3;
    }

    .settings {
      border: 0;
    }

    [data-view='settings'] .desk, [data-view='pages'] .settings {
      display: none;
    }

    .desk, .busy {
      grid-area: 2 / 1;
    }

    /* Out of the way of the settings, but close to the button for the pages */
    [data-view='settings'] .busy {
      border-radius: 0;
      font-size: 1em;
      justify-content: center;
      padding: 0.7em;
      place-self: end stretch;
    }

    nav {
      border-top: 1px solid var(--line);
      display: flex;
    }

    nav button {
      border: 0;
      border-radius: 0;
      flex: 1;
      padding: 0.8em;
    }

    nav [aria-pressed='true'] {
      box-shadow: inset 0 3px 0 var(--pink);
      font-weight: bold;
    }
  }
</style>
