// The page's state: the books it remembers, the one that's open, and what the converter makes of it.
import { CONTENTS_PAGE, defaultOrder, fileName, findBarcode, isIgnored, isQuiet, isStory, isText, nameToTitle, orderChapters, withoutRoot, type Files } from '../core/files.ts'
import type { CoverShape } from '../core/cover.ts'
import type { Pdf } from '../core/pdf.ts'
import { complete, findBookFile, SETTINGS, writeBookFile, type BookFile, type ChapterEntry, type Kind, type Placement, type Setting, type SettingKey, type Settings } from '../core/settings.ts'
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
  /** Whether the pages show their margins and the line grid. Left out, that's only for print, and when the text is set on the grid. */
  guides?: boolean
}

/** Whether the pages on screen are the PDF for screens or the files for print. */
export type View = 'screens' | 'print'

/** The finished pages, and what it takes to show them. */
export interface Made extends Pick<Pdf, 'start' | 'cover' | 'shape' | 'outline'> {
  view: View
  bytes: Uint8Array<ArrayBuffer>
  /** The whole cover, which is a file of its own for print. Missing if it has no image. */
  wrap?: { bytes: Uint8Array<ArrayBuffer>, shape: CoverShape }
}

interface Remarks { skipped: string[], notes: string[] }

/** What was made for one of the views, and how many changes that had. */
interface Version { changes: number, made: Made, /** About the pages, and about the cover for print. */ remarks: Remarks[] }

/** How long it waits for more when something changes that takes a while, or that's being typed, in milliseconds. */
const PAUSE = 300

/** The views that a change shows in, and whether it can move all of the text. */
const SHOWS: Record<Setting['reach'], (View | 'text')[]> = { global: ['screens', 'print', 'text'], local: ['screens', 'print'], print: ['print'], epub: [] }

const DOWNLOADS = { epub: 'Making the e-book', pdf: 'Making the PDF', print: 'Making the PDF for print', cover: 'Making the cover for print' }

export interface Notice { text: string, action?: string, run?: () => void }

export interface ChapterRow {
  file: string
  /** As the author set them. */
  entry: ChapterEntry
  title: string
  /** The contents page has none, as it isn't a file. */
  kind?: Kind
  number?: number
  listed?: boolean
  /** The titles of the chapters in it, if there's more than one. */
  inside: string[]
  /** For the contents page: the chapter that it comes before, if that's in the middle of a file. The next row is that file. */
  before?: string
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
  view = $state<View>('screens')
  #versions = $state.raw<Partial<Record<View, Version>>>({})
  /** The pages to show. The ones of the other view stay until these are there. */
  pdf = $derived((this.#versions[this.view] ?? Object.values(this.#versions)[0])?.made)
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
  /** The last of them that shows in each view, and that can move all of the text. */
  #last = $state.raw<Record<View | 'text', number>>({ screens: 0, print: 0, text: 0 })
  current = $derived(this.#has(this.view))
  /** How many of them the worker knows about, or -1 if it has to read the book again anyway. */
  #read = -1
  /** When the wait for new pages started, or 0 if there's nothing to wait for. */
  #since = 0
  /** Whether what's not on the pages yet is only a small part of them. */
  #small = $state(false)
  /** How long it took from the last change until the pages had it, in milliseconds. Small ones are a lot faster. */
  #times = $state.raw<Record<string, number>>({})
  /** What to expect this time. The files for print take about twice as long. */
  took = $derived(this.#times[`${this.view} ${this.#small}`] ?? 2 * (this.#times[`screens ${this.#small}`] ?? 0))
  /** Whether the pages on screen will be replaced in a moment. That starts with the change itself, so that it never looks as if nothing happens. */
  outdated = $derived(this.pdf !== undefined && !this.error && (!this.current || this.#drawn !== this.pdf))
  /** Whether that's done before anyone could read a message about it. */
  quick = $derived(this.outdated && this.#small)
  /** What it's doing, in words. */
  status = $derived(this.saving ? DOWNLOADS[this.saving] : this.busy || (!this.outdated ? '' : this.#drawn ? 'Updating the pages' : 'Laying out the pages'))
  notices = $state.raw<Notice[]>([])
  /** What there was to say about downloads. */
  #told = $state.raw<Remarks[]>([])
  #remarks = $derived([this.overview, ...this.#versions[this.view]?.remarks ?? [], ...this.#told])
  skipped = $derived([...new Set(this.#remarks.flatMap(about => about?.skipped ?? []))])
  notes = $derived([...new Set(this.#remarks.flatMap(about => about?.notes ?? []))])

  #client: Client = this.#connect()
  #timer = 0
  #making = false
  /** Everything that's made waits for what came before it. */
  #queue: Promise<void> = Promise.resolve()

  /** The settings of the open book, with everything the author didn't choose filled in. */
  settings = $derived<Settings>(complete({ ...this.found, ...this.open?.book.settings }))
  #paths = $derived([...this.files?.keys() ?? []].filter(path => !isIgnored(path)))
  #order = $derived(orderChapters(this.#paths, this.open?.book.chapters))
  leftOut = $derived([...this.settings['contents-page'] ? [] : [CONTENTS_PAGE], ...this.#order.leftOut])
  guides = $derived(this.open?.guides ?? (this.view === 'print' || this.settings['page-bottoms'] === 'grid'))
  staleBookFile = $derived(this.#yaml !== undefined && this.open !== undefined && writeBookFile($state.snapshot(this.open.book)) !== this.#yaml)

  chapters = $derived.by(() => this.#order.chapters.map((entry): ChapterRow => {
    const sections = this.#sectionsOf(entry.file)
    const [first] = sections
    const one = sections.length === 1
    return {
      file: entry.file, entry: this.#order.exact.find(({ file }) => file === entry.file)!,
      title: one ? first!.title : nameToTitle(entry.file),
      kind: one ? first!.kind : entry.kind, number: one ? first!.number : undefined, listed: first?.listed ?? true,
      inside: one ? [] : sections.map(titleOf),
    }
  }))
  /** The chapters, and the contents page in its place if there is one. */
  rows = $derived.by((): ChapterRow[] => {
    if (!this.settings['contents-page'] || (this.overview && !this.overview.contents)) return this.chapters
    const { contentsAt } = this.#order
    const place = contentsAt ?? this.#usualPlace(this.chapters)
    const sections = this.#sectionsOf(contentsAt === undefined ? this.chapters[place]?.file : undefined)
    const next = sections.findIndex(({ afterContents }) => afterContents)
    const contents = { file: CONTENTS_PAGE, entry: { file: CONTENTS_PAGE }, title: this.overview?.contents ?? 'Contents', inside: [], ...next > 0 && { before: titleOf(sections[next]!) } }
    return this.chapters.toSpliced(place, 0, contents)
  })

  /** Details that were in the text itself, or came from the folder's name. */
  get found(): Partial<Settings> {
    const { title, subtitle, author, language, publisher, rights, date, description, 'back-cover': back, barcode } = this.overview?.settings ?? {}
    return Object.fromEntries(Object.entries({ title, subtitle, author, language, publisher, rights, date, description, 'back-cover': back, barcode }).filter(([, value]) => value))
  }

  /** Whether the pages of a view have every change that shows in it, or that can move all of the text. */
  #has(view: View, kind: View | 'text' = view): boolean {
    return (this.#versions[view]?.changes ?? -1) >= this.#last[kind]
  }

  #sectionsOf = (file?: string) => file === undefined ? [] : this.overview?.sections.filter(section => section.file === file) ?? []

  /** Where the contents page goes in a list, if nobody moved it. */
  #usualPlace(list: { file: string }[]): number {
    const place = list.findIndex(({ file }) => {
      const sections = this.#sectionsOf(file)
      return sections.length ? sections.some(({ afterContents }) => afterContents) : !isQuiet(this.#order.chapters.find(entry => entry.file === file)!.kind)
    })
    return place < 0 ? list.length : place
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
      const before = this.#id
      if (!this.open || this.files) this.#id = known?.id ?? this.#create(folder)
      if (this.#id !== before) this.view = 'screens'
      this.open!.folder = folder
      this.#name = name
      this.files = files
      this.#clear()
      this.#yaml = undefined
    }

    const saved = this.open!
    const before = $state.snapshot(saved.book)
    // Whoever adds an image of the barcode wants that one, even if the folder has another
    const barcode = addition && findBarcode([...files.keys()].filter(path => !isIgnored(path)))
    if (barcode) saved.book.settings.barcode = barcode
    if (yaml) this.#useBookFile(yaml, before)
    else if (!addition && saved.book.chapters) this.#addNewChapters(chapters, saved)
    if (!addition) saved.files = chapters
    saved.opened = Date.now()
    await this.#client.open(this.files!, this.#name)
    this.changed('global', 0)
  }

  #create(folder: string): string {
    const id = crypto.randomUUID()
    this.books.push({ id, folder, title: '', author: '', opened: 0, book: { settings: {} }, files: [] })
    return id
  }

  #useBookFile(yaml: BookFile, before: BookFile) {
    if (yaml.chapters) {
      // The page needs the exact paths, which book.yaml can be loose about
      const { exact, missing } = orderChapters(this.#paths, yaml.chapters)
      yaml.chapters = exact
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
    const usual = defaultOrder(files)
    const list = book.chapters!.filter(({ file }) => file === CONTENTS_PAGE || files.includes(file))
    const fresh = usual.map(({ file }) => file).filter(file => !known.includes(file) && !list.some(entry => entry.file === file))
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
    this.files = undefined
    this.view = 'screens'
    this.notices = []
    this.#clear()
  }

  /** Forgets everything that was made. */
  #clear() {
    this.overview = this.#drawn = undefined
    this.#versions = {}
    this.#read = -1
    this.#told = []
    this.#times = {}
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
    const { type, options, reach } = SETTINGS.find(setting => setting.key === key)!
    const typed = type === 'long' || (type === 'text' && !options)
    this.changed(reach, typed ? PAUSE : undefined)
  }

  /** Goes back to the look as it comes, but keeps what the book is called and who wrote it. */
  resetLook(keys: SettingKey[]) {
    for (const key of keys) delete this.open!.book.settings[key]
    this.changed()
  }

  /** Changes the list as it's on screen. */
  arrange(change: (list: ChapterEntry[]) => void) {
    const list = this.rows.map(({ entry }) => ({ ...entry }))
    change(list)
    // Every row stays where it is on screen, but the contents page isn't written down if that's where it would be anyway
    const place = list.findIndex(({ file }) => file === CONTENTS_PAGE)
    if (place === this.#usualPlace(list.filter(({ file }) => file !== CONTENTS_PAGE))) list.splice(place, 1)
    this.#list(list)
  }

  leaveOut(file: string) {
    if (file === CONTENTS_PAGE) this.set('contents-page', false)
    else this.#list(this.#order.exact.filter(entry => entry.file !== file))
  }

  putBack(file: string) {
    if (file === CONTENTS_PAGE) return this.set('contents-page')
    const list = [...this.#order.exact]
    insert(list, file, defaultOrder(this.#paths))
    this.#list(list)
  }

  #list(chapters: ChapterEntry[]) {
    this.open!.book.chapters = chapters
    this.changed()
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

  /** Shows the PDF for screens, or the files for print. */
  look(view: View) {
    this.view = view
    this.error = ''
    this.#wait()
    void this.make()
  }

  changed(reach: Setting['reach'] = 'global', delay = reach === 'global' ? PAUSE : 0) {
    this.changes++
    this.#last = { ...this.#last, ...Object.fromEntries(SHOWS[reach].map(kind => [kind, this.changes])) }
    this.#wait()
    this.#told = []
    this.error = ''
    this.#save()
    clearTimeout(this.#timer)
    this.#timer = window.setTimeout(() => void this.make(), delay)
  }

  /** From now on, the pages may be out of date. */
  #wait() {
    this.#small = this.#has(this.view, 'text')
    this.#since = this.current ? 0 : performance.now()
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

  /** Makes the pages of a view, again if something changes meanwhile, for as long as anyone wants them. */
  make(view = this.view, wanted = () => this.view === view): Promise<void> {
    return this.#queue = this.#queue.then(async () => {
      this.#making = true
      while (this.open && this.files && this.engines === 'ready' && !this.error && (this.#read !== this.changes || !this.#has(view)) && wanted()) {
        await this.#makeOnce(view, this.open).catch(error => this.#fail(error))
      }
      this.#making = false
      this.busy = ''
    })
  }

  async #makeOnce(view: View, { id, book }: SavedBook) {
    const { changes } = this
    const due = !this.#has(view)
    if (this.#read !== changes) {
      if (due) this.busy = this.pdf ? 'Updating the pages' : 'Reading your book'
      const overview = await this.#client.read($state.snapshot(book))
      if (this.#id !== id) return
      this.#read = changes
      this.overview = overview
      Object.assign(this.open!, { title: overview.settings.title, author: overview.settings.author })
      this.#save()
    }
    if (!due) return
    const print = view === 'print'
    this.busy = this.#versions[view] ? 'Updating the pages' : `Laying out the pages${print ? ' for print' : ''}`
    const { pdf, pages, bleed, start, cover, shape, outline, skipped, notes } = await this.#client.pdf(Date.now(), print)
    const around = print ? await this.#client.cover(Date.now()) : undefined
    if (this.#id !== id) return
    const wrap = around?.pdf && { bytes: around.pdf as Uint8Array<ArrayBuffer>, shape: around.shape }
    if (print) notes.unshift(`The PDF for print has ${pages} pages, ${bleed ? 'with bleed' : `without bleed${this.overview!.settings.bleed === 'auto' ? ', as no image runs to the edge' : ''}`}.${wrap ? ' Its cover is a file of its own.' : ''}`)
    const made = { view, bytes: pdf as Uint8Array<ArrayBuffer>, start, cover, shape, outline, ...wrap && { wrap } }
    this.#versions = { ...this.#versions, [view]: { changes, made, remarks: [{ skipped, notes }, ...around ? [{ skipped: around.skipped, notes: around.notes }] : []] } }
  }

  /** These pages are on screen now. */
  drew(made: Made) {
    if (this.#since && this.current && made === this.pdf) {
      // The first time takes longer, as it has to load the programs too
      if (this.#drawn) this.#times = { ...this.#times, [`${this.view} ${this.#small}`]: performance.now() - this.#since }
      this.#since = 0
    }
    this.#drawn = made
  }

  async #fail(error: Error) {
    this.error = error instanceof Crash ? 'The converter ran out of memory, or crashed. Closing other tabs and apps can help. Any change starts it again.' : error.message
    if (!(error instanceof Crash)) return
    this.#read = -1
    this.#client.stop()
    this.#client = this.#connect()
    if (this.files) await this.#client.open(this.files, this.#name)
  }

  /** Clears an error that stopped the work, and tries again. */
  retry() {
    this.changed('global', 0)
  }

  saveBookFile() {
    const text = writeBookFile($state.snapshot(this.open!.book))
    this.#yaml = text
    offer(new Blob([text], { type: 'text/yaml' }), 'book.yaml')
  }

  async save(kind: keyof typeof DOWNLOADS) {
    const id = this.#id
    this.saving = kind
    try {
      const name = fileName(this.settings.title)
      if (kind === 'epub') {
        const epub = await this.#client.epub($state.snapshot(this.open!.book), Date.now())
        return offer(new Blob([epub as Uint8Array<ArrayBuffer>], { type: 'application/epub+zip' }), `${name}.epub`)
      }
      clearTimeout(this.#timer)
      const view = kind === 'pdf' ? 'screens' : 'print'
      await this.make(view, () => this.#id === id)
      const version = this.#versions[view]
      if (this.#id !== id || this.error || !version) return
      const bytes = kind === 'cover' ? version.made.wrap?.bytes : version.made.bytes
      if (bytes) offer(new Blob([bytes], { type: 'application/pdf' }), `${name}${kind === 'pdf' ? '' : ` (${kind})`}.pdf`)
      this.#told = [...this.#told, version.remarks[kind === 'cover' ? 1 : 0]!]
      if (this.view !== view) void this.make()
    } catch (error) {
      await this.#fail(error as Error)
    } finally {
      this.saving = undefined
    }
  }

  picture = (path: string): Promise<Uint8Array | undefined> => this.files?.has(path) ? Promise.resolve(this.files.get(path)) : this.#client.picture(path)
}

const titleOf = ({ title, number }: Overview['sections'][number]) => title || `Chapter ${number}`

/** Adds a chapter after the one that usually comes before it. */
function insert(list: ChapterEntry[], file: string, usual: { file: string, kind: Kind }[]) {
  const at = usual.findIndex(entry => entry.file === file)
  const isListed = (entry: { file: string }) => list.some(({ file }) => file === entry.file)
  const previous = usual.slice(0, at).findLast(isListed)
  let place = previous ? list.findIndex(({ file }) => file === previous.file) + 1 : 0
  // A foreword or chapter one goes after the contents page, unless that's somewhere at the back
  const before = list.slice(0, place)
  if (list[place]?.file === CONTENTS_PAGE && !isQuiet(usual[at]!.kind) && !usual.some(({ file, kind }) => isStory(kind) && before.some(entry => entry.file === file))) place++
  list.splice(place, 0, { file })
}

function offer(file: Blob, name: string) {
  const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(file), download: name })
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000)
}

export const studio = new Studio()
