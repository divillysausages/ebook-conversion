# Settings

These go in a file called `book.yaml`, in the folder with your chapters. They're all optional. The web page can write the file for you, and so can `ebook-conversion my-novel --init`.

```yaml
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
```

Most settings are about the PDF. In an e-book, the reader's own app decides on the font and the size.

## Chapters

`title` replaces the title in the text, `contents: false` leaves a chapter out of the table of contents, and `kind` can be:

- `copyright`: copyright page
- `dedication`: dedication
- `epigraph`: epigraph
- `front`: front matter
- `part`: part title
- `chapter`: chapter
- `unnumbered`: chapter without a number
- `back`: back matter

Without a `kind`, the name of the file or its title decides. `dedication.md` is a dedication, `part-one.md` a part title and `about-the-author.md` back matter.

`contents page` is where the contents page goes. If it isn't in the list, that's after the copyright, the dedication and the epigraph. An e-book always has it before the start of the story, as Amazon asks for that.

## Images

Under `images`, each image can be:

- `in the text`: where it is in the text
- `text area`: on a page of its own, inside the margins, with the header and the page number
- `full page`: on a page of its own, to the edges of the paper
- `double page`: across two pages, to the edges of the paper
- `leave out`: nowhere

You can also say so in the text, with `![A map](map.png){.text-area}`, `{.full-page}` or `{.double-page}`, or in the name of the file, such as `map-full-page.png`.

## Looks

- `standard`: Merriweather, with bold, centred titles and a drop cap.
- `classic`: EB Garamond, small capitals and a quiet title, like a traditionally published novel.
- `modern`: Source Serif with sans-serif titles on the left, and no drop cap.
- `large-print`: 16pt text with wide lines and no hyphens, for easier reading.

A look changes the defaults below, and your own settings change the look.

## Fonts

- Merriweather: Sturdy and open. Looks large for its size.
- EB Garamond: The classic look of printed novels.
- Crimson Text: A quiet book face, close to Minion.
- Libre Baskerville: Wide and formal. Try it at 9pt.
- Spectral: Light and elegant.
- Source Serif 4: Clean and modern.
- Source Sans 3: Without serifs. Best for titles.
- Cormorant Garamond: Delicate and dramatic. Best for titles.

To use another one, put its `.ttf` or `.otf` files in the book's folder, and use its name. Any font in the folder also stands in for characters that the others don't have, such as emoji.

## Book

| Setting | What it does | Values | Standard |
| --- | --- | --- | --- |
| `title` | Title. | Text |  |
| `subtitle` | Subtitle. | Text |  |
| `author` | Author. | Text |  |
| `language` | Language. Decides where words are hyphenated, and the style of quote marks. | The code of a language, such as `fr` or `en-GB` | `en` |
| `cover` | Cover image. The image to use as the cover, or "none". Leave it empty to use the one named cover, or the only image that no chapter uses. | The name of an image, or `none` |  |
| `publisher` | Publisher. Shown at the foot of the title page. | Text |  |
| `rights` | Copyright line. For example: © 2026 Jane Smith. Makes a copyright page if you don't have one. | Text |  |
| `isbn` | ISBN-13. The number that starts with 978 or 979. If your book also has an ISBN-10, that's the same number written the older way. You only need one of them, and both give the same barcode. | Text |  |
| `date` | Publication date. A year, or a full date like 2026-12-27. | Text |  |
| `description` | Description. The blurb. E-book libraries show it, and it goes on the back of the cover for print. | Text |  |
| `series` | Series. | Text |  |
| `series-number` | Number in the series. | Text |  |

## Look

| Setting | What it does | Values | Standard |
| --- | --- | --- | --- |
| `look` | Look. A starting point. Anything else you set changes it. | `standard`, `classic`, `modern`, `large-print` | `standard` |

## Page

| Setting | What it does | Values | Standard |
| --- | --- | --- | --- |
| `page-size` | Page size. Or any other size, such as 140x210mm. | `4.25x6.87in`, `5x8in`, `129x198mm`, `5.25x8in`, `5.5x8.5in`, `A5`, `6x9in`, `A4` | `5x8in` |
| `chapters-start-on` | Chapters start on. | `any` (the next page), `right` (a right-hand page), `left` (a left-hand page) | `any` |
| `page-bottoms` | Bottoms of pages. Pages can end up a line short to avoid stranding a single line. "Always level" fills them again by adjusting the spacing very slightly. "On a line grid" does too, but only when the lines on facing pages still line up. | `flush` (always level), `grid` (on a line grid), `ragged` (leave them uneven) | `flush` |
| `margin-inside` | Inside margin (the gutter). The edge at the spine. "auto" suits the page size. | A length, such as `0.5in`, `12mm` or `1.5em` | `auto` |
| `margin-outside` | Outside margin. | A length, such as `0.5in`, `12mm` or `1.5em` | `auto` |
| `margin-top` | Top margin. | A length, such as `0.5in`, `12mm` or `1.5em` | `auto` |
| `margin-bottom` | Bottom margin. | A length, such as `0.5in`, `12mm` or `1.5em` | `auto` |

## Text

| Setting | What it does | Values | Standard |
| --- | --- | --- | --- |
| `font` | Font. One of the built-in fonts, or one of your own: put its .ttf or .otf files in the book's folder. | The name of a font | `Merriweather` |
| `font-size` | Font size. | A size, such as `11pt` | `9pt` |
| `line-height` | Line spacing. | 1 to 2.5 | `1.4` |
| `justify` | Justify the text. Straight edges on both sides. | `true` or `false` | `true` |
| `paragraph-indent` | Paragraph indent. | A length, such as `0.5in`, `12mm` or `1.5em` | `0.4in` |
| `hyphenate` | Hyphenate long words. | `true` or `false` | `true` |
| `paragraph-spacing` | Space between paragraphs, in lines. | 0 to 3 | `0` |
| `avoid-single-lines` | Never leave a single line on a page. Also known as widows and orphans. | `true` or `false` | `true` |
| `smart-quotes` | Curly quotes and proper dashes. Turns "straight" quotes into “curly” ones, -- into – and --- into —. | `true` or `false` | `true` |
| `ligatures` | Ligatures. Joined letters, such as fi and fl. | `true` or `false` | `true` |
| `old-style-numbers` | Old-style numbers. Numbers with tails, which sit better in running text. | `true` or `false` | `true` |
| `hanging-punctuation` | Hang punctuation in the margin. Lets commas and hyphens at the end of a line poke out slightly, so the edge looks straighter. | `true` or `false` | `true` |

## Chapter openings

| Setting | What it does | Values | Standard |
| --- | --- | --- | --- |
| `chapter-number` | Chapter number. | `none` (no number), `Chapter One`, `Chapter 1`, `Chapter I`, `One`, `1`, `I` | `Chapter One` |
| `chapter-number-position` | Where the number goes. | `above` (on its own line, above the title), `beside` (on the same line as the title) | `above` |
| `chapter-title-size` | Title size. | A size, such as `11pt` | `26pt` |
| `chapter-number-size` | Number size. | A size, such as `11pt` | `18pt` |
| `chapter-title-style` | Title style. | `regular`, `bold`, `italic`, `small-caps` (small capitals), `capitals` | `bold` |
| `chapter-space-above` | Space above the title, in lines. | 0 to 30 | `6` |
| `chapter-space-below` | Space below the title, in lines. | 0 to 30 | `4` |
| `drop-caps` | Start chapters with a drop cap. A large first letter. | `true` or `false` | `true` |
| `drop-cap-lines` | Drop cap height, in lines. | 2 to 6 | `3` |
| `drop-cap-font` | Drop cap font. Leave it empty to use the same font as the text. | The name of a font |  |
| `opening-line-small-caps` | Opening line in small capitals. The whole first line of each chapter, instead of a number of words. | `true` or `false` | `false` |
| `opening-small-caps` | Opening words in small capitals. How many words of the first line to set in small capitals. Some fonts don't have them. | 0 to 12 | `0` |
| `chapter-font` | Title font. Leave it empty to use the same font as the text. | The name of a font |  |
| `chapter-align` | Title position. | `center` (centred), `left`, `right` | `center` |
| `chapter-number-dashes` | Dashes around the number. — Chapter One — | `true` or `false` | `true` |

## Scene breaks

| Setting | What it does | Values | Standard |
| --- | --- | --- | --- |
| `scene-break` | Between scenes. Or any text you like, or an image from the book's folder. | `❧  ❧  ❧`, `❦`, `*  *  *`, `•  •  •`, `~`, `line` (a short line), `blank` (blank space) | `❧  ❧  ❧` |
| `scene-break-size` | Size. | A size, such as `11pt` | `7pt` |

## Headers, footers and page numbers

| Setting | What it does | Values | Standard |
| --- | --- | --- | --- |
| `header-left-page` | Top of left-hand pages. | `none` (nothing), `title` (book title), `author`, `chapter` (chapter title) | `title` |
| `header-right-page` | Top of right-hand pages. | `none` (nothing), `title` (book title), `author`, `chapter` (chapter title) | `chapter` |
| `page-numbers` | Page numbers. | `bottom-center` (bottom, centred), `bottom-outside` (bottom, outside edge), `top-outside` (top, outside edge), `none` | `bottom-center` |
| `header-size` | Size of the text. Of the headers, footers and page numbers. 0.85em is 85% of the size of the book's text. Or give a size, such as 8pt. | A size, such as `11pt` | `0.85em` |
| `header-align` | Header position. | `center` (centred), `outside` (outside edge), `inside` (inside edge) | `center` |
| `header-style` | Header style. | `regular`, `italic`, `small-caps` (small capitals), `capitals` | `regular` |
| `footer-left-page` | Bottom of left-hand pages. | `none` (nothing), `title` (book title), `author`, `chapter` (chapter title) | `none` |
| `footer-right-page` | Bottom of right-hand pages. | `none` (nothing), `title` (book title), `author`, `chapter` (chapter title) | `none` |
| `header-from-top` | Space above the headers. From the edge of the page, such as 0.4in. "auto" keeps them two lines above the text, or a little closer if the margin is small. | A length, such as `0.5in`, `12mm` or `1.5em` | `auto` |
| `footer-from-bottom` | Space below the footers. From the edge of the page, such as 0.6in. "auto" keeps them two and a half lines below the text, or a little closer if the margin is small. | A length, such as `0.5in`, `12mm` or `1.5em` | `auto` |
| `front-matter-numbers` | Page numbers before chapter one. | `none`, `roman` (i, ii, iii) | `none` |
| `back-matter-numbers` | Page numbers after the last chapter. | `none`, `continue` (keep counting) | `none` |

## Title, copyright and contents pages

| Setting | What it does | Values | Standard |
| --- | --- | --- | --- |
| `title-page` | Title page. | `true` or `false` | `true` |
| `half-title-page` | Half-title page. A first page with just the title, as many printed novels have. | `true` or `false` | `false` |
| `copyright-position` | Copyright text. | `bottom` (at the bottom of the page), `top` (at the top of the page) | `bottom` |
| `contents-page` | Contents page. Every entry links to its chapter. E-books always have a table of contents in the reader's menu. | `true` or `false` | `true` |
| `contents-extras` | List front and back matter too. | `true` or `false` | `true` |
| `contents-dots` | Dots before the page numbers. | `true` or `false` | `false` |
| `contents-title` | Heading. Leave it empty for "Contents", in the book's language. | Text |  |

## Images

| Setting | What it does | Values | Standard |
| --- | --- | --- | --- |
| `image-captions` | Show captions. Prints each image's description under it. That's for images in the text or inside the margins, as there's no room for it under one that runs to the edges. | `true` or `false` | `false` |
| `image-headers` | Headers and page numbers around images. For images that fill the space inside the margins. Pages with an image that runs to the edges never have them. | `true` or `false` | `true` |
| `screen-dpi` | Sharpness in the PDF for screens, in DPI. Large images are made smaller, so that the file stays light. The PDF for print always has 300. | 72 to 300 | `150` |

## For print

| Setting | What it does | Values | Standard |
| --- | --- | --- | --- |
| `paper` | Paper. Decides how wide the spine is, along with the number of pages. | `cream`, `white`, `premium-color` (premium colour) | `cream` |
| `spine-width` | Width of the spine. "auto" works it out from the paper and the number of pages. Many printers tell you the exact width on their website. | A length, such as `0.5in` or `12mm` | `auto` |
| `back-cover` | Image for the back cover. There's no need to set this if it's named back-cover. Without an image, the description is printed there. Keep the bottom right corner free for the barcode, if there is one. | The name of an image, or `none` |  |
| `barcode` | Barcode. It goes in the bottom right corner of the back cover, on white, in a space of 2 × 1.2in. You can use your own image, which is found by itself if it's named barcode, or have one made from the ISBN of the printed book. Without either, that space is left for the printer. If you sell the book yourself, it may not need one, and then the description can use the space. | The name of an image, or `isbn` (make one from the ISBN), `none` (no barcode, and no space for it), `printer` (leave its space for the printer) |  |
| `bleed` | Bleed. "auto" adds 0.125in to the cover, and to the pages if any image runs to the edge. With a length, the pages always have it. | A length, such as `0.5in` or `12mm` | `auto` |
| `cover-image-bleed` | Bleed in the cover images. How much to cut off at the edges of these images. "auto" goes by their shape: nothing, unless that's the shape of the page with bleed around it. Without any, their edges are mirrored into the bleed. | A length, such as `0.5in` or `12mm` | `auto` |
| `crop-marks` | Crop marks. Amazon refuses files with them, but other printers may ask for them. | `true` or `false` | `false` |
