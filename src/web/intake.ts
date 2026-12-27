// Reads what someone drops or chooses: a folder, a few files, or a .zip.
import { unzipSync } from 'fflate'
import { isIgnored, isUseful, withoutRoot, type Files } from '../core/files.ts'

export interface Intake {
  files: Files
  /** Advice about files that look like chapters, but can't be used. */
  advice: string[]
}

const ADVICE: [RegExp, string][] = [
  [/\.doc$/i, 'is an old Word file. Open it in Word, and save it as a Word Document (.docx).'],
  [/\.(pages|odt|rtf|wps)$/i, 'isn\'t a file I can read. Open it, and save or export it as Word (.docx).'],
  [/\.txt$/i, 'is plain text. If it\'s a chapter, change the end of its name from .txt to .md.'],
]

async function add(intake: Intake, path: string, file: File) {
  if (/\.zip$/i.test(path)) {
    const entries = unzipSync(new Uint8Array(await file.arrayBuffer()), { filter: ({ name }) => isUseful(name.replace(/^[^/]*\//, '')) || isUseful(name) })
    const { files, name } = withoutRoot(new Map(Object.entries(entries)))
    for (const [inside, bytes] of files) if (isUseful(inside)) intake.files.set(`${name || path.replace(/\.zip$/i, '')}/${inside}`, bytes)
    return
  }
  // The name of the folder itself isn't part of the path yet, so book.yaml is one level down
  if (isUseful(path) || isUseful(path.replace(/^[^/]*\//, ''))) intake.files.set(path, new Uint8Array(await file.arrayBuffer()))
  else if (!isIgnored(path)) {
    const [, advice] = ADVICE.find(([pattern]) => pattern.test(path)) ?? []
    if (advice) intake.advice.push(`${path.split('/').at(-1)} ${advice}`)
  }
}

export async function fromInput(list: Iterable<File>): Promise<Intake> {
  const intake: Intake = { files: new Map(), advice: [] }
  for (const file of list) await add(intake, file.webkitRelativePath || file.name, file)
  return intake
}

export async function fromDrop(data: DataTransfer): Promise<Intake> {
  const intake: Intake = { files: new Map(), advice: [] }
  // These are only available until the first await. Files that aren't on the disk, such as an image from another program, don't work as an entry.
  const dropped = [...data.items].filter(({ kind }) => kind === 'file').map(item => {
    const entry = item.webkitGetAsEntry()
    return entry?.isDirectory ? entry : item.getAsFile()
  })
  const visit = async (entry: FileSystemEntry) => {
    const path = entry.fullPath.replace(/^\//, '')
    if (entry.isFile) {
      await add(intake, path, await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject)))
    } else if (!isIgnored(`${path.replace(/^[^/]*\/?/, '')}/x.md`)) { // Whatever the outer folder is called, it's the book
      const reader = (entry as FileSystemDirectoryEntry).createReader()
      // Browsers give at most 100 at a time
      for (;;) {
        const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject))
        if (!batch.length) break
        for (const inside of batch) await visit(inside)
      }
    }
  }
  for (const item of dropped) {
    if (item instanceof File) await add(intake, item.name, item)
    else if (item) await visit(item)
  }
  return intake
}

const SAMPLE = import.meta.glob<string>('../../sample/**/*', { query: '?url', import: 'default', eager: true })

export async function sample(): Promise<Intake> {
  const files = await Promise.all(Object.entries(SAMPLE).map(async ([path, url]) => [path.replace('../../', ''), new Uint8Array(await (await fetch(url)).arrayBuffer())] as const))
  return { files: new Map(files), advice: [] }
}
