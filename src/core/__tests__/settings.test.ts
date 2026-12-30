import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { suite, test } from 'node:test'
import { settingsPage } from '../../../scripts/settings.ts'
import { complete, LOOKS, pageSize, readBookFile, readValue, SETTINGS, toPoints, writeBookFile } from '../settings.ts'

suite('book.yaml', () => {
  test('sets the title, author, language, cover and chapters', () => {
    const { book, problems } = readBookFile(`
title: "Jane's Book: A Novel"
author: Jane Smith
language: en-GB
cover: images/front.jpg
chapters:
  - dedication.md
  - file: one.md
    title: The Beginning
  - file: notes.md
    kind: back
    contents: false
images:
  images/map.png: full page
`)
    assert.deepEqual(problems, [])
    assert.deepEqual(book.settings, { title: 'Jane\'s Book: A Novel', author: 'Jane Smith', language: 'en-GB', cover: 'images/front.jpg' })
    assert.deepEqual(book.chapters, [{ file: 'dedication.md' }, { file: 'one.md', title: 'The Beginning' }, { file: 'notes.md', kind: 'back', contents: false }])
    assert.deepEqual(book.images, { 'images/map.png': 'full page' })
  })

  test('accepts the many ways to write the same thing', () => {
    const { book, problems } = readBookFile('title: 1984\ndate: 2026-12-27\ndrop-caps: no\nPage Size: a5\nfont-size: 11\nchapter-number: "chapter 1"\nchapter_space_above: "3"\nheader-left-page: false\nmargin-inside: 0.75 in')
    assert.deepEqual(problems, [])
    assert.deepEqual(book.settings, { 'title': '1984', 'date': '2026-12-27', 'drop-caps': false, 'page-size': 'a5', 'font-size': '11pt', 'chapter-number': 'Chapter 1', 'chapter-space-above': 3, 'header-left-page': 'none', 'margin-inside': '0.75 in' })
  })

  test('keeps numbers as they\'re written if they\'re text, and the case of the names of images', () => {
    const { book, problems } = readBookFile('title: 007\nISBN: 0306406152\nseries-number: 1.0\nline-height: 1.50\nbarcode: ISBN\nback-cover: Images/Back.JPG')
    assert.deepEqual(problems, [])
    assert.deepEqual(book.settings, { 'title': '007', 'isbn': '0306406152', 'series-number': '1.0', 'line-height': 1.5, 'barcode': 'isbn', 'back-cover': 'Images/Back.JPG' })
    assert.equal(readBookFile('barcode: Printer.png').book.settings.barcode, 'Printer.png')
    assert.deepEqual(readBookFile(writeBookFile(book)).book, book)
  })

  test('reports mistakes, and leaves those settings at their defaults', () => {
    const { book, problems } = readBookFile('tittle: Oops\nline-height: 20\npage-size: huge\njustify: maybe\nauthor: Jane\nchapters: one.md\nimages: { map.png: sideways }')
    assert.deepEqual(book.settings, { author: 'Jane' })
    assert.equal(problems.length, 6)
    assert.match(problems[0]!, /"tittle".*Did you mean "title"\?/)
    assert.match(problems[1]!, /from 1 to 2.5/)
    assert.match(problems[2]!, /5x8in/)
  })

  test('says so if it can\'t be read at all', () => {
    assert.throws(() => readBookFile('title: "unfinished'), /book\.yaml can't be read/)
    assert.throws(() => readBookFile('just some words'), /list of settings/)
    assert.deepEqual(readBookFile('').book, { settings: {} })
  })

  test('comes back the same after a download', () => {
    const book = readBookFile('title: "A: B"\nauthor: Zoë\nlook: classic\nfont-size: 10.5pt\nscene-break: "* * *"\nchapters: [1.md, { file: 2.md, title: "Two" }]\nimages: { a.png: double page }').book
    assert.deepEqual(readBookFile(writeBookFile(book)), { book, problems: [] })
  })
})

suite('Settings', () => {
  test('start from the look, and what the author chose wins', () => {
    const settings = complete({ look: 'classic', 'font-size': '12pt' })
    assert.equal(settings.font, 'EB Garamond')
    assert.equal(settings['font-size'], '12pt')
    assert.equal(settings['page-size'], '5x8in')
  })

  test('have defaults and looks that pass their own checks', () => {
    for (const setting of SETTINGS) assert.equal(readValue(setting, setting.default), setting.default, setting.key)
    for (const [name, { settings }] of Object.entries(LOOKS)) {
      for (const [key, value] of Object.entries(settings)) assert.equal(readValue(SETTINGS.find(setting => setting.key === key)!, value), value, `${name}: ${key}`)
    }
  })

  test('are all explained in SETTINGS.md', () => {
    assert.equal(readFileSync(new URL('../../../SETTINGS.md', import.meta.url), 'utf8'), settingsPage(), 'Run "npm run settings"')
  })

  test('lengths and page sizes', () => {
    assert.equal(toPoints('1in'), 72)
    assert.equal(toPoints('25.4mm'), 72)
    assert.equal(toPoints('1.5em', 10), 15)
    assert.equal(toPoints('wide'), undefined)
    assert.deepEqual(pageSize('5x8in'), [360, 576])
    assert.deepEqual(pageSize('5 × 8 in'), [360, 576])
    assert.equal(pageSize('1x1in'), undefined)
  })
})
