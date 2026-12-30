// Writes SETTINGS.md (npm run settings) from the table in settings.ts. A test checks that it's up to date.
import { writeFileSync } from 'node:fs'
import { FAMILIES } from '../src/core/fonts.ts'
import { KINDS, LOOKS, SETTINGS, type Placement, type Setting } from '../src/core/settings.ts'

const PLACES: Record<Placement, string> = {
  'in the text': 'where it is in the text',
  'text area': 'on a page of its own, inside the margins, with the header and the page number',
  'full page': 'on a page of its own, to the edges of the paper',
  'double page': 'across two pages, to the edges of the paper',
  'leave out': 'nowhere',
}

const code = (value: unknown) => `\`${value}\``
const cell = (text: string) => text.replaceAll('|', '\\|')

function values({ key, group, type, options, min, max }: Setting): string {
  if (type === 'toggle') return '`true` or `false`'
  if (type === 'font') return 'The name of a font'
  if (type === 'image' && options) return `The name of an image, or ${options.map(([value, label]) => `${code(value)} (${label[0]!.toLowerCase()}${label.slice(1)})`).join(', ')}`
  if (type === 'image') return 'The name of an image, or `none`'
  if (type === 'length') return group === 'For print' ? 'A length, such as `0.5in` or `12mm`' : 'A length, such as `0.5in`, `12mm` or `1.5em`'
  if (type === 'size') return 'A size, such as `11pt`'
  if (type === 'number') return `${min} to ${max}`
  if (key === 'language') return 'The code of a language, such as `fr` or `en-GB`'
  return options?.map(([value, label]) => code(value) + (key === 'page-size' || label.toLowerCase() === value.replace('-', ' ').toLowerCase() ? '' : ` (${label[0]!.toLowerCase()}${label.slice(1)})`)).join(', ') ?? 'Text'
}

const row = (setting: Setting) => `| ${code(setting.key)} | ${cell([`${setting.label}.`, setting.help].filter(Boolean).join(' '))} | ${cell(values(setting))} | ${setting.default === '' ? '' : code(setting.default)} |`
const groups = [...Map.groupBy(SETTINGS, ({ group }) => group)]

export const settingsPage = () => `# Settings

These go in a file called \`book.yaml\`, in the folder with your chapters. They're all optional. The web page can write the file for you, and so can \`ebook-conversion my-novel --init\`.

\`\`\`yaml
title: The Adventures of Sherlock Holmes
author: Arthur Conan Doyle
language: en-GB
look: classic
page-size: A5

# Without this list, chapters go in the order of their file names, with 2 before 10.
# With it, only the files in the list are in the book.
chapters:
  - dedication.md
  - contents page
  - a-scandal-in-bohemia.md
  - file: the-red-headed-league.md
    title: The Red-Headed League
    kind: unnumbered
    contents: false

images:
  images/map.png: full page
\`\`\`

Most settings are about the PDF. In an e-book, the reader's own app decides on the font and the size.

## Chapters

\`title\` replaces the title in the text, \`contents: false\` leaves a chapter out of the table of contents, and \`kind\` can be:

${Object.entries(KINDS).map(([kind, label]) => `- ${code(kind)}: ${label.toLowerCase()}`).join('\n')}

Without a \`kind\`, the name of the file or its title decides. \`dedication.md\` is a dedication, \`part-one.md\` a part title and \`about-the-author.md\` back matter.

\`contents page\` is where the contents page goes. If it isn't in the list, that's after the copyright, the dedication and the epigraph. An e-book always has it before the start of the story, as Amazon asks for that.

## Images

Under \`images\`, each image can be:

${Object.entries(PLACES).map(([placement, where]) => `- ${code(placement)}: ${where}`).join('\n')}

You can also say so in the text, with \`![A map](map.png){.text-area}\`, \`{.full-page}\` or \`{.double-page}\`, or in the name of the file, such as \`map-full-page.png\`.

## Looks

${Object.entries(LOOKS).map(([look, { summary }]) => `- ${code(look)}: ${summary}`).join('\n')}

A look changes the defaults below, and your own settings change the look.

## Fonts

${FAMILIES.map(({ family, summary }) => `- ${family}: ${summary}`).join('\n')}

To use another one, put its \`.ttf\` or \`.otf\` files in the book's folder, and use its name. Any font in the folder also stands in for characters that the others don't have, such as emoji.

${groups.map(([group, settings]) => `## ${group}\n\n| Setting | What it does | Values | Standard |\n| --- | --- | --- | --- |\n${settings.map(row).join('\n')}`).join('\n\n')}
`

if (import.meta.main) writeFileSync(new URL('../SETTINGS.md', import.meta.url), settingsPage())
