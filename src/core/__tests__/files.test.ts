import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { suite, test } from 'node:test'
import { defaultOrder, findBackCover, findBarcode, findCover, findFile, isIgnored, kindFromName, orderChapters, readImage, titleFromName } from '../files.ts'
import { png } from './png.ts'

const names = (paths: string[]) => defaultOrder(paths).map(({ file }) => file)

suite('Chapter order', () => {
  test('2 comes before 10', () => {
    assert.deepEqual(names(['chapter-10.md', 'chapter-2.md', 'chapter-1.md']), ['chapter-1.md', 'chapter-2.md', 'chapter-10.md'])
    assert.deepEqual(names(['10.md', '9.docx', '1.markdown']), ['1.markdown', '9.docx', '10.md'])
  })

  test('folders are in between the files, by their own names', () => {
    assert.deepEqual(
      names(['04-epilogue.md', '03-part-two/2.md', '03-part-two/10.md', '02-part-one/1.md', '02-part-one.md', '01-prologue.md']),
      ['01-prologue.md', '02-part-one.md', '02-part-one/1.md', '03-part-two/2.md', '03-part-two/10.md', '04-epilogue.md'],
    )
  })

  test('front matter goes first and back matter goes last, whatever the alphabet says', () => {
    assert.deepEqual(
      names(['about-the-author.md', 'Acknowledgements.md', 'chapter1.md', 'chapter2.md', 'copyright.md', 'dedication.md', 'epilogue.md', 'prologue.md']),
      ['copyright.md', 'dedication.md', 'Acknowledgements.md', 'prologue.md', 'chapter1.md', 'chapter2.md', 'epilogue.md', 'about-the-author.md'],
    )
  })

  test('files that are all numbered stay in that order', () => {
    assert.deepEqual(names(['1-chapter.md', '2-chapter.md', '3-acknowledgements.md']), ['1-chapter.md', '2-chapter.md', '3-acknowledgements.md'])
  })

  test('only text files are chapters, and the cover page isn\'t one', () => {
    assert.deepEqual(names(['1.md', 'cover.md', 'map.png', 'notes.txt', 'book.yaml']), ['1.md'])
  })

  test('book.yaml decides the order and what\'s left out', () => {
    const paths = ['1.md', '2.md', 'extra/3.md', 'dedication.md']
    const { chapters, leftOut, missing } = orderChapters(paths, [{ file: '2' }, { file: 'extra/3.md', title: 'Three' }, { file: 'Dedication.md' }, { file: 'gone.md' }])
    assert.deepEqual(chapters.map(({ file, kind }) => `${file} ${kind}`), ['2.md chapter', 'extra/3.md chapter', 'dedication.md dedication'])
    assert.equal(chapters[1]!.title, 'Three')
    assert.deepEqual(leftOut, ['1.md'])
    assert.deepEqual(missing, ['gone.md'])
  })

  test('book.yaml can say where the contents page goes', () => {
    for (const name of ['contents page', 'Contents', 'table-of-contents', 'TOC']) {
      const { chapters, contentsAt, exact, missing } = orderChapters(['1.md', '2.md'], [{ file: '1' }, { file: name }, { file: '2.md' }])
      assert.deepEqual([chapters.length, contentsAt, exact, missing], [2, 1, [{ file: '1.md' }, { file: 'contents page' }, { file: '2.md' }], []], name)
    }
    // An author's own is a chapter like any other
    const { exact, contentsAt } = orderChapters(['1.md', 'contents.md'], [{ file: 'contents' }, { file: '1' }])
    assert.deepEqual([exact, contentsAt], [[{ file: 'contents.md' }, { file: '1.md' }], undefined])
  })

  test('names say what a file is', () => {
    const kinds = { 'Dedication': 'dedication', '00-copyright': 'copyright', 'ThankYou': 'back', 'Part Two': 'part', 'epilogue': 'unnumbered', 'also-by-jane-smith': 'back', 'the-map-maker': undefined, 'introductions': undefined }
    for (const [name, kind] of Object.entries(kinds)) assert.equal(kindFromName(name), kind, name)
  })

  test('hidden files, readmes and output are ignored', () => {
    for (const path of ['.git/x.md', 'README.md', 'node_modules/a.md', 'out/book.md', '~$chapter.docx', '__MACOSX/1.md']) assert.ok(isIgnored(path), path)
    for (const path of ['1.md', 'outside/1.md', 'reading-group.md']) assert.ok(!isIgnored(path), path)
  })
})

suite('Image paths', () => {
  const paths = ['chapters/1.md', 'images/map.png', 'chapters/images/Boat.JPG', 'images/a b (1).png', 'logo.png']
  const find = (link: string, folder = 'chapters') => findFile(link, folder, paths)

  test('are relative to the chapter', () => {
    assert.equal(find('../images/map.png'), 'images/map.png')
    assert.equal(find('./images/Boat.JPG'), 'chapters/images/Boat.JPG')
    assert.equal(find('../logo.png'), 'logo.png')
  })

  test('may be relative to the book, or start with a slash', () => {
    assert.equal(find('images/map.png'), 'images/map.png')
    assert.equal(find('/images/map.png'), 'images/map.png')
  })

  test('may be written the way Windows or a browser would', () => {
    assert.equal(find('..\\images\\map.png'), 'images/map.png')
    assert.equal(find('../images/a%20b%20(1).png'), 'images/a b (1).png')
    assert.equal(find('../Images/MAP.png'), 'images/map.png')
    assert.equal(find('../images/map.png?raw=true'), 'images/map.png')
  })

  test('can\'t leave the book\'s folder', () => {
    assert.equal(find('../../secret/other.png'), undefined)
  })

  test('are found by name alone if there\'s only one, as phones give files without their folders', () => {
    assert.equal(findFile('../images/map.png', '', ['1.md', 'map.png']), 'map.png')
    assert.equal(findFile('map.png', '', ['a/map.png', 'b/map.png']), undefined)
  })
})

suite('Images', () => {
  test('the cover is the image with that name, or else one that no chapter uses', () => {
    assert.equal(findCover(['images/map.png', 'images/Cover.jpg', 'a.png'], new Set()), 'images/Cover.jpg')
    assert.equal(findCover(['map.png', 'front.jpg'], new Set(['map.png'])), 'front.jpg')
    assert.equal(findCover(['map.png'], new Set(['map.png'])), undefined)
  })

  test('the back of the cover needs that name, and is never the front', () => {
    for (const back of ['back-cover.png', 'images/Back Cover.jpg', 'backcover.webp', 'cover_back.svg']) {
      assert.equal(findBackCover(['cover.jpg', back]), back)
      assert.equal(findCover([back], new Set()), undefined)
      assert.equal(findCover([back, 'cover.jpg'], new Set()), 'cover.jpg')
    }
    assert.equal(findBackCover(['cover.jpg', 'back.png', 'back-to-the-cover.png']), undefined)
  })

  test('the barcode needs that name, and is never the front', () => {
    for (const barcode of ['barcode.png', 'images/Bar Code.svg', 'isbn-barcode.jpg', 'barcode_9780306406157.png', 'cover/barcode.png']) {
      assert.equal(findBarcode(['cover.jpg', barcode]), barcode)
      assert.equal(findCover([barcode], new Set()), undefined)
    }
    assert.equal(findCover(['cover-barcode.png', 'front.jpg'], new Set()), 'front.jpg')
    assert.equal(findBarcode(['cover.jpg', 'barcode-tattoo.png']), undefined)
  })

  test('are recognised by what\'s in them', () => {
    const read = (path: string) => new Uint8Array(readFileSync(new URL(`../../../sample/${path}`, import.meta.url)))
    assert.deepEqual(readImage(read('cover.jpg')), { type: 'jpeg', width: 1600, height: 2560 })
    assert.deepEqual(readImage(png), { type: 'png', width: 1500, height: 2400 })
    assert.deepEqual(readImage(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="260"></svg>')), { type: 'svg', width: 400, height: 260 })
    assert.equal(readImage(read('cover.jpg').subarray(0, 100_000)), undefined, 'cut off')
    assert.equal(readImage(new TextEncoder().encode('not an image')), undefined)
    assert.equal(readImage(new Uint8Array()), undefined)
  })
})

test('A folder name becomes a title', () => {
  assert.equal(titleFromName('the-red_headed-league'), 'The Red Headed League')
  assert.equal(titleFromName('My Novel (final)'), 'My Novel (final)')
})
