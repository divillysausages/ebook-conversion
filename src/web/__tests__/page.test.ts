// Uses the built page (npm run build) like an author would, in a real browser: Chrome, or another with BROWSER=webkit.
import assert from 'node:assert/strict'
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, before, suite, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { chromium, firefox, webkit, type BrowserContext, type Download, type Locator, type Page } from 'playwright-core'
import { preview, type PreviewServer } from 'vite'
import { host } from '../../cli/host.ts'
import { drawPng } from '../../core/__tests__/png.ts'
import type { Files } from '../../core/files.ts'
import { createConverter } from '../../core/index.ts'
import { findBookFile } from '../../core/settings.ts'

const NAME = process.env.BROWSER ?? 'chrome'
const channel = NAME === 'chrome' || NAME === 'msedge' ? NAME : undefined
const NOW = new Date('2026-01-02T03:04:05Z')
const SAMPLE = fileURLToPath(new URL('../../../sample', import.meta.url))
const temporary = mkdtempSync(join(tmpdir(), 'book-'))
const folder = join(temporary, 'my-novel')

/** The first lines of three stories by Arthur Conan Doyle. */
const NOVEL = {
  'front/dedication.md': 'To my old teacher',
  'chapters/1-the-red-headed-league.md': '# The Red-Headed League\n\nI had called upon my friend, Mr. Sherlock Holmes, one day in the autumn of last year and found him in deep conversation with a very stout, florid-faced, elderly gentleman with fiery red hair.',
  'chapters/2-a-case-of-identity.md': '# A Case of Identity\n\n“My dear fellow,” said Sherlock Holmes as we sat on either side of the fire in his lodgings at Baker Street, “life is infinitely stranger than anything which the mind of man could invent.',
  'chapters/10-the-five-orange-pips.md': '# The Five Orange Pips\n\nWhen I glance over my notes and records of the Sherlock Holmes cases between the years ’82 and ’90, I am faced by so many which present strange and interesting features that it is no easy matter to know which to choose and which to leave.',
  'back/about-the-author.md': '# About the Author\n\nSir Arthur Conan Doyle was born on the 22nd of May 1859.',
}
const NAMES = ['Dedication', 'Contents', 'The Red-Headed League', 'A Case of Identity', 'The Five Orange Pips', 'About the Author']

let server: PreviewServer
let browser: BrowserContext
let page: Page
const requests: { method: string, url: string }[] = []
const problems: string[] = []

before(async () => {
  for (const [path, text] of Object.entries(NOVEL)) {
    mkdirSync(dirname(join(folder, path)), { recursive: true })
    writeFileSync(join(folder, path), text)
  }
  cpSync(join(SAMPLE, 'cover.jpg'), join(folder, 'cover.jpg'))
  writeFileSync(join(folder, 'back-cover.png'), drawPng(2400, 3840, () => [90]))
  server = await preview({ preview: { port: 0 }, logLevel: 'error' })
  // With a profile, as an ordinary window has, so that a reload doesn't forget everything
  browser = await (channel ? chromium : { chromium, firefox, webkit }[NAME]!).launchPersistentContext(join(temporary, 'profile'), { channel, viewport: { width: 1280, height: 900 } })
  page = browser.pages()[0] ?? await browser.newPage()
  page.setDefaultTimeout(10_000)
  page.on('request', request => requests.push({ method: request.method(), url: request.url() }))
  page.on('pageerror', error => problems.push(String(error)))
  page.on('console', message => message.type() === 'error' && problems.push(message.text()))
  await page.clock.setFixedTime(NOW)
  await page.goto(server.resolvedUrls!.local[0]!)
})

after(async () => {
  await browser?.close()
  await server?.close()
  rmSync(temporary, { recursive: true, force: true, maxRetries: 5 })
})

const click = (name: string) => page.getByRole('button', { name, exact: true }).click()
const chooseFolder = (path: string) => page.locator('input[webkitdirectory]').setInputFiles(path)
const chooseFiles = (...files: { name: string, bytes: Uint8Array | string }[]) => page.locator('input[multiple]:not([webkitdirectory])').setInputFiles(files.map(({ name, bytes }) => ({ name, mimeType: '', buffer: Buffer.from(bytes) })))
/** Back to the start page, wherever the last test ended. */
const home = async () => {
  if (await page.locator('.editor').count()) await click('All books')
  await page.locator('.editor').waitFor({ state: 'detached' }) // It takes the browser a moment to go back
}
const title = () => page.getByLabel('Title', { exact: true })
/** The message is there from the moment that something changes. */
const pagesReady = () => page.waitForFunction(() => !document.querySelector('.busy') && document.querySelector('.page canvas'), undefined, { timeout: 40_000 })
const save = async (name: string): Promise<{ name: string, bytes: Uint8Array }> => {
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 40_000 }), click(name)]) as [Download, void]
  return { name: download.suggestedFilename(), bytes: new Uint8Array(readFileSync(await download.path())) }
}
const chapters = () => page.locator('ol .name .title').allTextContents()
const move = (name: string) => page.getByRole('button', { name: new RegExp(`^Move ${name}`) })
/** What the PDF on screen has, in its order. */
const goTo = () => page.getByLabel('Go to', { exact: true })
const inPdf = async () => (await goTo().locator('option:enabled').allTextContents()).map(label => label.replace(/^.*: /, ''))
const contents = (epub: Uint8Array) => [...strFromU8(unzipSync(epub)['EPUB/nav.xhtml']!).matchAll(/<a href="text[^>]*>(.*?)<\/a>/gs)].map(([, label]) => label!.replace(/<[^>]+>/g, ''))

suite('The page', () => {
  test('only downloads the engines when you say so', async () => {
    await click('Try it with a Sherlock Holmes story')
    await page.getByText('One download first').waitFor()
    await page.waitForTimeout(500)
    assert.deepEqual(requests.filter(({ url }) => url.endsWith('.bin')), [])
    await click('Download them and make my book')
    await pagesReady()
    const names = requests.map(({ url }) => /([a-z-]+)-.{8}\.bin$/.exec(url)?.[1]).filter(Boolean)
    assert.deepEqual(names.sort(), ['jpeg-decoder', 'jpeg-encoder', 'pandoc', 'png-decoder', 'typst', 'webp-decoder'])
  })

  test('makes exactly the same book as the command line', async () => {
    const files: Files = new Map(readdirSync(SAMPLE, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile())
      .map(entry => join(entry.parentPath, entry.name)).map(path => [path.slice(SAMPLE.length + 1).replaceAll('\\', '/'), new Uint8Array(readFileSync(path))]))
    const converter = createConverter(host)
    const book = await converter.read({ files, name: 'sample' }, findBookFile(files)!.book)
    const [epub, pdf, print] = [await save('Download EPUB'), await save('Download PDF'), await save('Download PDF for print')]
    await page.getByText(/^The PDF for print has \d+ pages, with bleed\./).waitFor()
    const cover = await save('Download Cover for print')
    await page.getByText(/^The spine is 0\.\d+in \(\d\.\dmm\) wide, for \d+ pages of cream paper\./).waitFor()
    assert.deepEqual([epub, pdf, print, cover].map(({ name }) => name), ['.epub', '.pdf', ' (print).pdf', ' (cover).pdf'].map(end => `A Scandal in Bohemia${end}`))
    assert.equal(Buffer.compare(epub.bytes, await converter.epub(book, NOW)), 0, 'EPUB')
    assert.equal(Buffer.compare(pdf.bytes, (await converter.pdf(book, NOW)).pdf), 0, 'PDF')
    assert.equal(Buffer.compare(print.bytes, (await converter.pdf(book, NOW, true)).pdf), 0, 'PDF for print')
    assert.equal(Buffer.compare(cover.bytes, (await converter.cover(book, NOW)).pdf!), 0, 'cover')
  })

  test('takes a folder, and lets you change the title, the author and the order', async () => {
    await home()
    await chooseFolder(folder)
    await pagesReady()
    assert.deepEqual(await chapters(), NAMES)
    await title().fill('Three Cases')
    await page.getByLabel('Author', { exact: true }).fill('John Watson')
    await move('The Five Orange Pips').press('ArrowUp')
    await pagesReady()
    const { name, bytes } = await save('Download EPUB')
    assert.equal(name, 'Three Cases.epub')
    assert.deepEqual(contents(bytes).slice(0, 4), ['Chapter One: The Red-Headed League', 'Chapter Two: The Five Orange Pips', 'Chapter Three: A Case of Identity', 'About the Author'])
    assert.match(strFromU8(unzipSync(bytes)['EPUB/content.opf']!), /<dc:creator[^>]*>John Watson</)
  })

  const drag = async (name: string, to: string) => {
    const [grip, target] = [await move(name).boundingBox(), await move(to).boundingBox()]
    await page.mouse.move(grip!.x + 5, grip!.y + 10)
    await page.mouse.down()
    await page.mouse.move(target!.x + 5, target!.y + 14, { steps: 5 })
    await page.waitForTimeout(100)
    await page.mouse.up()
  }

  test('chapters can be dragged into place', async () => {
    await drag('The Five Orange Pips', 'A Case of Identity')
    assert.deepEqual(await chapters(), NAMES)
    await pagesReady()
  })

  test('so can the contents page, which stays where it is when something else moves', async () => {
    const story = NAMES.slice(2, -1)
    const check = async (...names: string[]) => {
      assert.deepEqual(await chapters(), names)
      await pagesReady()
      assert.deepEqual(await chapters(), names)
      assert.deepEqual(await inPdf(), ['Cover', ...names.filter(name => name !== 'Dedication')])
    }
    await drag('About the Author', 'The Red-Headed League')
    await check('Dedication', 'Contents', 'About the Author', ...story)
    await drag('About the Author', 'Dedication')
    await check('About the Author', 'Dedication', 'Contents', ...story)
    await drag('Contents', 'About the Author')
    await check('Contents', 'About the Author', 'Dedication', ...story)
    await click('Go back to the order of the file names')
    await check(...NAMES)
  })

  test('says at once that it\'s updating the pages, until the new ones are there', async () => {
    const old = (await page.locator('.page canvas').first().elementHandle())!
    await page.getByText('Classic', { exact: true }).click()
    assert.equal(await page.locator('.busy').innerText(), 'Updating the pages')
    assert.deepEqual([await page.locator('.outdated').count(), await old.isVisible()], [1, true])
    await pagesReady()
    assert.deepEqual([await page.locator('.outdated').count(), await old.isVisible()], [0, false])
  })

  test('leaves the pages alone if a setting is only for print', async () => {
    const old = (await page.locator('.page canvas').first().elementHandle())!
    await page.locator('summary', { hasText: 'For print' }).click()
    await page.getByLabel('Paper', { exact: true }).selectOption({ label: 'White' })
    assert.equal(await page.locator('.busy, .outdated').count(), 0)
    await save('Download PDF') // This waits until the pages are up to date
    assert.ok(await old.isVisible())
    await save('Download Cover for print')
    await page.getByText(/^The spine is .* pages of white paper\./).waitFor()
  })

  test('remembers the settings, but needs the folder again after a reload', async () => {
    await page.getByLabel('Margins and lines').check()
    await page.reload()
    await page.getByText('Add the text again').waitFor()
    assert.equal(await page.getByLabel('Author', { exact: true }).inputValue(), 'John Watson')
    await chooseFolder(folder)
    await pagesReady() // Without another download
    assert.ok(await page.getByRole('radio', { name: /^Classic/ }).isChecked())
    assert.ok(await page.getByLabel('Margins and lines').isChecked())
    assert.equal(await page.getByRole('button', { name: 'Three Cases' }).count(), 0)
  })

  test('uses a book.yaml in the folder instead, and can write one', async () => {
    const yaml = await save('Download book.yaml')
    assert.equal(yaml.name, 'book.yaml')
    assert.match(strFromU8(yaml.bytes), /title: Three Cases\nauthor: John Watson\n[^]*look: classic/)

    writeFileSync(join(folder, 'book.yaml'), 'title: From the File\nchapters: [chapters/2-a-case-of-identity.md, chapters/1-the-red-headed-league]\n')
    await home()
    await chooseFolder(folder)
    await pagesReady()
    assert.equal(await title().inputValue(), 'From the File')
    assert.deepEqual(await chapters(), ['Contents', 'A Case of Identity', 'The Red-Headed League'])
    await page.getByText('Left out of the book').waitFor()
    await click('Go back to mine')
    assert.equal(await title().inputValue(), 'Three Cases')
    await pagesReady()
  })

  test('keeps working without a connection', async () => {
    const entry = goTo().locator('option', { hasText: 'A Case of Identity' })
    await browser.setOffline(true)
    await page.locator('ol .name', { hasText: 'A Case of Identity' }).click()
    await click('Leave out')
    await entry.waitFor({ state: 'detached' })
    await click('Put back')
    await entry.waitFor({ state: 'attached' })
    await pagesReady()
    // It has a PNG on the back, and there were none before
    for (const name of ['EPUB', 'PDF', 'PDF for print', 'Cover for print']) assert.ok((await save(`Download ${name}`)).bytes.length > 1000, name)
    await browser.setOffline(false)
  })

  test('the Back button goes to the list of books, and Forward returns', async () => {
    await page.goBack()
    await page.getByText('Your books').waitFor()
    assert.ok(await page.getByRole('button', { name: 'A Scandal in Bohemia', exact: true }).isVisible())
    await page.goForward()
    await page.getByText('Add the text again').waitFor()
    assert.equal(await title().inputValue(), 'Three Cases')
  })

  test('takes a folder that is dropped, however deep the files are', { skip: channel !== 'chrome' && 'Only Chrome can fake this' }, async () => {
    await home()
    rmSync(join(folder, 'book.yaml'))
    const devtools = await page.context().newCDPSession(page)
    for (const type of ['dragEnter', 'dragOver', 'drop'] as const) await devtools.send('Input.dispatchDragEvent', { type, x: 600, y: 400, data: { items: [], files: [folder], dragOperationsMask: 1 } })
    await pagesReady()
    assert.equal(await title().inputValue(), 'Three Cases')
    assert.equal(await page.getByLabel('Cover', { exact: true }).inputValue(), 'cover.jpg')
  })

  test('takes a .zip, and an image on its own afterwards', async () => {
    await home()
    const files = { 'My Book/2.md': strToU8('# Evening\n\nText'), 'My Book/1.md': strToU8('# Morning\n\n![](map.png)\n\nText'), '__MACOSX/My Book/._1.md': strToU8('junk') }
    await chooseFiles({ name: 'whatever.zip', bytes: zipSync(files) })
    await pagesReady()
    assert.equal(await title().inputValue(), 'My Book')
    await page.getByText('Some images were skipped').waitFor()
    await page.evaluate(async () => {
      const canvas = document.createElement('canvas')
      canvas.getContext('2d')!.fillRect(20, 20, 200, 100)
      const dataTransfer = new DataTransfer()
      dataTransfer.items.add(new File([await new Promise<Blob | null>(resolve => canvas.toBlob(resolve)) ?? ''], 'map.png'))
      dispatchEvent(new DragEvent('drop', { dataTransfer }))
    })
    await page.getByText('Some images were skipped').waitFor({ state: 'hidden' })
    await pagesReady()
    assert.equal(await title().inputValue(), 'My Book')
    assert.deepEqual(await chapters(), ['Contents', 'Morning', 'Evening'])
  })

  test('says what to do with files it cannot read', async () => {
    await home()
    await chooseFiles({ name: 'novel.doc', bytes: 'old' })
    await page.getByText('novel.doc is an old Word file.').waitFor()
    await chooseFiles({ name: 'notes.pdf', bytes: 'no' })
    await page.getByText('There are no chapters here.').waitFor()
  })

  test('checks what you type, and settings can go back to how they were', async () => {
    await home()
    await chooseFolder(folder)
    await pagesReady()
    await page.getByText('Page', { exact: true }).click()
    await page.locator('details[open]', { hasText: 'Page size' }).getByText('More options').click()
    const margin = page.getByLabel('Inside margin (the gutter)', { exact: true })
    await margin.fill('wide')
    await margin.press('Tab')
    await page.getByText('It should be a length, such as 0.5in or 12mm.').waitFor()
    await margin.fill('25mm')
    await margin.press('Tab')
    await pagesReady()
    assert.equal(await page.getByText('It should be a length').count(), 0)
    await page.getByRole('button', { name: /^Inside margin.*go back/ }).click()
    assert.equal(await margin.inputValue(), 'auto')
    await page.getByLabel('Page size', { exact: true }).selectOption('Something else')
    await page.getByLabel('Page size: something else').fill('120x180mm')
    await page.getByLabel('Page size: something else').press('Tab')
    await pagesReady()
    const { bytes } = await save('Download PDF')
    assert.match(Buffer.from(bytes).toString('latin1'), /MediaBox ?\[0 0 340\.15\d* 510\.2/)
  })

  test('shows each page in its own proportions, with the margins and the lines if you want', async () => {
    const guides = page.getByLabel('Margins and lines')
    const drawn = () => page.locator('.page:not(.blank)').evaluateAll(pages => pages.map(page => ({ shape: page.clientWidth / page.clientHeight, guides: page.querySelectorAll('svg').length })))
    const check = (pages: Awaited<ReturnType<typeof drawn>>, shape: number, guides: number) => assert.ok(pages.length && pages.every(page => Math.abs(page.shape - shape) < 0.005 && page.guides === guides), JSON.stringify(pages))
    await guides.uncheck()
    check(await drawn(), 120 / 180, 0)
    // Whoever chooses the grid wants to see it
    await page.getByLabel('Bottoms of pages', { exact: true }).selectOption('On a line grid')
    await pagesReady()
    assert.ok(await guides.isChecked())
    check(await drawn(), 120 / 180, 1)
    await page.getByLabel('Go to page', { exact: true }).fill('1')
    await page.locator('.page.blank').waitFor()
    check(await drawn(), 1600 / 2560, 0) // The cover
  })

  test('shows the files for print too: the whole cover first, and everything that gets cut off', async () => {
    const view = async (name: string) => {
      await page.getByRole('radio', { name, exact: true }).check()
      await pagesReady()
    }
    const where = async () => [await page.locator('.spread').getAttribute('aria-label'), (await page.locator('.bar span').innerText()).replace(/\d+$/, 'last')]
    const cut = page.getByText('Cut off by the printer')
    const outside = async () => [await page.locator('.page .outside').count(), await cut.count()]
    assert.deepEqual([await where(), await outside()], [['Page 1', '1 of last'], [0, 0]])

    // The settings for print make no difference to what's on screen now, so they say how to change that
    await page.locator('summary', { hasText: 'For print' }).click()
    await click('Show them for print')
    await pagesReady()
    assert.ok(await page.getByRole('radio', { name: 'For print', exact: true }).isChecked())
    assert.deepEqual([await where(), await outside()], [['The back, the spine and the front of the cover', 'Cover, then 1–last'], [1, 1]])
    const sheet = (await page.locator('.page').boundingBox())!
    const { bytes } = await save('Download Cover for print')
    const [, width, height] = /MediaBox ?\[0 0 ([\d.]+) ([\d.]+)/.exec(Buffer.from(bytes).toString('latin1'))!
    assert.ok(Math.abs(sheet.width / sheet.height - Number(width) / Number(height)) < 0.005, JSON.stringify([sheet, width, height]))
    assert.deepEqual((await inPdf()).slice(0, 2), ['Cover', 'Contents'])

    // No image runs to the edge of these pages, so they only have something to cut off if there are crop marks
    await goTo().selectOption({ index: 3 })
    await page.locator('.page').nth(1).waitFor()
    const [spread] = await where()
    assert.deepEqual(await outside(), [0, 0])
    await page.getByLabel('Crop marks', { exact: true }).check()
    await pagesReady()
    assert.deepEqual([(await where())[0], await outside()], [spread, [2, 1]])

    await view('For screens') // Which has the cover and an empty page before these
    assert.deepEqual([(await where())[0], await outside()], [spread!.replace(/\d+/g, page => String(Number(page) + 2)), [0, 0]])
  })

  test('takes a barcode on its own, and shows it in its place on the back', async () => {
    const guide = page.locator('.page rect.barcode')
    await page.getByRole('radio', { name: 'For print', exact: true }).check()
    await pagesReady()
    await goTo().selectOption({ label: 'Cover' })
    await guide.waitFor()
    const choice = page.getByLabel('Barcode', { exact: true })
    assert.equal(await choice.inputValue(), '')
    const before = await save('Download Cover for print')
    // Made from the ISBN, which it asks for if there isn't one
    await choice.selectOption('Make one from the ISBN')
    await pagesReady()
    assert.ok(await guide.isVisible())
    await page.getByText(/There's no barcode yet/).waitFor()
    const isbn = page.getByLabel('ISBN-13 for the barcode', { exact: true })
    await isbn.fill('978-0-306-40615-7')
    await guide.waitFor({ state: 'detached' })
    await pagesReady()
    assert.equal(await page.getByText(/There's no barcode yet/).count(), 0)
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace('.', '-isbn.') })
    assert.equal(await page.getByLabel('ISBN-13', { exact: true }).inputValue(), '978-0-306-40615-7')
    await choice.selectOption('No barcode, and no space for it')
    await pagesReady()
    assert.equal(await guide.count(), 0)
    assert.equal(await isbn.count(), 0)
    assert.ok(await page.locator('.page .folds').count())
    await choice.selectOption('Leave its space for the printer')
    await guide.waitFor()
    await choice.selectOption('Make one from the ISBN')
    await guide.waitFor({ state: 'detached' })
    await pagesReady()
    // An image that's added later takes its place
    const bars = [...drawPng(600, 400, x => [x % 8 < 4 ? 0 : 255])]
    const add = async (name: string) => {
      await page.evaluate(([name, bytes]) => {
        const dataTransfer = new DataTransfer()
        dataTransfer.items.add(new File([new Uint8Array(bytes)], name))
        dispatchEvent(new DragEvent('drop', { dataTransfer }))
      }, [name, bars] as const)
      await page.waitForFunction(name => [...document.querySelectorAll('select')].some(({ value }) => value === name), name)
      await pagesReady()
    }
    await add('barcode.png')
    assert.equal(await guide.count(), 0)
    assert.equal(await choice.inputValue(), 'barcode.png')
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT })
    assert.notEqual(Buffer.compare((await save('Download Cover for print')).bytes, before.bytes), 0)
    // So does a newer one, although the folder still has the other
    await add('barcode-9791090636071.png')
    assert.equal(await choice.inputValue(), 'barcode-9791090636071.png')
    await choice.selectOption('Leave its space for the printer')
    await guide.waitFor()
    await pagesReady()
    await page.getByRole('radio', { name: 'For screens', exact: true }).check()
    await pagesReady()
  })

  test('has the settings of the drop cap next to each other, and turns off what makes no difference', async () => {
    await page.getByText('Chapter openings', { exact: true }).click()
    const [height, font, words] = ['Drop cap height, in lines', 'Drop cap font', 'Opening words in small capitals'].map(label => page.getByLabel(label, { exact: true })) as [Locator, Locator, Locator]
    const [left, right] = [(await height.boundingBox())!, (await font.boundingBox())!]
    assert.ok(Math.abs(left.y - right.y) < 2 && left.x + left.width < right.x, JSON.stringify([left, right]))
    const usable = async () => [await height.isEnabled(), await font.isEnabled(), await words.isEnabled()]
    assert.deepEqual(await usable(), [true, true, true])
    await page.getByLabel('Start chapters with a drop cap', { exact: true }).uncheck()
    await page.getByLabel('Opening line in small capitals', { exact: true }).check()
    assert.deepEqual(await usable(), [false, false, false])
    await pagesReady()
  })

  test('sends nothing anywhere', () => {
    const own = new URL(server.resolvedUrls!.local[0]!).origin
    assert.deepEqual(requests.filter(({ method, url }) => method !== 'GET' || !(url.startsWith(own) || url.startsWith('blob:') || url.startsWith('data:'))), [])
    assert.deepEqual(problems, [])
  })
})
