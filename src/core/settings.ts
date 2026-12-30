// Every book setting, in one table. It checks book.yaml, builds the form on the web page and documents itself.
import { isMap, isScalar, parseDocument, stringify, YAMLParseError } from 'yaml'
import { isBookFile, type Files } from './files.ts'

export type Kind = 'copyright' | 'dedication' | 'epigraph' | 'front' | 'part' | 'chapter' | 'unnumbered' | 'back'

export const KINDS: Record<Kind, string> = {
  copyright: 'Copyright page',
  dedication: 'Dedication',
  epigraph: 'Epigraph',
  front: 'Front matter',
  part: 'Part title',
  chapter: 'Chapter',
  unnumbered: 'Chapter without a number',
  back: 'Back matter',
}

export type Placement = 'in the text' | 'text area' | 'full page' | 'double page' | 'leave out'

export const PLACEMENTS: Placement[] = ['in the text', 'text area', 'full page', 'double page', 'leave out']

/** One line of the chapter list in book.yaml. Only `file` is required. */
export interface ChapterEntry { file: string, title?: string, kind?: Kind, contents?: boolean }

export interface Settings {
  'title': string
  'subtitle': string
  'author': string
  'language': string
  'cover': string
  'publisher': string
  'rights': string
  'isbn': string
  'date': string
  'description': string
  'series': string
  'series-number': string

  'look': string

  'page-size': string
  'margin-inside': string
  'margin-outside': string
  'margin-top': string
  'margin-bottom': string
  'chapters-start-on': string
  'page-bottoms': string

  'font': string
  'font-size': string
  'line-height': number
  'justify': boolean
  'hyphenate': boolean
  'paragraph-indent': string
  'paragraph-spacing': number
  'avoid-single-lines': boolean
  'smart-quotes': boolean
  'ligatures': boolean
  'old-style-numbers': boolean
  'hanging-punctuation': boolean

  'chapter-number': string
  'chapter-number-dashes': boolean
  'chapter-number-position': string
  'chapter-number-size': string
  'chapter-font': string
  'chapter-title-size': string
  'chapter-title-style': string
  'chapter-align': string
  'chapter-space-above': number
  'chapter-space-below': number
  'drop-caps': boolean
  'drop-cap-lines': number
  'drop-cap-font': string
  'opening-line-small-caps': boolean
  'opening-small-caps': number

  'scene-break': string
  'scene-break-size': string

  'header-left-page': string
  'header-right-page': string
  'header-align': string
  'header-style': string
  'footer-left-page': string
  'footer-right-page': string
  'page-numbers': string
  'header-size': string
  'header-from-top': string
  'footer-from-bottom': string
  'front-matter-numbers': string
  'back-matter-numbers': string

  'title-page': boolean
  'half-title-page': boolean
  'copyright-position': string
  'contents-page': boolean
  'contents-title': string
  'contents-extras': boolean
  'contents-dots': boolean

  'image-captions': boolean
  'image-headers': boolean
  'screen-dpi': number

  'bleed': string
  'cover-image-bleed': string
  'crop-marks': boolean
  'paper': string
  'spine-width': string
  'back-cover': string
  'barcode': string
}

export type SettingKey = keyof Settings

export interface Setting {
  key: SettingKey
  group: string
  /**
   * What has to be laid out again when it changes. `global`: all of the text, as it can move. `local`: only what it's
   * about, such as the headers or the contents page, unless that turns out to move the text after all. `print`: the
   * same, but only in the files for print. `epub`: nothing, as only the e-book has it.
   */
  reach: 'global' | 'local' | 'print' | 'epub'
  label: string
  help?: string
  /** `length` needs a unit, `size` is in points without one, `image` is a file, `running` a header or footer, `break` a scene break. */
  type: 'text' | 'long' | 'toggle' | 'number' | 'length' | 'size' | 'choice' | 'font' | 'image' | 'running' | 'break'
  default: string | number | boolean
  options?: [value: string, label: string][]
  min?: number
  max?: number
  step?: number
  /** Tucked away under "More options" on the web page. */
  more?: boolean
  /** On the web page, two of these in a row go next to each other. */
  half?: boolean
  /** Whether it makes a difference, given the others. If not, the web page greys it out. */
  applies?: (settings: Settings) => boolean
}

const RUNNING: Setting['options'] = [['none', 'Nothing'], ['title', 'Book title'], ['author', 'Author'], ['chapter', 'Chapter title']]

export const SETTINGS: Setting[] = [
  { key: 'title', group: 'Book', reach: 'local', label: 'Title', type: 'text', default: '' },
  { key: 'subtitle', group: 'Book', reach: 'local', label: 'Subtitle', type: 'text', default: '', more: true },
  { key: 'author', group: 'Book', reach: 'local', label: 'Author', type: 'text', default: '' },
  { key: 'language', group: 'Book', reach: 'global', label: 'Language', type: 'text', default: 'en', options: [
    ['en', 'English'], ['en-GB', 'English (UK)'], ['en-US', 'English (US)'], ['fr', 'French'], ['de', 'German'], ['es', 'Spanish'], ['it', 'Italian'], ['pt-PT', 'Portuguese'], ['pt-BR', 'Portuguese (Brazil)'],
    ['nl', 'Dutch'], ['sv', 'Swedish'], ['da', 'Danish'], ['nb', 'Norwegian'], ['fi', 'Finnish'], ['pl', 'Polish'], ['cs', 'Czech'], ['ga', 'Irish'],
  ], help: 'Decides where words are hyphenated, and the style of quote marks.' },
  { key: 'cover', group: 'Book', reach: 'local', label: 'Cover image', type: 'image', default: '', help: 'The image to use as the cover, or "none". Leave it empty to use the one named cover, or the only image that no chapter uses.' },
  { key: 'publisher', group: 'Book', reach: 'local', label: 'Publisher', type: 'text', default: '', more: true, help: 'Shown at the foot of the title page.' },
  { key: 'rights', group: 'Book', reach: 'local', label: 'Copyright line', type: 'text', default: '', more: true, help: 'For example: © 2026 Jane Smith. Makes a copyright page if you don\'t have one.' },
  { key: 'isbn', group: 'Book', reach: 'local', label: 'ISBN-13', type: 'text', default: '', more: true, help: 'The number that starts with 978 or 979. If your book also has an ISBN-10, that\'s the same number written the older way. You only need one of them, and both give the same barcode.' },
  { key: 'date', group: 'Book', reach: 'local', label: 'Publication date', type: 'text', default: '', more: true, help: 'A year, or a full date like 2026-12-27.' },
  { key: 'description', group: 'Book', reach: 'local', label: 'Description', type: 'long', default: '', more: true, help: 'The blurb. E-book libraries show it, and it goes on the back of the cover for print.' },
  { key: 'series', group: 'Book', reach: 'epub', label: 'Series', type: 'text', default: '', more: true },
  { key: 'series-number', group: 'Book', reach: 'epub', label: 'Number in the series', type: 'text', default: '', more: true },

  { key: 'look', group: 'Look', reach: 'global', label: 'Look', type: 'choice', default: 'standard', options: [['standard', 'Standard'], ['classic', 'Classic'], ['modern', 'Modern'], ['large-print', 'Large print']], help: 'A starting point. Anything else you set changes it.' },

  { key: 'page-size', group: 'Page', reach: 'global', label: 'Page size', type: 'choice', default: '5x8in', options: [
    ['4.25x6.87in', '4.25 × 6.87 in (mass market)'], ['5x8in', '5 × 8 in'], ['129x198mm', '129 × 198 mm (UK paperback)'], ['5.25x8in', '5.25 × 8 in'],
    ['5.5x8.5in', '5.5 × 8.5 in'], ['A5', 'A5, 148 × 210 mm'], ['6x9in', '6 × 9 in'], ['A4', 'A4, 210 × 297 mm'],
  ], help: 'Or any other size, such as 140x210mm.' },
  { key: 'chapters-start-on', group: 'Page', reach: 'global', label: 'Chapters start on', type: 'choice', default: 'any', options: [['any', 'The next page'], ['right', 'A right-hand page'], ['left', 'A left-hand page']] },
  { key: 'page-bottoms', group: 'Page', reach: 'global', label: 'Bottoms of pages', type: 'choice', default: 'flush', options: [['flush', 'Always level'], ['grid', 'On a line grid'], ['ragged', 'Leave them uneven']], help: 'Pages can end up a line short to avoid stranding a single line. "Always level" fills them again by adjusting the spacing very slightly. "On a line grid" does too, but only when the lines on facing pages still line up.' },
  { key: 'margin-inside', group: 'Page', reach: 'global', label: 'Inside margin (the gutter)', type: 'length', default: 'auto', more: true, help: 'The edge at the spine. "auto" suits the page size.' },
  { key: 'margin-outside', group: 'Page', reach: 'global', label: 'Outside margin', type: 'length', default: 'auto', more: true },
  { key: 'margin-top', group: 'Page', reach: 'global', label: 'Top margin', type: 'length', default: 'auto', more: true },
  { key: 'margin-bottom', group: 'Page', reach: 'global', label: 'Bottom margin', type: 'length', default: 'auto', more: true },

  { key: 'font', group: 'Text', reach: 'global', label: 'Font', type: 'font', default: 'Merriweather', help: 'One of the built-in fonts, or one of your own: put its .ttf or .otf files in the book\'s folder.' },
  { key: 'font-size', group: 'Text', reach: 'global', label: 'Font size', type: 'size', default: '9pt' },
  { key: 'line-height', group: 'Text', reach: 'global', label: 'Line spacing', type: 'number', default: 1.4, min: 1, max: 2.5, step: 0.05 },
  { key: 'justify', group: 'Text', reach: 'global', label: 'Justify the text', type: 'toggle', default: true, help: 'Straight edges on both sides.' },
  { key: 'paragraph-indent', group: 'Text', reach: 'global', label: 'Paragraph indent', type: 'length', default: '0.4in' },
  { key: 'hyphenate', group: 'Text', reach: 'global', label: 'Hyphenate long words', type: 'toggle', default: true, more: true },
  { key: 'paragraph-spacing', group: 'Text', reach: 'global', label: 'Space between paragraphs, in lines', type: 'number', default: 0, min: 0, max: 3, step: 0.5, more: true },
  { key: 'avoid-single-lines', group: 'Text', reach: 'global', label: 'Never leave a single line on a page', type: 'toggle', default: true, more: true, help: 'Also known as widows and orphans.' },
  { key: 'smart-quotes', group: 'Text', reach: 'global', label: 'Curly quotes and proper dashes', type: 'toggle', default: true, more: true, help: 'Turns "straight" quotes into “curly” ones, -- into – and --- into —.' },
  { key: 'ligatures', group: 'Text', reach: 'global', label: 'Ligatures', type: 'toggle', default: true, more: true, help: 'Joined letters, such as fi and fl.' },
  { key: 'old-style-numbers', group: 'Text', reach: 'global', label: 'Old-style numbers', type: 'toggle', default: true, more: true, help: 'Numbers with tails, which sit better in running text.' },
  { key: 'hanging-punctuation', group: 'Text', reach: 'global', label: 'Hang punctuation in the margin', type: 'toggle', default: true, more: true, help: 'Lets commas and hyphens at the end of a line poke out slightly, so the edge looks straighter.' },

  { key: 'chapter-number', group: 'Chapter openings', reach: 'local', label: 'Chapter number', type: 'choice', default: 'Chapter One', options: [['none', 'No number'], ['Chapter One', 'Chapter One'], ['Chapter 1', 'Chapter 1'], ['Chapter I', 'Chapter I'], ['One', 'One'], ['1', '1'], ['I', 'I']] },
  { key: 'chapter-number-position', group: 'Chapter openings', reach: 'global', label: 'Where the number goes', type: 'choice', default: 'above', options: [['above', 'On its own line, above the title'], ['beside', 'On the same line as the title']] },
  { key: 'chapter-title-size', group: 'Chapter openings', reach: 'local', label: 'Title size', type: 'size', default: '26pt', half: true },
  { key: 'chapter-number-size', group: 'Chapter openings', reach: 'local', label: 'Number size', type: 'size', default: '18pt', half: true },
  { key: 'chapter-title-style', group: 'Chapter openings', reach: 'local', label: 'Title style', type: 'choice', default: 'bold', options: [['regular', 'Regular'], ['bold', 'Bold'], ['italic', 'Italic'], ['small-caps', 'Small capitals'], ['capitals', 'Capitals']] },
  { key: 'chapter-space-above', group: 'Chapter openings', reach: 'global', label: 'Space above the title, in lines', type: 'number', default: 6, min: 0, max: 30, step: 1 },
  { key: 'chapter-space-below', group: 'Chapter openings', reach: 'global', label: 'Space below the title, in lines', type: 'number', default: 4, min: 0, max: 30, step: 1 },
  { key: 'drop-caps', group: 'Chapter openings', reach: 'global', label: 'Start chapters with a drop cap', type: 'toggle', default: true, help: 'A large first letter.' },
  { key: 'drop-cap-lines', group: 'Chapter openings', reach: 'global', label: 'Drop cap height, in lines', type: 'number', default: 3, min: 2, max: 6, step: 1, half: true, applies: settings => settings['drop-caps'] },
  { key: 'drop-cap-font', group: 'Chapter openings', reach: 'global', label: 'Drop cap font', type: 'font', default: '', half: true, applies: settings => settings['drop-caps'], help: 'Leave it empty to use the same font as the text.' },
  { key: 'opening-line-small-caps', group: 'Chapter openings', reach: 'global', label: 'Opening line in small capitals', type: 'toggle', default: false, help: 'The whole first line of each chapter, instead of a number of words.' },
  { key: 'opening-small-caps', group: 'Chapter openings', reach: 'global', label: 'Opening words in small capitals', type: 'number', default: 0, min: 0, max: 12, step: 1, applies: settings => !settings['opening-line-small-caps'], help: 'How many words of the first line to set in small capitals. Some fonts don\'t have them.' },
  { key: 'chapter-font', group: 'Chapter openings', reach: 'global', label: 'Title font', type: 'font', default: '', more: true, help: 'Leave it empty to use the same font as the text.' },
  { key: 'chapter-align', group: 'Chapter openings', reach: 'local', label: 'Title position', type: 'choice', default: 'center', options: [['center', 'Centred'], ['left', 'Left'], ['right', 'Right']], more: true },
  { key: 'chapter-number-dashes', group: 'Chapter openings', reach: 'local', label: 'Dashes around the number', type: 'toggle', default: true, more: true, help: '— Chapter One —' },

  { key: 'scene-break', group: 'Scene breaks', reach: 'local', label: 'Between scenes', type: 'break', default: '❧  ❧  ❧', options: [['❧  ❧  ❧', '❧  ❧  ❧'], ['❦', '❦'], ['*  *  *', '*  *  *'], ['•  •  •', '•  •  •'], ['~', '~'], ['line', 'A short line'], ['blank', 'Blank space']], help: 'Or any text you like, or an image from the book\'s folder.' },
  { key: 'scene-break-size', group: 'Scene breaks', reach: 'local', label: 'Size', type: 'size', default: '7pt', more: true },

  { key: 'header-left-page', group: 'Headers, footers and page numbers', reach: 'local', label: 'Top of left-hand pages', type: 'running', default: 'title', options: RUNNING },
  { key: 'header-right-page', group: 'Headers, footers and page numbers', reach: 'local', label: 'Top of right-hand pages', type: 'running', default: 'chapter', options: RUNNING },
  { key: 'page-numbers', group: 'Headers, footers and page numbers', reach: 'local', label: 'Page numbers', type: 'choice', default: 'bottom-center', options: [['bottom-center', 'Bottom, centred'], ['bottom-outside', 'Bottom, outside edge'], ['top-outside', 'Top, outside edge'], ['none', 'None']] },
  { key: 'header-size', group: 'Headers, footers and page numbers', reach: 'local', label: 'Size of the text', type: 'size', default: '0.85em', help: 'Of the headers, footers and page numbers. 0.85em is 85% of the size of the book\'s text. Or give a size, such as 8pt.' },
  { key: 'header-align', group: 'Headers, footers and page numbers', reach: 'local', label: 'Header position', type: 'choice', default: 'center', options: [['center', 'Centred'], ['outside', 'Outside edge'], ['inside', 'Inside edge']], more: true },
  { key: 'header-style', group: 'Headers, footers and page numbers', reach: 'local', label: 'Header style', type: 'choice', default: 'regular', options: [['regular', 'Regular'], ['italic', 'Italic'], ['small-caps', 'Small capitals'], ['capitals', 'Capitals']], more: true },
  { key: 'footer-left-page', group: 'Headers, footers and page numbers', reach: 'local', label: 'Bottom of left-hand pages', type: 'running', default: 'none', options: RUNNING, more: true },
  { key: 'footer-right-page', group: 'Headers, footers and page numbers', reach: 'local', label: 'Bottom of right-hand pages', type: 'running', default: 'none', options: RUNNING, more: true },
  { key: 'header-from-top', group: 'Headers, footers and page numbers', reach: 'local', label: 'Space above the headers', type: 'length', default: 'auto', more: true, help: 'From the edge of the page, such as 0.4in. "auto" keeps them two lines above the text, or a little closer if the margin is small.' },
  { key: 'footer-from-bottom', group: 'Headers, footers and page numbers', reach: 'local', label: 'Space below the footers', type: 'length', default: 'auto', more: true, help: 'From the edge of the page, such as 0.6in. "auto" keeps them two and a half lines below the text, or a little closer if the margin is small.' },
  { key: 'front-matter-numbers', group: 'Headers, footers and page numbers', reach: 'local', label: 'Page numbers before chapter one', type: 'choice', default: 'none', options: [['none', 'None'], ['roman', 'i, ii, iii']], more: true },
  { key: 'back-matter-numbers', group: 'Headers, footers and page numbers', reach: 'local', label: 'Page numbers after the last chapter', type: 'choice', default: 'none', options: [['none', 'None'], ['continue', 'Keep counting']], more: true },

  { key: 'title-page', group: 'Title, copyright and contents pages', reach: 'local', label: 'Title page', type: 'toggle', default: true },
  { key: 'half-title-page', group: 'Title, copyright and contents pages', reach: 'local', label: 'Half-title page', type: 'toggle', default: false, more: true, help: 'A first page with just the title, as many printed novels have.' },
  { key: 'copyright-position', group: 'Title, copyright and contents pages', reach: 'local', label: 'Copyright text', type: 'choice', default: 'bottom', options: [['bottom', 'At the bottom of the page'], ['top', 'At the top of the page']] },
  { key: 'contents-page', group: 'Title, copyright and contents pages', reach: 'local', label: 'Contents page', type: 'toggle', default: true, help: 'Every entry links to its chapter. E-books always have a table of contents in the reader\'s menu.' },
  { key: 'contents-extras', group: 'Title, copyright and contents pages', reach: 'local', label: 'List front and back matter too', type: 'toggle', default: true, more: true },
  { key: 'contents-dots', group: 'Title, copyright and contents pages', reach: 'local', label: 'Dots before the page numbers', type: 'toggle', default: false, more: true },
  { key: 'contents-title', group: 'Title, copyright and contents pages', reach: 'local', label: 'Heading', type: 'text', default: '', more: true, help: 'Leave it empty for "Contents", in the book\'s language.' },

  { key: 'image-captions', group: 'Images', reach: 'global', label: 'Show captions', type: 'toggle', default: false, help: 'Prints each image\'s description under it. That\'s for images in the text or inside the margins, as there\'s no room for it under one that runs to the edges.' },
  { key: 'image-headers', group: 'Images', reach: 'local', label: 'Headers and page numbers around images', type: 'toggle', default: true, more: true, help: 'For images that fill the space inside the margins. Pages with an image that runs to the edges never have them.' },
  { key: 'screen-dpi', group: 'Images', reach: 'local', label: 'Sharpness in the PDF for screens, in DPI', type: 'number', default: 150, min: 72, max: 300, step: 1, more: true, help: 'Large images are made smaller, so that the file stays light. The PDF for print always has 300.' },

  { key: 'paper', group: 'For print', reach: 'print', label: 'Paper', type: 'choice', default: 'cream', options: [['cream', 'Cream'], ['white', 'White'], ['premium-color', 'Premium colour']], help: 'Decides how wide the spine is, along with the number of pages.' },
  { key: 'spine-width', group: 'For print', reach: 'print', label: 'Width of the spine', type: 'length', default: 'auto', help: '"auto" works it out from the paper and the number of pages. Many printers tell you the exact width on their website.' },
  { key: 'back-cover', group: 'For print', reach: 'print', label: 'Image for the back cover', type: 'image', default: '', help: 'There\'s no need to set this if it\'s named back-cover. Without an image, the description is printed there. Keep the bottom right corner free for the barcode, if there is one.' },
  { key: 'barcode', group: 'For print', reach: 'print', label: 'Barcode', type: 'image', default: '', options: [
    ['isbn', 'Make one from the ISBN'], ['none', 'No barcode, and no space for it'], ['printer', 'Leave its space for the printer'],
  ], help: 'It goes in the bottom right corner of the back cover, on white, in a space of 2 × 1.2in. You can use your own image, which is found by itself if it\'s named barcode, or have one made from the ISBN of the printed book. Without either, that space is left for the printer. If you sell the book yourself, it may not need one, and then the description can use the space.' },
  { key: 'bleed', group: 'For print', reach: 'print', label: 'Bleed', type: 'length', default: 'auto', help: '"auto" adds 0.125in to the cover, and to the pages if any image runs to the edge. With a length, the pages always have it.' },
  { key: 'cover-image-bleed', group: 'For print', reach: 'local', label: 'Bleed in the cover images', type: 'length', default: 'auto', help: 'How much to cut off at the edges of these images. "auto" goes by their shape: nothing, unless that\'s the shape of the page with bleed around it. Without any, their edges are mirrored into the bleed.' },
  { key: 'crop-marks', group: 'For print', reach: 'print', label: 'Crop marks', type: 'toggle', default: false, help: 'Amazon refuses files with them, but other printers may ask for them.' },
]

export const LOOKS: Record<string, { summary: string, settings: Partial<Settings> }> = {
  'standard': { summary: 'Merriweather, with bold, centred titles and a drop cap.', settings: {} },
  'classic': {
    summary: 'EB Garamond, small capitals and a quiet title, like a traditionally published novel.',
    settings: {
      'font': 'EB Garamond', 'font-size': '11pt', 'line-height': 1.3, 'paragraph-indent': '1.4em',
      'chapter-number-size': '12pt', 'chapter-number-dashes': false, 'chapter-title-size': '22pt', 'chapter-title-style': 'regular',
      'chapter-space-above': 5, 'chapter-space-below': 3, 'opening-small-caps': 4,
      'scene-break': '❦', 'scene-break-size': '11pt',
      'header-left-page': 'author', 'header-right-page': 'title', 'header-style': 'small-caps',
      'front-matter-numbers': 'roman', 'back-matter-numbers': 'continue',
    },
  },
  'modern': {
    summary: 'Source Serif with sans-serif titles on the left, and no drop cap.',
    settings: {
      'font': 'Source Serif 4', 'font-size': '10pt', 'line-height': 1.4, 'paragraph-indent': '1.5em', 'old-style-numbers': false,
      'chapter-font': 'Source Sans 3', 'chapter-align': 'left', 'chapter-number': '1', 'chapter-number-size': '30pt', 'chapter-number-dashes': false,
      'chapter-title-size': '20pt', 'chapter-space-above': 3, 'chapter-space-below': 4, 'drop-caps': false,
      'scene-break': '•  •  •', 'scene-break-size': '8pt', 'header-align': 'outside', 'back-matter-numbers': 'continue', 'page-numbers': 'bottom-outside',
    },
  },
  'large-print': {
    summary: '16pt text with wide lines and no hyphens, for easier reading.',
    settings: {
      'page-size': '6x9in', 'font-size': '16pt', 'line-height': 1.35, 'justify': false, 'hyphenate': false, 'paragraph-indent': '1.5em',
      'margin-inside': '0.875in', 'margin-outside': '0.5in', 'margin-top': '0.75in', 'margin-bottom': '0.9in',
      'chapter-number-size': '20pt', 'chapter-title-size': '28pt', 'chapter-space-above': 2, 'chapter-space-below': 2,
      'drop-caps': false, 'old-style-numbers': false, 'scene-break': '*  *  *', 'scene-break-size': '16pt', 'header-size': '0.95em', 'back-matter-numbers': 'continue',
    },
  },
}

/** What the barcode can be, other than an image. */
export const isBarcodeChoice = (value: string) => byKey.get('barcode')!.options!.some(([choice]) => choice === value)

/** What an author has chosen: only what differs from the look, plus the chapter list and image placements. */
export interface BookFile {
  settings: Partial<Settings>
  chapters?: ChapterEntry[]
  images?: Record<string, Placement>
}

const byKey = new Map(SETTINGS.map(setting => [setting.key as string, setting]))

/** Fills in everything the author left out, from the look they chose. */
export function complete(chosen: Partial<Settings>): Settings {
  const defaults = Object.fromEntries(SETTINGS.map(setting => [setting.key, setting.default])) as unknown as Settings
  return { ...defaults, ...LOOKS[chosen.look ?? 'standard']?.settings, ...chosen }
}

const POINTS: Record<string, number> = { pt: 1, in: 72, mm: 72 / 25.4, cm: 72 / 2.54 }

/** Turns "0.4in", "5mm", "12pt" or "1.5em" into points. Returns undefined if it isn't a length. */
export function toPoints(value: string | number, fontSize = 0): number | undefined {
  const match = /^\s*(\d*\.?\d+)\s*(pt|in|mm|cm|em)?\s*$/i.exec(String(value))
  if (!match) return undefined
  const unit = match[2]?.toLowerCase() ?? 'pt'
  return Number(match[1]) * (unit === 'em' ? fontSize : POINTS[unit]!)
}

/** Turns "5x8in", "129 x 198 mm" or "A5" into a width and height in points. */
export function pageSize(value: string): [width: number, height: number] | undefined {
  const paper: Record<string, string> = { a4: '210x297mm', a5: '148x210mm', a6: '105x148mm', b5: '176x250mm', letter: '8.5x11in' }
  const match = /^\s*([\d.]+)\s*(pt|in|mm|cm)?\s*[x×*]\s*([\d.]+)\s*(pt|in|mm|cm)\s*$/i.exec(paper[value.trim().toLowerCase()] ?? value)
  if (!match) return undefined
  const unit = match[4]!
  const size: [number, number] = [toPoints(match[1] + (match[2] ?? unit))!, toPoints(match[3] + unit)!]
  return size.every(side => side >= 144 && side <= 2000) ? size : undefined
}

/** Takes a code, or the name of a language in the list. "en-UK" is a common mistake, and "en_GB" a common spelling. */
export function languageCode(value: string): string | undefined {
  const text = value.trim()
  const [named] = byKey.get('language')!.options!.find(([, name]) => name.toLowerCase() === text.toLowerCase()) ?? []
  if (named) return named
  try {
    const code = Intl.getCanonicalLocales(text.replaceAll('_', '-').replace(/^en-uk$/i, 'en-GB'))[0]
    return code && new Intl.DisplayNames('en', { type: 'language', fallback: 'none' }).of(code) ? code : undefined
  } catch {
    return undefined
  }
}

/** Reads one value the way its setting expects. Returns undefined if it makes no sense. */
export function readValue(setting: Setting, value: unknown): string | number | boolean | undefined {
  if (value === null) return typeof setting.default === 'string' && ['text', 'image'].includes(setting.type) ? '' : undefined
  if (value instanceof Date) value = value.toISOString().slice(0, 10)
  if (Array.isArray(value)) value = value.join(', ')
  if (typeof value === 'object') return undefined
  switch (setting.type) {
    case 'toggle': {
      if (typeof value === 'boolean') return value
      const word = String(value).toLowerCase()
      return ['yes', 'on', 'true'].includes(word) ? true : ['no', 'off', 'false'].includes(word) ? false : undefined
    }
    case 'number': {
      const number = typeof value === 'string' && value.trim() === '' ? NaN : Number(value)
      return number >= (setting.min ?? -Infinity) && number <= (setting.max ?? Infinity) ? number : undefined
    }
    case 'length': {
      const text = String(value).trim()
      if (text === 'auto' && setting.default === 'auto') return text
      if (text === '0') return '0in'
      return /[a-z]/i.test(text) && toPoints(text, 10) !== undefined ? text : undefined
    }
    case 'size': {
      const points = toPoints(value as string, 10)
      return points !== undefined && points >= 3 && points <= 200 ? (typeof value === 'number' || /^[\d.\s]+$/.test(String(value)) ? `${points}pt` : String(value).trim()) : undefined
    }
    case 'choice': {
      if (setting.key === 'page-size') return pageSize(String(value)) && String(value).trim()
      const text = value === false ? 'none' : String(value).trim() // YAML reads "off" and "no" as false in places
      return setting.options!.find(([option]) => option.toLowerCase() === text.toLowerCase())?.[0]
    }
    case 'running':
    case 'break':
      return value === false || value === '' ? 'none' : String(value)
    case 'image': {
      const text = String(value).trim()
      return setting.options?.find(([option]) => option === text.toLowerCase())?.[0] ?? text
    }
    default:
      return setting.key === 'language' ? languageCode(String(value)) : String(value).trim()
  }
}

/** Reads book.yaml. Anything it can't use is reported and left at its default, so a typo never costs you the book. */
export function readBookFile(text: string): { book: BookFile, problems: string[] } {
  const problems: string[] = []
  let raw: unknown
  /** Numbers as they're written, for settings that are text. As a number, an ISBN would lose the 0 it can start with. */
  const written = new Map<string, string>()
  try {
    const document = parseDocument(text)
    if (document.errors[0]) throw document.errors[0]
    raw = document.toJS()
    for (const { key, value } of isMap(document.contents) ? document.contents.items : []) {
      if (isScalar(key) && isScalar(value) && typeof value.value === 'number' && value.source) written.set(String(key.value), value.source)
    }
  } catch (error) {
    if (error instanceof YAMLParseError) throw new Error(`book.yaml can't be read: ${error.message.split('\n')[0]!.replace(/:$/, '')}`)
    throw error
  }
  if (raw === null || raw === undefined) return { book: { settings: {} }, problems }
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new Error('book.yaml should be a list of settings, such as "title: My Book".')

  const book: BookFile = { settings: {} }
  for (const [key, value] of Object.entries(raw)) {
    if (key === 'chapters') book.chapters = readChapters(value, problems)
    else if (key === 'images') book.images = readImages(value, problems)
    else {
      const setting = byKey.get(key.toLowerCase().replaceAll(/[ _]/g, '-'))
      if (!setting) {
        const guess = closest(key, [...byKey.keys(), 'chapters', 'images'])
        problems.push(`There's no setting called "${key}".${guess ? ` Did you mean "${guess}"?` : ''}`)
        continue
      }
      const read = readValue(setting, setting.type === 'text' ? written.get(key) ?? value : value)
      if (read === undefined) problems.push(`"${setting.key}" can't be ${JSON.stringify(value)}, so I ignored it.${hint(setting)}`)
      else Object.assign(book.settings, { [setting.key]: read })
    }
  }
  return { book, problems }
}

/** The settings in the folder's book.yaml, if it has one. */
export function findBookFile(files: Files): { path: string, book: BookFile, problems: string[] } | undefined {
  const path = [...files.keys()].find(isBookFile)
  return path === undefined ? undefined : { path, ...readBookFile(new TextDecoder().decode(files.get(path))) }
}

export function hint(setting: Setting): string {
  if (setting.type === 'length') return ' It should be a length, such as 0.5in or 12mm.'
  if (setting.type === 'size') return ' It should be a size, such as 11pt.'
  if (setting.type === 'toggle') return ' It should be true or false.'
  if (setting.type === 'number') return ` It should be a number from ${setting.min} to ${setting.max}.`
  if (setting.key === 'language') return ' It should be the code of a language, such as fr or en-GB.'
  if (setting.key === 'page-size') return ' It should be a size, such as 5x8in or A5.'
  if (setting.options) return ` It can be: ${setting.options.map(([value]) => value).join(', ')}.`
  return ''
}

function readChapters(value: unknown, problems: string[]): ChapterEntry[] | undefined {
  if (!Array.isArray(value)) {
    problems.push('"chapters" should be a list of files, one per line, each starting with a dash.')
    return undefined
  }
  const entries: ChapterEntry[] = []
  for (const item of value) {
    if (typeof item === 'string' || typeof item === 'number') {
      entries.push({ file: String(item) })
      continue
    }
    const { file, title, kind, contents } = (item ?? {}) as Record<string, unknown>
    if (typeof file !== 'string') {
      problems.push('A line in "chapters" has no file name, so I skipped it.')
      continue
    }
    const entry: ChapterEntry = { file }
    if (title !== undefined && title !== null) entry.title = String(title)
    if (typeof contents === 'boolean') entry.contents = contents
    if (kind !== undefined) {
      if (typeof kind === 'string' && kind in KINDS) entry.kind = kind as Kind
      else problems.push(`${file} can't be of the kind ${JSON.stringify(kind)}. It can be: ${Object.keys(KINDS).join(', ')}.`)
    }
    entries.push(entry)
  }
  return entries
}

function readImages(value: unknown, problems: string[]): Record<string, Placement> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    problems.push('"images" should list each image and where it goes, such as "images/map.jpg: full page".')
    return undefined
  }
  const images: Record<string, Placement> = {}
  for (const [path, placement] of Object.entries(value)) {
    if (PLACEMENTS.includes(placement as Placement)) images[path] = placement as Placement
    else problems.push(`${path} can't go ${JSON.stringify(placement)}. It can be: ${PLACEMENTS.join(', ')}.`)
  }
  return images
}

/** Writes a book.yaml that gives the same book again, with only what the author chose. */
export function writeBookFile({ settings, chapters, images }: BookFile): string {
  const document: Record<string, unknown> = {}
  for (const { key } of SETTINGS) {
    const value = settings[key]
    if (value !== undefined && !(value === '' && byKey.get(key)!.default === '')) document[key] = value
  }
  if (chapters?.length) document.chapters = chapters.map(entry => Object.keys(entry).length === 1 ? entry.file : entry)
  if (images && Object.keys(images).length) document.images = images
  const header = '# Settings for this book. Keep this file in the book\'s folder, next to the chapters.\n# Everything you can set: https://github.com/divillysausages/ebook-conversion/blob/main/SETTINGS.md\n'
  return header + stringify(document, { lineWidth: 0 })
}

function closest(word: string, candidates: string[]): string | undefined {
  const distance = (a: string, b: string) => {
    let row = Array.from({ length: b.length + 1 }, (_, i) => i)
    for (let i = 1; i <= a.length; i++) {
      const next = [i]
      for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1]! + 1, row[j]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1))
      row = next
    }
    return row[b.length]!
  }
  const [best] = candidates.map(candidate => ({ candidate, score: distance(word.toLowerCase(), candidate) })).sort((a, b) => a.score - b.score)
  return best && best.score <= Math.max(2, word.length / 3) ? best.candidate : undefined
}
