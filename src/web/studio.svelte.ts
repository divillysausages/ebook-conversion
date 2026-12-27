// The page's state: the books it remembers, the one that's open, and what the converter makes of it.
import { defaultOrder, fileName, isIgnored, isText, nameToTitle, orderChapters, withoutRoot, type Files } from '../core/files.ts'
import type { PageShape } from '../core/pdf.ts'
import { complete, findBookFile, writeBookFile, type BookFile, type ChapterEntry, type Kind, type Placement, type SettingKey, type Settings } from '../core/settings.ts'
import { createClient, Crash, type Client } from './client.ts'
import type { Intake } from './intake.ts'
import type { Overview } from './worker.ts'

/** What's kept in this browser for each book: its settings, but none of its text. */
export interface SavedBook {
  id: string
  /** The name of its folder, which is how it's recognised when it's dropped again. */
  folder: string
  title: string
  author: string
  opened: number
  book: BookFile
  /** The chapters it had, to spot the new ones. */
  files: string[]
  /** Whether the pages show their margins and the line grid. Left out, that's only when the text is set on the grid. */
  guides?: boolean
}

/** The finished pages, and what it takes to show them. */
export interface Made { bytes: Uint8Array<ArrayBuffer>, start: number, cover: boolean, shape: PageShape }

const DOWNLOADS = { epub: 'Making the e-book', pdf: 'Making the PDF', print: 'Making the PDF for print', cover: 'Making the cover for print' }

export interface Notice { text: string, action?: string, run?: () => void }

export interface ChapterRow {
  file: string
  /** As the author set them. */
  entry: ChapterEntry
  title: string
  kind: Kind
  number?: number
  listed: boolean
  /** The titles of the chapters in it, if there's more than one. */
  inside: string[]
}

const KEY = 'ebook-conversion'

function load(): SavedBook[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '[]')
  } catch {
    return []
  }
}

class Studio {
  books = $state<SavedBook[]>(load())
  #id = $state('')
  open = $derived(this.books.find(({ id }) => id === this.#id))

  files = $state.raw<Files>()
  /** What the folder is called, which the title can come from. */
  #name = ''
  overview = $state.raw<Overview>()
  pdf = $state.raw<Made>()
  /** The pages that are on screen, which takes a moment longer than making them. */
  #drawn = $state.raw<Made>()
  /** What the folder's book.yaml says, to know when it's out of date. */
  #yaml = $state.raw<string>()

  engines = $state<'checking' | 'missing' | 'downloading' | 'ready'>('checking')
  received = $state(0)
  /** The step it's at while it reads the files or makes the pages, in words. */
  busy = $state('')
  /** What's being made to download. */
  saving = $state<keyof typeof DOWNLOADS>()
  error = $state('')
  /** Counts what the author changes, to know whether the pages have it all. */
  changes = $state(0)
  #made = $state(-1)
  current = $derived(this.#made === this.changes)
  #changed = 0
  /** How long it took from the last change until the pages had it, in milliseconds. */
  took = $state(0)
  /** Whether the pages on screen will be replaced in a moment. That starts with the change itself, so that it never looks as if nothing happens. */
  outdated = $derived(this.pdf !== undefined && !this.error && (!this.current || this.#drawn !== this.pdf))
  /** What it's doing, in words. */
  status = $derived(this.saving ? DOWNLOADS[this.saving] : this.busy || (!this.outdated ? '' : this.#drawn ? 'Updating the pages' : 'Laying out the pages'))
  notices = $state.raw<Notice[]>([])
  skipped = $state.raw<string[]>([])
  notes = $state.raw<string[]>([])

  #client: Client = this.#connect()
  #timer = 0
  #making: Promise<void> | undefined

  /** The settings of the open book, with everything the author didn't choose filled in. */
  settings = $derived<Settings>(complete({ ...this.found, ...this.open?.book.settings }))
  #paths = $derived([...this.files?.keys() ?? []].filter(path => !isIgnored(path)))
  #order = $derived(orderChapters(this.#paths, this.open?.book.chapters))
  leftOut = $derived(this.#order.leftOut)
  guides = $derived(this.open?.guides ?? this.settings['page-bottoms'] === 'grid')
  staleBookFile = $derived(this.#yaml !== undefined && this.open !== undefined && writeBookFile($state.snapshot(this.open.book)) !== this.#yaml)

  chapters = $derived.by(() => this.#order.chapters.map((entry): ChapterRow => {
    const sections = this.overview?.sections.filter(({ file }) => file === entry.file) ?? []
    const [first] = sections
    const one = sections.length === 1
    return {
      file: entry.file, entry: this.open?.book.chapters?.find(({ file }) => file === entry.file) ?? { file: entry.file },
      title: one ? first!.title : nameToTitle(entry.file),
      kind: one ? first!.kind : entry.kind, number: one ? first!.number : undefined, listed: first?.listed ?? true,
      inside: one ? [] : sections.map(({ title, number }) => title || `Chapter ${number}`),
    }
  }))

  /** Details that were in the text itself, or came from the folder's name. */
  get found(): Partial<Settings> {
    const { title, subtitle, author, language, publisher, rights, date, description, 'back-cover': back } = this.overview?.settings ?? {}
    return Object.fromEntries(Object.entries({ title, subtitle, author, language, publisher, rights, date, description, 'back-cover': back }).filter(([, value]) => value))
  }

  constructor() {
    // Another tab has changed its own book
    addEventListener('storage', ({ key }) => {
      if (key === KEY) this.books = [...load().filter(({ id }) => id !== this.#id), ...this.open ? [this.open] : []]
    })
  }

  #connect(): Client {
    const client = createClient(bytes => this.received = bytes)
    this.engines = 'checking'
    void client.hasEngines().catch(() => false).then(has => {
      this.engines = has ? 'ready' : 'missing'
      void this.make()
    })
    return client
  }

  // --- Opening ---

  /** Files that were dropped or chosen: a book, or something to add to the open one. */
  async receive(intake: Promise<Intake>) {
    this.error = ''
    this.busy = 'Reading your files'
    try {
      await this.#take(await intake)
    } catch (error) {
      this.error = `Your files can't be read. ${(error as Error).message}`
    } finally {
      if (!this.#making) this.busy = ''
    }
  }

  async #take({ files: given, advice }: Intake) {
    const { files, name } = withoutRoot(given)
    const chapters = [...files.keys()].filter(path => isText(path) && !isIgnored(path))
    this.notices = advice.map(text => ({ text }))
    let yaml: BookFile | undefined
    try {
      const found = findBookFile(files)
      yaml = found?.book
      this.notices = [...this.notices, ...found?.problems.map(text => ({ text })) ?? []]
    } catch (error) {
      this.notices = [...this.notices, { text: `${(error as Error).message} I used the settings from this browser instead.` }]
    }

    const addition = !chapters.length && this.open && this.files
    if (addition) for (const [path, bytes] of files) this.files = new Map(this.files).set(path, bytes)
    else if (!chapters.length) {
      if (!advice.length) this.error = 'There are no chapters here. Chapters are Markdown (.md) or Word (.docx) files.'
      return
    } else {
      // A book from the list that's waiting for its files takes whatever comes. Otherwise it's a book from the list
      // if the folder has the same name, and at least half of the same chapters.
      const folder = name || chapters.sort().join('|')
      const known = this.books.find(({ folder: other, files }) => other === folder && files.filter(file => chapters.includes(file)).length >= files.length / 2)
      if (!this.open || this.files) this.#id = known?.id ?? this.#create(folder)
      this.open!.folder = folder
      this.#name = name
      this.files = files
      this.overview = this.pdf = this.#drawn = undefined
      this.took = 0
      this.#yaml = undefined
    }

    const saved = this.open!
    const before = $state.snapshot(saved.book)
    if (yaml) this.#useBookFile(yaml, before)
    else if (!addition && saved.book.chapters) this.#addNewChapters(chapters, saved)
    if (!addition) saved.files = chapters
    saved.opened = Date.now()
    await this.#client.open(this.files!, this.#name)
    this.changed(0)
  }

  #create(folder: string): string {
    const id = crypto.randomUUID()
    this.books.push({ id, folder, title: '', author: '', opened: 0, book: { settings: {} }, files: [] })
    return id
  }

  #useBookFile(yaml: BookFile, before: BookFile) {
    if (yaml.chapters) {
      // The page needs the exact paths, which book.yaml can be loose about
      const { chapters, missing } = orderChapters(this.#paths, yaml.chapters)
      yaml.chapters = yaml.chapters.filter(({ file }) => !missing.includes(file)).map((entry, i) => ({ ...entry, file: chapters[i]!.file }))
      if (missing.length) this.notices = [...this.notices, { text: `book.yaml lists files that aren't in the folder: ${missing.join(', ')}.` }]
    }
    this.open!.book = yaml
    this.#yaml = writeBookFile(yaml)
    const had = writeBookFile(before)
    if (had === this.#yaml || had === writeBookFile({ settings: {} })) return
    this.notices = [...this.notices, {
      text: 'This folder has a book.yaml, so its settings replaced the ones you had here.', action: 'Go back to mine',
      run: () => {
        this.open!.book = before
        this.notices = []
        this.changed()
      },
    }]
  }

  /** Puts chapters that weren't there last time where their names say they go. */
  #addNewChapters(files: string[], { book, files: known }: SavedBook) {
    const usual = defaultOrder(files).map(({ file }) => file)
    const list = book.chapters!.filter(({ file }) => files.includes(file))
    const fresh = usual.filter(file => !known.includes(file) && !list.some(entry => entry.file === file))
    for (const file of fresh) insert(list, file, usual)
    book.chapters = list
    if (fresh.length) this.notices = [...this.notices, { text: `New since last time: ${fresh.join(', ')}.` }]
  }

  /** Opens a book from the list. It needs its folder again, as a web page can't keep access to it. */
  show(id: string) {
    this.close()
    this.#id = id
  }

  close() {
    this.#id = this.error = ''
    this.files = this.overview = this.pdf = this.#drawn = undefined
    this.took = 0
    this.notices = this.skipped = this.notes = []
  }

  forget(id: string) {
    if (this.#id === id) this.close()
    this.books = this.books.filter(book => book.id !== id)
    this.#save()
  }

  // --- Changing ---

  /** Changes one setting. The usual value for the look isn't written down, so that another look can change it. */
  set(key: SettingKey, value?: string | number | boolean) {
    const { settings } = this.open!.book
    const usual = key === 'look' ? 'standard' : complete({ look: settings.look })[key]
    if (value === undefined || value === usual) delete settings[key]
    else Object.assign(settings, { [key]: value })
    if (key === 'page-bottoms') delete this.open!.guides // Whoever chooses the grid wants to see it
    this.changed()
  }

  /** Goes back to the look as it comes, but keeps what the book is called and who wrote it. */
  resetLook(keys: SettingKey[]) {
    for (const key of keys) delete this.open!.book.settings[key]
    this.changed()
  }

  /** Changes the chapter list, which is only written down once it's not the usual one. */
  arrange(change: (list: ChapterEntry[]) => void) {
    const list = this.chapters.map(({ entry }) => ({ ...entry }))
    change(list)
    this.open!.book.chapters = list
    this.changed()
  }

  putBack(file: string) {
    this.arrange(list => insert(list, file, defaultOrder(this.#paths).map(({ file }) => file)))
  }

  usualOrder() {
    delete this.open!.book.chapters
    this.changed()
  }

  place(path: string, placement: Placement) {
    this.open!.book.images = { ...this.open!.book.images, [path]: placement }
    this.changed()
  }

  showGuides(show: boolean) {
    this.open!.guides = show
    this.#save()
  }

  changed(delay = 600) {
    this.changes++
    this.#changed = performance.now()
    this.error = ''
    this.#save()
    clearTimeout(this.#timer)
    this.#timer = window.setTimeout(() => void this.make(), delay)
  }

  #save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.books))
    } catch { /* Storage is full or turned off. The book can still be made, and the settings downloaded. */ }
  }

  // --- Making ---

  async download() {
    this.error = ''
    this.engines = 'downloading'
    try {
      await this.#client.download()
      this.engines = 'ready'
      await this.make()
    } catch (error) {
      this.engines = 'missing'
      await this.#fail(error as Error)
    }
  }

  /** Makes the pages, again if something changes meanwhile. */
  make(): Promise<void> {
    if (!this.files || this.engines !== 'ready') return Promise.resolve()
    return this.#making ??= this.#makeUntilCurrent().finally(() => {
      this.#making = undefined
      this.busy = ''
    })
  }

  async #makeUntilCurrent() {
    while (this.open && this.files && !this.current && !this.error) {
      const { id, book } = this.open
      const { changes } = this
      try {
        this.busy = this.pdf ? 'Updating the pages' : 'Reading your book'
        const overview = await this.#client.read($state.snapshot(book))
        if (this.#id !== id) continue
        this.overview = overview
        this.skipped = overview.skipped
        this.notes = overview.notes
        Object.assign(this.open, { title: overview.settings.title, author: overview.settings.author })
        this.#save()
        if (!this.pdf) this.busy = 'Laying out the pages'
        const { pdf, start, cover, shape, skipped, notes } = await this.#client.pdf(Date.now(), false)
        if (this.#id !== id) continue
        this.pdf = { bytes: pdf as Uint8Array<ArrayBuffer>, start, cover, shape }
        this.#made = changes
        this.skipped = [...overview.skipped, ...skipped]
        this.notes = [...overview.notes, ...notes]
      } catch (error) {
        await this.#fail(error as Error)
      }
    }
  }

  /** These pages are on screen now. */
  drew(made: Made) {
    // The first time takes longer, as it has to load the programs too
    if (this.#drawn && this.#drawn !== made && this.current) this.took = performance.now() - this.#changed
    this.#drawn = made
  }

  async #fail(error: Error) {
    this.#made = -1
    this.error = error instanceof Crash ? 'The converter ran out of memory, or crashed. Closing other tabs and apps can help. Any change starts it again.' : error.message
    if (!(error instanceof Crash)) return
    this.#client.stop()
    this.#client = this.#connect()
    if (this.files) await this.#client.open(this.files, this.#name)
  }

  /** Clears an error that stopped the work, and tries again. */
  retry() {
    this.changed(0)
  }

  saveBookFile() {
    const text = writeBookFile($state.snapshot(this.open!.book))
    this.#yaml = text
    offer(new Blob([text], { type: 'text/yaml' }), 'book.yaml')
  }

  async save(kind: keyof typeof DOWNLOADS) {
    this.saving = kind
    try {
      const name = fileName(this.settings.title)
      if (kind === 'epub') {
        const epub = await this.#client.epub($state.snapshot(this.open!.book), Date.now())
        return offer(new Blob([epub as Uint8Array<ArrayBuffer>], { type: 'application/epub+zip' }), `${name}.epub`)
      }
      clearTimeout(this.#timer)
      await this.make()
      if (!this.current || !this.pdf) return
      if (kind === 'pdf') return offer(new Blob([this.pdf.bytes], { type: 'application/pdf' }), `${name}.pdf`)
      if (kind === 'print') {
        const { pdf, pages, bleed, skipped, notes } = await this.#client.pdf(Date.now(), true)
        offer(new Blob([pdf as Uint8Array<ArrayBuffer>], { type: 'application/pdf' }), `${name} (print).pdf`)
        this.#tell(skipped, [`The PDF for print has ${pages} pages, ${bleed ? 'with bleed' : `without bleed${this.overview?.settings.bleed === 'auto' ? ', as no image runs to the edge' : ''}`}. Its cover is a file of its own.`, ...notes])
      } else {
        const { pdf, skipped, notes } = await this.#client.cover(Date.now())
        if (pdf) offer(new Blob([pdf as Uint8Array<ArrayBuffer>], { type: 'application/pdf' }), `${name} (cover).pdf`)
        this.#tell(skipped, notes)
      }
    } catch (error) {
      await this.#fail(error as Error)
    } finally {
      this.saving = undefined
    }
  }

  /** Adds what there is to say about a download to what's there about the pages. */
  #tell(skipped: string[], notes: string[]) {
    this.skipped = [...new Set([...this.skipped, ...skipped])]
    this.notes = [...new Set([...this.notes, ...notes])]
  }

  picture = (path: string): Promise<Uint8Array | undefined> => this.files?.has(path) ? Promise.resolve(this.files.get(path)) : this.#client.picture(path)
}

/** Adds a chapter after the one that usually comes before it. */
function insert(list: ChapterEntry[], file: string, usual: string[]) {
  const previous = usual.slice(0, usual.indexOf(file)).findLast(other => list.some(entry => entry.file === other))
  list.splice(previous === undefined ? 0 : list.findIndex(entry => entry.file === previous) + 1, 0, { file })
}

function offer(file: Blob, name: string) {
  const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(file), download: name })
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
}

export const studio = new Studio()
