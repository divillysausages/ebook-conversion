<script lang="ts">
  import Chooser from './Chooser.svelte'
  import { DOWNLOAD, supported } from './engines.ts'
  import { sample } from './intake.ts'
  import { studio } from './studio.svelte.ts'

  const { over }: { over: boolean } = $props()
  const books = $derived(studio.books.toSorted((a, b) => b.opened - a.opened))
  const day = (time: number) => new Date(time).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })
</script>

<header><a href="https://divillysausages.com/">divillysausages.com</a></header>

<main>
  <h1>Turn your manuscript into a book</h1>
  <p class="intro">Drop in a folder of Markdown files or a Word document. You get an EPUB and a PDF, ready to download or to print, typeset like a real novel.</p>

  {#if !supported}
    <p class="problem" role="alert">This browser can't run the converter. It needs Chrome or Edge 137, Firefox 131, or Safari 18.4 (iOS 18.4 on an iPhone or iPad), or anything newer.</p>
  {/if}

  <section class={['drop', { over }]} aria-label="Add your book">
    <svg viewBox="0 0 64 48" aria-hidden="true"><path d="M32 12C25 6.500 14 5 4 7V41C14 39 25 40.500 32 46C39 40.500 50 39 60 41V7C50 5 39 6.500 32 12ZM32 12V46" /></svg>
    <p class="big" aria-live="polite">{studio.busy || (over ? 'Let go to start' : matchMedia('(pointer: coarse)').matches ? 'Add your book' : 'Drop your book here')}</p>
    <p class="quiet">a folder of Markdown files (.md), or one or more Word documents (.docx)</p>
    <Chooser />
  </section>

  <p class="private">
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 10V7.500a6 6 0 0 1 12 0V10M4.500 10h15v11h-15zM12 14v3.500" /></svg>
    <span><strong>Nothing is uploaded.</strong> Your book is made right here, on your own device, and your manuscript never leaves it. There's no account to make, and nobody else gets to read a word.</span>
  </p>

  {#if studio.error}<p class="problem" role="alert">{studio.error}</p>{/if}
  {#each studio.notices as { text } (text)}<p class="problem" role="alert">{text}</p>{/each}

  <p class="sample">Just looking? <button class="plain" onclick={() => studio.receive(sample())}>Try it with a Sherlock Holmes story</button></p>

  {#if books.length}
    <section>
      <h2>Your books</h2>
      <p class="quiet">This browser remembers how each book should look, but not its text. Drop its folder again to carry on.</p>
      <ul class="books">
        {#each books as { id, title, author, folder, opened } (id)}
          <li>
            <button class="plain title" onclick={() => studio.show(id)}>{title || folder}</button>
            <span class="quiet">{author ? `${author}, ` : ''}opened {day(opened)}</span>
            <button class="plain forget" aria-label="Forget the settings of {title || folder}" onclick={() => confirm(`Forget the settings of "${title || folder}"? Your own files stay as they are.`) && studio.forget(id)}>Forget</button>
          </li>
        {/each}
      </ul>
    </section>
  {/if}

  <section>
    <h2>How it works</h2>
    <ol>
      <li><strong>Add your chapters.</strong> Use a file for each one, or put the whole book in one Word document. Files go in the order of their names, with 2 before 10, and you can move them around. A .zip works too, which is handy on a phone.</li>
      <li><strong>Choose how it looks.</strong> It starts with a design that works. Change the page size, the font, the chapter openings, headers and page numbers, and see the real pages as you go.</li>
      <li><strong>Download it.</strong> You get an EPUB for e-readers and bookshops, a PDF to read on a screen, and a PDF and a cover for print. Your settings are remembered for next time.</li>
    </ol>
  </section>

  <section>
    <h2>Names that save you work</h2>
    <ul>
      <li>An image called <code>cover.jpg</code> becomes the cover, and one called <code>back-cover.jpg</code> goes on the back of the cover for print. One called <code>barcode.png</code> goes in the corner there.</li>
      <li>Files called <code>copyright</code>, <code>dedication</code> or <code>epigraph</code> go before chapter one, and <code>epilogue</code>, <code>afterword</code> or <code>about-the-author</code> after the last chapter.</li>
      <li>In Word, give each chapter title the style <em>Heading 1</em>. Titles like "Chapter One" on a line of their own work too.</li>
      <li>In Markdown, <code>![A map](images/map.png)</code> puts an image in the text. You can make it fill a page here.</li>
    </ul>
  </section>

  <section>
    <h2>One download first</h2>
    <p>Two free programs do the work: <a href="https://pandoc.org/">Pandoc</a> and <a href="https://typst.app/open-source/">Typst</a>. They run inside your browser, which has to download them the first time: {DOWNLOAD} MB. You'll be asked first, and your browser keeps them for the next book.</p>
    <p>Both are free software. Here are <a href="./licences.txt">their licences, and where to find their source code</a>.</p>
  </section>
</main>

<footer class="quiet">
  This page is free and open source too: <a href="https://github.com/divillysausages/ebook-conversion">see the code</a>, or run it on your own computer.
</footer>

<style>
  header, footer {
    padding: 1.2em;
    text-align: center;
  }

  header a {
    color: var(--green);
    font: 1.4em Calibri, Helvetica, Arial, sans-serif;
    text-decoration: none;
  }

  main {
    margin: 0 auto;
    max-width: 46rem;
    padding: 0 1.2rem 3rem;
  }

  h1, h2 {
    font-family: Calibri, Helvetica, Arial, sans-serif;
    font-variant: small-caps;
    font-weight: 400;
    line-height: 1.05;
    text-align: center;
  }

  h1 {
    font-size: clamp(2.4rem, 7vw, 3.6rem);
    margin-top: 0.4em;
    text-wrap: balance;
  }

  h2 {
    border-block: 2px solid var(--line);
    font-size: 2rem;
    font-weight: 300;
    margin: 3rem 0 1.2rem;
    padding: 0.25em 0 0.35em;
  }

  .intro {
    font-size: 1.2rem;
    margin: 1rem auto 1.8rem;
    max-width: 36rem;
    text-align: center;
    text-wrap: pretty;
  }

  .drop {
    align-items: center;
    background: var(--off-white);
    border: 2px dashed #b9b4ac;
    border-radius: 12px;
    display: flex;
    flex-direction: column;
    gap: 0.7em;
    padding: 2.2rem 1rem 2.4rem;
    text-align: center;
  }

  .drop.over {
    background: var(--pink-pale);
    border-color: var(--pink);
  }

  .drop svg {
    fill: #ffffff;
    stroke: var(--pink);
    stroke-linejoin: round;
    stroke-width: 2.5;
    width: 4.2rem;
  }

  .big {
    font-size: 1.6rem;
    line-height: 1.2;
  }

  .drop .quiet {
    margin-bottom: 0.5em;
  }

  .private {
    display: flex;
    gap: 0.9em;
    margin: 1.6rem auto;
    max-width: 38rem;
  }

  .private svg {
    fill: none;
    flex: none;
    height: 1.7rem;
    margin-top: 0.1em;
    stroke: var(--green);
    stroke-linejoin: round;
    stroke-width: 2;
  }

  .sample {
    text-align: center;
  }

  .problem {
    background: var(--warning);
    border-left: 4px solid #d9a400;
    margin: 1rem 0;
    padding: 0.8em 1em;
  }

  .books {
    list-style: none;
    margin: 1rem 0 0;
    padding: 0;
  }

  .books li {
    align-items: baseline;
    border-bottom: 1px solid var(--line);
    display: flex;
    flex-wrap: wrap;
    gap: 0 0.8em;
    margin: 0;
    padding: 0.7em 0;
  }

  .title {
    font-size: 1.15em;
    text-align: left;
  }

  .forget {
    font-size: 0.9em;
    margin-left: auto;
  }

  li {
    margin-bottom: 0.7em;
  }

  section p + p {
    margin-top: 0.7em;
  }

  code {
    background: var(--off-white);
    border-radius: 3px;
    overflow-wrap: anywhere;
    padding: 0.1em 0.3em;
  }

  footer {
    border-top: 1px solid var(--line);
    font-size: 0.95em;
  }
</style>
