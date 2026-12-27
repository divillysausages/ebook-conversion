// Uses the built page (npm run build) like an author would, in a real browser: Chrome, or another with BROWSER=webkit.
import assert from 'node:assert/strict'
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, suite, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { chromium, firefox, webkit, type BrowserContext, type Download, type Page } from 'playwright-core'
import { preview, type PreviewServer } from 'vite'
import { host } from '../../cli/host.ts'
import type { Files } from '../../core/files.ts'
import { createConverter } from '../../core/index.ts'
import { findBookFile } from '../../core/settings.ts'

const NAME = process.env.BROWSER ?? 'chrome'
const channel = NAME === 'chrome' || NAME === 'msedge' ? NAME : undefined
const NOW = new Date('2026-01-02T03:04:05Z')
const SAMPLE = fileURLToPath(new URL('../../../sample', import.meta.url))
const temporary = mkdtempSync(join(tmpdir(), 'book-'))
const folder = join(temporary, 'my-novel')

let server: PreviewServer
let browser: BrowserContext
let page: Page
const requests: { method: string, url: string }[] = []
const problems: string[] = []

before(async () => {
  cpSync(SAMPLE, folder, { recursive: true })
  rmSync(join(folder, 'book.yaml'))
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
const home = async () => await page.locator('.editor').count() ? click('All books') : undefined
const title = () => page.getByLabel('Title', { exact: true })
const pagesReady = () => page.waitForFunction(() => !document.querySelector('.busy') && document.querySelector('.page canvas'), undefined, { timeout: 40_000 })
/** Waits for a change to be picked up as well, which takes a moment. */
const updated = async () => {
  await page.waitForTimeout(800)
  await pagesReady()
}
const save = async (name: string): Promise<{ name: string, bytes: Uint8Array }> => {
  const [download] = await Promise.all([page.waitForEvent('download'), click(name)]) as [Download, void]
  return { name: download.suggestedFilename(), bytes: new Uint8Array(readFileSync(await download.path())) }
}
const chapters = () => page.locator('ol .name .title').allTextContents()
const contents = (epub: Uint8Array) => [...strFromU8(unzipSync(epub)['EPUB/nav.xhtml']!).matchAll(/<a href="text[^>]*>(.*?)<\/a>/gs)].map(([, label]) => label!.replace(/<[^>]+>/g, ''))

suite('The page', () => {
  test('only downloads the engines when you say so', async () => {
    await click('Try it with a short story')
    await page.getByText('One download first').waitFor()
    await page.waitForTimeout(500)
    assert.deepEqual(requests.filter(({ url }) => url.endsWith('.bin')), [])
    await click('Download them and make my book')
    await pagesReady()
    assert.equal(requests.filter(({ url }) => url.endsWith('.bin')).length, 2)
  })

  test('makes exactly the same book as the command line', async () => {
    const files: Files = new Map(readdirSync(SAMPLE, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile())
      .map(entry => join(entry.parentPath, entry.name)).map(path => [path.slice(SAMPLE.length + 1).replaceAll('\\', '/'), new Uint8Array(readFileSync(path))]))
    const converter = createConverter(host)
    const book = await converter.read({ files, name: 'sample' }, findBookFile(files)!.book)
    const [epub, pdf] = [await save('Download EPUB'), await save('Download PDF')]
    assert.deepEqual([epub.name, pdf.name], ['The Lamp at Gull Rock.epub', 'The Lamp at Gull Rock.pdf'])
    assert.equal(Buffer.compare(epub.bytes, await converter.epub(book, NOW)), 0, 'EPUB')
    assert.equal(Buffer.compare(pdf.bytes, (await converter.pdf(book, NOW)).pdf), 0, 'PDF')
  })

  test('takes a folder, and lets you change the title, the author and the order', async () => {
    await home()
    await chooseFolder(folder)
    await pagesReady()
    assert.deepEqual(await chapters(), ['Dedication', 'The Lamp', 'The Boat', 'The Morning', 'About the Author'])
    await title().fill('The Goat')
    await page.getByLabel('Author', { exact: true }).fill('Nora Pell')
    await page.getByRole('button', { name: /^Move The Morning/ }).press('ArrowUp')
    await updated()
    const { name, bytes } = await save('Download EPUB')
    assert.equal(name, 'The Goat.epub')
    assert.deepEqual(contents(bytes).slice(0, 4), ['Chapter One: The Lamp', 'Chapter Two: The Morning', 'Chapter Three: The Boat', 'About the Author'])
    assert.match(strFromU8(unzipSync(bytes)['EPUB/content.opf']!), /<dc:creator[^>]*>Nora Pell</)
  })

  test('chapters can be dragged into place', async () => {
    const grip = await page.getByRole('button', { name: /^Move The Morning/ }).boundingBox()
    const target = await page.getByRole('button', { name: /^Move The Boat/ }).boundingBox()
    await page.mouse.move(grip!.x + 5, grip!.y + 10)
    await page.mouse.down()
    await page.mouse.move(target!.x + 5, target!.y + 14, { steps: 5 })
    await page.waitForTimeout(100)
    await page.mouse.up()
    assert.deepEqual(await chapters(), ['Dedication', 'The Lamp', 'The Boat', 'The Morning', 'About the Author'])
    await updated()
  })

  test('remembers the settings, but needs the folder again after a reload', async () => {
    await page.getByText('Classic', { exact: true }).click()
    await updated()
    await page.reload()
    await page.getByText('Add the text again').waitFor()
    assert.equal(await page.getByLabel('Author', { exact: true }).inputValue(), 'Nora Pell')
    await chooseFolder(folder)
    await pagesReady() // Without another download
    assert.ok(await page.getByRole('radio', { name: /^Classic/ }).isChecked())
    assert.equal(await page.getByRole('button', { name: 'The Goat' }).count(), 0)
  })

  test('uses a book.yaml in the folder instead, and can write one', async () => {
    const yaml = await save('Download book.yaml')
    assert.equal(yaml.name, 'book.yaml')
    assert.match(strFromU8(yaml.bytes), /title: The Goat\nauthor: Nora Pell\n[^]*look: classic/)

    writeFileSync(join(folder, 'book.yaml'), 'title: From the File\nchapters: [chapters/2-the-boat.md, chapters/1-the-lamp]\n')
    await home()
    await chooseFolder(folder)
    await pagesReady()
    assert.equal(await title().inputValue(), 'From the File')
    assert.deepEqual(await chapters(), ['The Boat', 'The Lamp'])
    await page.getByText('Left out of the book').waitFor()
    await click('Go back to mine')
    assert.equal(await title().inputValue(), 'The Goat')
    await updated()
  })

  test('keeps showing your changes without a connection', async () => {
    const boat = page.getByLabel('Go to', { exact: true }).locator('option', { hasText: 'The Boat' })
    await browser.setOffline(true)
    await page.locator('ol .name', { hasText: 'The Boat' }).click()
    await click('Leave out')
    await boat.waitFor({ state: 'detached' })
    await click('Put back')
    await boat.waitFor({ state: 'attached' })
    await browser.setOffline(false)
  })

  test('the Back button goes to the list of books, and Forward returns', async () => {
    await page.goBack()
    await page.getByText('Your books').waitFor()
    assert.ok(await page.getByRole('button', { name: 'The Lamp at Gull Rock', exact: true }).isVisible())
    await page.goForward()
    await page.getByText('Add the text again').waitFor()
    assert.equal(await title().inputValue(), 'The Goat')
  })

  test('takes a folder that is dropped, however deep the files are', { skip: channel !== 'chrome' && 'Only Chrome can fake this' }, async () => {
    await home()
    rmSync(join(folder, 'book.yaml'))
    const devtools = await page.context().newCDPSession(page)
    for (const type of ['dragEnter', 'dragOver', 'drop'] as const) await devtools.send('Input.dispatchDragEvent', { type, x: 600, y: 400, data: { items: [], files: [folder], dragOperationsMask: 1 } })
    await pagesReady()
    assert.equal(await title().inputValue(), 'The Goat')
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
    assert.deepEqual(await chapters(), ['Morning', 'Evening'])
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
    await page.getByText('More options').nth(1).click()
    const margin = page.getByLabel('Inside margin (the gutter)', { exact: true })
    await margin.fill('wide')
    await margin.press('Tab')
    await page.getByText('It should be a length, such as 0.5in or 12mm.').waitFor()
    await margin.fill('25mm')
    await margin.press('Tab')
    await updated()
    assert.equal(await page.getByText('It should be a length').count(), 0)
    await page.getByRole('button', { name: /^Inside margin.*go back/ }).click()
    assert.equal(await margin.inputValue(), 'auto')
    await page.getByLabel('Page size', { exact: true }).selectOption('Something else')
    await page.getByLabel('Page size: something else').fill('120x180mm')
    await page.getByLabel('Page size: something else').press('Tab')
    await updated()
    const { bytes } = await save('Download PDF')
    assert.match(Buffer.from(bytes).toString('latin1'), /MediaBox ?\[0 0 340\.15\d* 510\.2/)
  })

  test('sends nothing anywhere', () => {
    const own = new URL(server.resolvedUrls!.local[0]!).origin
    assert.deepEqual(requests.filter(({ method, url }) => method !== 'GET' || !(url.startsWith(own) || url.startsWith('blob:') || url.startsWith('data:'))), [])
    assert.deepEqual(problems, [])
  })
})
