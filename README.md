# ebook-conversion

Turns a folder of Markdown files, or one or more Word documents, into a book: an EPUB for e-readers, a typeset PDF for screens, and one for print, with a cover to go around it.

It works in three places, and gives exactly the same book in each: on your computer, in a GitHub Action, and [on a web page](https://divillysausages.com/ebook-conversion/), where nothing is uploaded. [Pandoc](https://pandoc.org/) reads the text and [Typst](https://typst.app/open-source/) sets the pages.

## On your computer

You need [Node.js](https://nodejs.org/) 24 or later.

```sh
git clone https://github.com/divillysausages/ebook-conversion
cd ebook-conversion
npm install --omit=dev
npm link
```

Then, from anywhere:

```sh
ebook-conversion my-novel                  # makes an EPUB and a PDF of the chapters in the folder my-novel
ebook-conversion my-novel --pdf -o books   # just the PDF, in the folder books
ebook-conversion my-novel --print --cover  # a PDF for the printer, and a cover to go around it
ebook-conversion one.docx two.docx         # these files, in this order
ebook-conversion my-novel --init           # writes a book.yaml with settings to change
```

Each PDF is made for what you do with it:

- **For screens**, images have 150 DPI, so that the file stays light, even with many large photos. It has the cover, links and bookmarks.
- **For print**, images have around 300 DPI, and the rest is as [Amazon](https://kdp.amazon.com/en_US/help/topic/G201857950) and other printers ask for it: no links or bookmarks, the cover in a file of its own, and bleed if any image runs to the edge. If an image is too small to print well, you're told how large it should be.
- **The cover for print** has the back, the spine and the front in one piece, with bleed. The width of the spine follows from the paper and the number of pages, or you can set the one that your printer tells you.

They have the same pages, with all of their fonts inside. The [settings](SETTINGS.md#for-print) have more for print, such as crop marks.

## In a GitHub Action

Add this to the repository with your book, as `.github/workflows/book.yml`. Whenever a change to the folder `my-novel` reaches `main`, it makes the book and attaches it to a new release.

```yaml
name: Book

on:
  push:
    branches: [main]
    paths: [my-novel/**]

permissions:
  contents: write

jobs:
  book:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          lfs: true # In case your images are in Git LFS
      - uses: divillysausages/ebook-conversion@v1
        with:
          folder: my-novel
          # print: true     # Make a PDF for print as well
          # cover: true     # And a cover for print
          # tag: my-novel   # Always update the same release, rather than making a new one
```

For more than one book, add a workflow for each.

## On a web page

The page does all the work in the browser, including on a phone. It shows the pages as you change the settings, for screens or for print, with their margins and line grid if you want, and remembers the settings for each book. For print, you see the whole cover too, and everything that the printer will cut off is shaded. The first time, it asks before it downloads Pandoc and Typst (about 22 MB). It needs Chrome or Edge 137, Firefox 131 or Safari 18.4.

To put it on a site of your own, run `npm install` and `npm run build`, and copy what's in `dist` to any folder of it. `npm run dev` runs it on your computer.

## What goes in the folder

- **Chapters** are `.md` or `.docx` files, in the order of their names, with 2 before 10. They can be in subfolders. In a Word document with more than one chapter, give their titles the style Heading 1.
- **The cover** is the image called `cover`, or else the only image that no chapter uses. For print, one called `back-cover` goes on the back, or else the `description` from `book.yaml`. One called `barcode` goes in the bottom right corner of the back, or else that space is left for the printer. With `barcode: isbn` in `book.yaml`, the barcode is made from the book's ISBN, and with `barcode: none` there's no space for it. The cover and the back can have bleed already: an image with the shape of the page plus bleed is cut to the page.
- **Front and back matter** is recognised by name: `copyright.md`, `dedication.md`, `epigraph.md` or `foreword.md` go before the story, and `afterword.md` or `about-the-author.md` after it.
- **Images** can be anywhere in the folder: `![A map](images/map.png)`. In the PDFs, an image has the size that's set in its file, if there's room for it: 600 pixels at 300 DPI are 2 inches wide. A file with less than 150 DPI, or none, prints at 150. Add `{width=2in}` to choose the width yourself. `{.text-area}` gives an image a page of its own inside the margins, with the header and the page number, `{.full-page}` one up to the edges of the paper, and `{.double-page}` two of those. One that's missing or damaged is left out, and listed when the book is made.
- **Scene breaks** are a line with just `***`, or an empty line between two paragraphs of a chapter, written as `\ ` (a backslash and a space) or `&nbsp;`. In and around centred text, and in front and back matter, those two are only space.
- **Settings** go in an optional `book.yaml`, for the title, the author, the order of the chapters, the place of the contents page and everything about the design. [All the settings](SETTINGS.md).

## Working on it

`src/core` has everything that makes the book. It can't use anything that a browser doesn't have. `src/cli` is the command, `src/web` the page, and `action.yml` the GitHub Action, which runs the command. The tests need the sample's pictures, which are in [Git LFS](https://git-lfs.com/).

```sh
npm test           # the core, with whole books
npm run test:web   # builds the page, and uses it in Chrome (or BROWSER=webkit)
npm run check      # types
```

On GitHub, the tests also run the official [EPUBCheck](https://www.w3.org/publishing/epubcheck/). To release a new version of the Action, move the tag `v1`.

## Licence

[GPL-3.0-or-later](LICENSE), because Pandoc is GPL. The fonts have [their own licences](fonts). If you host the page, keep `licences.txt` next to it, which the build makes: it has the licences of all the parts, and says where to find Pandoc's source code, as the GPL asks for. You also have to see to it that the source code stays available for as long as you host the page.
