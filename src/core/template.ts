import { FALLBACK } from './fonts.ts'

/**
 * The design of the PDF, in Typst (https://typst.app/docs). pdf.ts writes the other files: /data.typ holds the
 * settings, the page headers and the fine-tuning, and /main.typ is the book itself, as calls to the functions here.
 * What the author wrote is in /text, with a file for each chapter and every other part of the book.
 *
 * Everything sits on a grid of lines: any block takes up a whole number of them, so that the text on both sides of a
 * page, and on facing pages, lines up.
 *
 * Typst remembers how it laid out each paragraph, until something changes in the text, in its style, or in a variable
 * that a function in its style uses. That makes most changes quick, as long as `s` only has what matters to every
 * paragraph, and `book` uses nothing else.
 */
export const TEMPLATE = String.raw`
#import "/data.typ": *
#import "/images.typ": sizes, files

#let size = s.size * 1pt
#let step = s.step * 1pt // from one line to the next
#let leading = step - size
#let gap = leading + s.paragraph-gap * step
#let text-width = s.text-width * 1pt
#let page-width = s.page-width * 1pt // with the bleed, if there is any
#let page-height = s.page-height * 1pt
#let slug = s.slug * 1pt // the paper around that, for crop marks
#let spine-slug = s.spine-slug * 1pt
#let lines(count) = count * step - leading
#let whole-lines(height) = lines(calc.ceil((height + leading) / step - 0.02))

// pdf.ts reads these back, to see where everything ended up.
#let mark(kind, data) = [#metadata((kind, data))<mark>]
#let mark-end(kind, data) = place(bottom, mark(kind, data)) // of a block with a fixed height

#let small-caps(body, real: s.small-caps, wider: 0em) = if real { text(ligatures: false, smallcaps(body)) } else {
  show regex("\p{Ll}+"): it => text(0.78em, tracking: 0.03em + wider, upper(it))
  body
}

#let styled(style, body, real: s.small-caps) = {
  if style == "bold" { text(weight: "bold", body) }
  else if style == "italic" { emph(body) }
  else if style == "small-caps" { small-caps(body, real: real) }
  else if style == "capitals" { text(tracking: 0.08em, upper(body)) }
  else { body }
}

// --- Headers and footers ---

// What they say and look like comes from the end of the document rather than from a variable, as this is part of the
// style of every paragraph.
#let running(edge) = context {
  let here = here().page()
  let found = query(<running>)
  let (pages, look) = if found.len() > 0 { found.first().value } else { ((), none) }
  let page = pages.at(here - 1, default: none)
  if page != none {
    let (outside, inside) = if calc.odd(here) { (right, left) } else { (left, right) }
    let number = if page.number != none and look.number-edge == edge { text(number-type: s.number-type, page.number) }
    let words = page.at(edge)
    let side = (center: center, outside: outside, inside: inside).at(if edge == "header" { look.align } else { "center" })
    let number-side = if look.number-side == "center" { center } else { outside }
    // Everything stands on one line, whatever its size. The distances are from line to line, and this area starts at the
    // edge of the text.
    let (line, away) = if edge == "header" { (bottom, 0.8 * size - look.header-distance * 1pt) } else { (top, look.footer-distance * 1pt - 0.2 * size) }
    let put(side, body) = place(side + line, dy: away, body)
    let dressed(body, scale: 1) = text(size: look.size * scale * 1pt, hyphenate: false, top-edge: "baseline", bottom-edge: "baseline", body)
    if number != none { number = dressed(number) }
    if words != none {
      let body = dressed(styled(look.style, words))
      // A long title is set smaller, to stay on one line
      let room = text-width - if number != none { 6 * size } else { 0pt }
      let wide = measure(body).width
      if wide > room { body = dressed(styled(look.style, words), scale: room / wide) }
      if side == number-side and number != none { body = if side == right { body + h(1.5em) + number } else { number + h(1.5em) + body }; number = none }
      put(side, body)
    }
    if number != none { put(number-side, number) }
  }
}

// --- Images ---

// Images are blank until everything is in its place, and the marks have told drawings.ts how large each of them is.
#let blank = arguments(bytes((255,)), format: (encoding: "luma8", width: 1, height: 1))
#let draw(path, width, height, alt: none, own-size: false) = {
  mark("image", (path, width / 1pt, height / 1pt, own-size))
  image(..files.at(path, default: blank), width: width, height: height, alt: alt, fit: "stretch")
}

// Typst only has to measure drawings (SVG). The size of anything else is known without unpacking the whole image.
#let natural(path) = if path in sizes { let (width, height, dpi) = sizes.at(path); (width: width * 72pt / dpi, height: height * 72pt / dpi, dpi: dpi) } else { (..measure(image(path)), dpi: 72) }

// Fills the space, unless that would cut off more than a sliver of the image.
#let filling(path, width, height, alt) = context {
  let natural = natural(path)
  let (x, y) = (width / natural.width, height / natural.height)
  let scale = if calc.min(x / y, y / x) >= 0.92 { calc.max(x, y) } else { calc.min(x, y) }
  let (w, h) = (natural.width * scale, natural.height * scale)
  block(width: width, height: height, clip: true, place(top + left, dx: (width - w) / 2, dy: (height - h) / 2, draw(path, w, h, alt: alt)))
}

// As high as this, unless it would be wider than the text.
#let as-high-as(height, path, alt: none) = {
  let natural = natural(path)
  let width = calc.min(text-width, height * (natural.width / natural.height))
  draw(path, width, width * (natural.height / natural.width), alt: alt)
}

// Inside the text area, but over the whole page.
#let whole-page(body) = context {
  let left-edge = if calc.odd(here().page()) { spine-slug - s.inside * 1pt } else { slug - s.outside * 1pt }
  place(top + left, dx: left-edge, dy: slug - s.top * 1pt, block(width: page-width, height: page-height, body))
}

#let caption-under(caption) = if caption != none { block(above: 0.6em, width: 90%, { set par(justify: false); emph(text(0.9em, caption)) }) }

// As large as it can be inside the margins, with room for its caption.
#let framed(path, alt, caption) = {
  mark("frame", none)
  set par.line(numbering: none) // A caption isn't part of the text
  block(width: 100%, height: 100%, align(center + horizon, context {
    let natural = natural(path)
    let label = caption-under(caption)
    let room = lines(s.lines) - if caption != none { measure(label, width: text-width).height + 0.6em.to-absolute() } else { 0pt }
    let width = calc.min(text-width, room * (natural.width / natural.height))
    draw(path, width, width * (natural.height / natural.width), alt: alt)
    label
  }))
}

#let half(path, side, alt) = block(width: page-width, height: page-height, clip: true,
  place(top + left, dx: if side == right { -page-width } else { 0pt }, filling(path, 2 * page-width, page-height, alt)))

// The text carries on underneath, and the image takes the next page. Some wait for a later place in the text.
#let plate(id, body) = place(top, float: true, clearance: 0pt, block(width: 100%, height: 100%, { mark("plate", id); body }))
#let text-area(id, path, alt, caption) = if id not in moved { plate(id, framed(path, alt, caption)) }
#let full-page(id, path, alt) = if id not in moved { plate(id, whole-page(filling(path, page-width, page-height, alt))) }
#let double-page(id, path, alt, now: false) = if now or id not in moved { plate(id, whole-page(half(path, left, alt))); plate(id, whole-page(half(path, right, none))) }

// The same without any text to carry on: before a chapter, or after the end of its text.
#let own-page(body) = page(margin: (inside: spine-slug, outside: slug, y: slug), header: none, footer: none, { mark("own-page", none); body })
#let own-text-area(path, alt, caption) = page({ mark("own-page", none); framed(path, alt, caption) })
#let own-full-page(path, alt) = own-page(filling(path, page-width, page-height, alt))
#let own-double-page(path, alt) = { pagebreak(weak: true, to: "even"); own-page(half(path, left, alt)); own-page(half(path, right, none)) }

#let cover(path, alt, bleed) = context {
  let (before, after, ends) = bleed.map(side => side * 1pt)
  let natural = natural(path)
  let width = page-width + before + after
  let height = width * (natural.height / natural.width) - 2 * ends
  // A cover with another shape gets a page of that shape, rather than white bands or a piece cut off
  if calc.min(height / page-height, page-height / height) >= 0.96 { height = page-height }
  page(width: page-width, height: height, margin: 0pt, header: none, footer: none, { mark("plate", "cover"); block(width: 100%, height: 100%, clip: true, place(top + left, dx: -before, dy: -ends, filling(path, width, height + 2 * ends, alt))) })
}

#let picture(id, path, width: auto, alt: none, caption: none) = context {
  let natural = natural(path)
  // Without a width in the text, an image has the size that's set in its file, but with at least 150 dots per inch
  let own = natural.width * calc.min(150, natural.dpi) / 150
  let wanted = if width == auto { calc.min(text-width, own) } else if type(width) == ratio { width * text-width } else { calc.min(text-width, width) }
  let label = caption-under(caption)
  let room = lines(tune.at(id, default: (:)).at("rows", default: s.lines * 2 / 3)) - measure(label, width: text-width).height
  let wanted = calc.min(wanted, room * (natural.width / natural.height))
  let body = align(center, { draw(path, wanted, wanted * (natural.height / natural.width), alt: alt, own-size: width == auto and wanted == own); label })
  let body = block(width: 100%, height: whole-lines(measure(body, width: text-width).height), breakable: false, align(horizon, body) + mark-end("picture", id))
  if floating.contains(id) { place(top, float: true, clearance: leading + step, body) }
  else { block(above: leading + step, below: leading + step, body) }
}

#let inline-picture(path, alt) = context box(baseline: 0.2em, as-high-as(calc.min(1em.to-absolute(), natural(path).height), path, alt: alt))

// Images before the title of a chapter have pages of their own, and already belong to it.
#let before(section, body) = { mark("before", section); body }

// --- Openings ---

// Shrinks a title until its longest word fits, and breaks it into lines of about the same length. The tail is the room
// under the last line, for letters such as a p.
#let fit-title(body, words, width, tail: 0.2em) = context {
  let dressed(size, body) = {
    set par(justify: false, leading: 0.5em - tail, first-line-indent: 0pt)
    text(size: size * 1em, bottom-edge: -tail, hyphenate: false, styled(titles.style, body, real: titles.small-caps))
  }
  let widest = calc.max(1pt, ..words.map(word => measure(dressed(1, word)).width))
  let fitting = calc.min(1, width / widest)
  // A title of more than three lines looks better a little smaller
  let short(scale) = measure(width: width, dressed(scale, body)).height < 4 * scale * 1em.to-absolute()
  let scale = (1, 0.9, 0.8, 0.7).map(part => part * fitting).find(short)
  if scale == none { scale = 0.7 * fitting }
  let title = dressed(scale, body)
  let height(width) = measure(width: width, title).height
  let full = height(width)
  if full < 1.5 * scale * 1em.to-absolute() { title } else {
    let (narrow, wide) = (widest * scale, width)
    for _ in range(9) {
      let middle = (narrow + wide) / 2
      if height(middle) > full + 0.1pt { narrow = middle } else { wide = middle }
    }
    block(width: wide, title)
  }
}

// Typst makes headings bold, so the weight has to be reset.
#let title-font(body) = { set text(font: (titles.font, "${FALLBACK}"), weight: "regular", number-type: "lining"); body }

#let sides = (left: left, center: center, right: right)

// The number and title of a chapter, with as many empty lines of the grid above and below as the author wants.
#let opener(number: none, title: none, words: ()) = title-font(context {
  set par.line(numbering: none)
  let numbered = text(size: titles.number-size * 1pt, bottom-edge: if title == none { "baseline" } else { -0.2em }, styled(if titles.style == "regular" { "small-caps" } else { titles.style }, if titles.dashes and number != none [—#h(0.45em)#number#h(0.45em)—] else { number }, real: titles.small-caps))
  let beside = titles.beside and number != none and title != none
  let sized(body) = text(size: titles.size * 1pt, body)
  let joined = number + titles.joint + title
  if beside and measure(sized(styled(titles.style, joined, real: titles.small-caps))).width > text-width { joined = number + titles.joint + linebreak() + title }
  let heading = sized(fit-title(if beside { joined } else { title }, words, text-width, tail: 0em))
  let body = block(width: 100%, inset: (top: titles.space-above * step), {
    set block(spacing: 0pt)
    set align(sides.at(titles.align))
    if number != none and not beside { block(numbered) }
    if number != none and title != none and not beside { v(titles.size * 1pt) }
    if title != none { block(heading) }
  })
  let height = measure(body, width: text-width).height // down to the line that the last letters stand on
  let tail = 0.2pt * if title == none { titles.number-size } else { titles.size }
  // The line of the grid right under the letters counts as the title's own, unless there's some space between them
  let rows = calc.max(calc.floor((height - 0.8 * size) / step + 1.2 + titles.space-below), calc.ceil((height + tail) / step - 0.02))
  block(width: 100%, height: rows * step, below: 0pt, sticky: true, breakable: false, body)
})

// The images in it that take whole pages come along as pages of their own, as some of them wait until after the text.
#let section(id, name: "", level: 1, listed: true, opening: none, plates: (:), body) = {
  mark("section", id)
  if opening == none { [#metadata(none)#label(id)] } else {
    show heading: _ => opener(..opening)
    [#heading(level: level, outlined: false, bookmarked: listed and not s.print, name)#label(id)]
  }
  body
  for (image, plate) in plates { if moved.at(image, default: none) == id { plate } }
}

// --- Text ---

#let paragraph(body, indent: true, ..more) = par(first-line-indent: (amount: if indent { s.indent * 1pt } else { 0pt }, all: true), ..more, body)

// Looks for the least change to the space between letters with which a paragraph takes this many lines. It starts with
// the most, as less won't do anything if that doesn't.
#let probe(key, rows, trackings, body) = context {
  let found = none
  for tracking in trackings {
    let away = calc.round((measure(width: text-width, { set text(tracking: tracking * 1em); body }).height + leading) / step) - rows
    if away == 0 { found = tracking } else if (away < 0) == (tracking > 0) { break }
  }
  mark("probe", (key, found))
}

#let p(id, body, indent: true, ..more) = {
  // Marks for every line take about as long as the text itself, so they're only there if pages.ts can't do without
  set par.line(numbering: none) if id not in unclear
  let own = tune.at(id, default: none)
  let body = paragraph(indent: indent, ..more, mark("from", id) + body + mark("to", id))
  for (key, (rows, trackings)) in probes.at(id, default: ()) { probe(key, rows, trackings, body) }
  if own == none { body } else {
    let own-leading = leading + own.at("leading", default: 0) * 1pt
    if "gap" in own { v(own.gap * 1pt) } // on top of the usual space
    set text(tracking: own.at("tracking", default: 0) * 1em)
    set par(leading: own-leading)
    body
  }
  for image in after.at(id, default: ()) { double-page(..image, now: true) }
}

// The start of a chapter arrives as a list of words, of which the last one can be all the rest of a paragraph. \`none\` is
// a line break of the author's own.
#let joined(words) = for (i, word) in words.enumerate() {
  if word != none { if i > 0 and words.at(i - 1) != none { " " }; word } else if i > 0 and i < words.len() - 1 { linebreak() }
}

// Sets as many words as fit on the first line in small capitals. They become one item of the list.
#let first-line(words, width) = {
  let most = words.position(word => word == none)
  if most == none { most = words.len() }
  if most == 0 { return words }
  let line(count, wider: 0em) = text(tracking: wider, small-caps(joined(words.slice(0, count)), wider: wider))
  let fits(count) = measure(width: width, paragraph(indent: false, line(count) + linebreak(justify: s.justify))).height < 1.5 * size
  let (low, high) = (1, most)
  while low < high {
    let middle = calc.ceil((low + high) / 2)
    if fits(middle) { low = middle } else { high = middle - 1 }
  }
  let natural = measure(line(low)).width
  let room = width - natural
  // A very long word may still start on this line, rather than leave a hole in it
  if low == most or not fits(low) or room > width / 3 { return (line(low), ..words.slice(low)) }
  // Half of the space that's left goes between the letters, as wide spaces between the words would stand out
  let wider = if s.justify { calc.clamp(room / (measure(line(low, wider: 0.1em)).width - natural) * 0.05, 0, 0.06) * 1em } else { 0em }
  (line(low, wider: wider) + linebreak(justify: s.justify) + words.at(low), ..words.slice(low + 1))
}

#let opening-line(words) = context joined(first-line(words, text-width))

// The first lines of a chapter, beside a large first letter. If the first paragraph is too short to fill the space,
// the next ones help.
#let drop-cap(quote, initial, paragraphs) = {
  mark("from", "drop-cap")
  context {
    let capital(font, size) = measure(text(font: font, size: size, top-edge: "cap-height", bottom-edge: "baseline", "H")).height
    let small = capital(s.font, size)
    let big = 100pt * (((drop-caps.lines - 1) * step + small) / capital(drop-caps.font, 100pt))
    let letter = text(font: (drop-caps.font, s.font), size: big, top-edge: "cap-height", bottom-edge: "baseline", number-type: "lining", initial.trim())
    // The tail of a Q or a J needs room on the next line too
    let tail = measure(text(font: (drop-caps.font, s.font), size: big, top-edge: "baseline", bottom-edge: "bounds", initial.trim())).height
    let count = drop-caps.lines + if tail > leading + 0.25 * size { 1 } else { 0 }
    let side = measure(letter).width + 0.06 * big
    let narrow = text-width - side
    let fits(body) = measure(width: narrow, body).height <= lines(count) + 0.1pt

    let beside = none
    let below = none
    let full = false
    let split = false
    let opened(words, width) = if drop-caps.opening-line { first-line(words, width) } else { words }
    for (i, words) in paragraphs.enumerate() {
      if i == 0 { words = opened(words, narrow) }
      let whole = paragraph(indent: i > 0, joined(words))
      if full { below += whole }
      else if fits(beside + whole) { beside += whole }
      else {
        let part(count) = {
          let broken = none in words.slice(calc.max(0, count - 1), calc.min(count + 1, words.len()))
          paragraph(indent: i > 0, joined(words.slice(0, count)) + linebreak(justify: s.justify and not broken))
        }
        let (low, high) = (0, words.len())
        while low < high {
          let middle = calc.ceil((low + high) / 2)
          if fits(beside + part(middle)) { low = middle } else { high = middle - 1 }
        }
        if low > 0 { beside += part(low) }
        below = paragraph(indent: i > 0 and low == 0, joined(words.slice(low)))
        full = true
        split = low > 0
      }
    }
    if not full and measure(width: narrow, beside).height < lines(drop-caps.lines - 1) - 0.1pt {
      // A large letter next to a lone short line looks like a mistake
      for (i, words) in paragraphs.enumerate() {
        if i == 0 { words = opened((quote + initial + words.at(0, default: none), ..words.slice(calc.min(1, words.len()))), text-width) }
        paragraph(indent: i > 0, joined(words))
      }
    } else {
      block(width: 100%, height: lines(count), below: if split { leading } else { gap }, breakable: false, {
        place(top + std.left, dy: 0.8 * size - small, letter)
        if quote != none { place(top + std.left, dx: -measure(quote).width - 0.05em, quote) }
        pad(left: side, beside)
      })
      below
    }
  }
  mark("to", "drop-cap")
}

#let ornament(body) = {
  set par.line(numbering: none)
  align(center, text(size: breaks.size * 1pt, number-type: "lining", body))
}

// Blank space between scenes. If it falls between two pages nobody would see it, so then it gets an ornament.
#let blank-line(id) = {
  let own = tune.at(id, default: (:))
  let extra = own.at("gap", default: 0) * 1pt
  block(width: 100%, height: size, above: gap + extra / 2, below: gap + extra / 2, breakable: false, {
    if own.at("visible", default: false) { align(horizon, ornament(breaks.text)) }
    mark-end("blank", id)
  })
}

#let scene-break(id) = if breaks.kind == "blank" { blank-line(id) } else {
  let extra = tune.at(id, default: (:)).at("gap", default: 0) * 1pt
  let body = if breaks.kind == "line" { line(length: 20%, stroke: 0.5pt) }
    else if breaks.kind == "image" { context as-high-as(breaks.size * 2pt, breaks.image) }
    else { breaks.text }
  block(width: 100%, height: size, above: gap + step + extra / 2, below: gap + step + extra / 2, breakable: false, align(horizon, ornament(body)) + mark-end("break", id))
}

#let subheading(id, level, body) = {
  show heading: _ => block(above: gap + step, below: gap, sticky: true, breakable: false, width: 100%, title-font({
    set par(justify: false, leading: leading)
    set text(hyphenate: false)
    if level == 1 { text(weight: "bold", body) } else if level == 2 { text(weight: "bold", style: "italic", body) } else { emph(body) }
  }))
  let element = heading(level: level + 2, outlined: false, bookmarked: false, body)
  if id == none { element } else [#element#label(id)]
}

// Letters, poems, lists and such. Half a line of space on both sides keeps the text after them on the grid. If one runs
// over the end of a page, each page only has one of the two, and pages.ts makes up for the other.
#let apart(id, inset: 0pt, body) = {
  let space(edge) = gap + step / 2 + tune.at(id + edge, default: (:)).at("gap", default: 0) * 1pt
  block(above: space(" above"), below: space(" below"), inset: inset, width: 100%, { mark("edge", id + " above"); body; mark("edge", id + " below") })
}
#let quotation(id, body) = apart(id, inset: (x: calc.max(s.indent, s.size) * 1pt), body)
#let aligned(side, body) = { set par(justify: false, first-line-indent: 0pt); set align(side); body }
#let verse(id, rows) = apart(id, inset: (left: s.indent * 1pt), {
  set par(justify: false, hanging-indent: 1.5em, first-line-indent: 0pt, spacing: leading)
  for row in rows { par(row) }
})
#let listing(id, body) = apart(id, { set par(justify: false); set list(spacing: leading, indent: 0.5em); set enum(spacing: leading, indent: 0.5em); body })
#let code(id, body) = apart(id, inset: (left: s.indent * 1pt), { set par(justify: false); set text(0.9em, hyphenate: false); body })

#let tabular(columns, heads, aligns, cells, caption) = {
  let body = {
    set par(justify: false)
    set text(0.92em, hyphenate: true, number-type: "lining", number-width: "tabular")
    table(columns: columns, align: (x, _) => aligns.at(x), inset: (x: 0.5em, y: 0.35em), stroke: none,
      table.hline(stroke: 0.8pt), ..if heads.len() > 0 { (table.header(..heads.map(head => strong(head))), table.hline(stroke: 0.4pt)) }, ..cells, table.hline(stroke: 0.8pt))
    if caption != none { block(above: 0.6em, emph(text(0.9em, caption))) }
  }
  context {
    let height = measure(width: text-width, body).height
    // A table that's longer than half a page may continue on the next one
    if height > lines(s.lines) / 2 { block(above: gap + step, below: gap + step, align(center, body)) }
    else { block(above: gap + step, below: gap + step, height: whole-lines(height), width: 100%, breakable: false, align(center + horizon, body)) }
  }
}

#let anchor(id) = [#metadata(none)#label(id)]

// --- Front matter ---

#let title-page(title, words, subtitle, author, publisher) = title-font({
  mark("section", "title-page")
  set par.line(numbering: none)
  set align(center)
  set par(justify: false)
  v(s.lines * 0.2 * step)
  context {
    // A little smaller if that saves a line
    let sizes = (1.35, 1.25, 1.15, 1.05)
    let rows(size) = { let size = titles.size * size * 1pt; calc.round(measure(width: text-width, text(size: size, fit-title(title, words, text-width))).height / size) }
    let fewest = calc.min(..sizes.map(rows))
    text(size: titles.size * sizes.find(size => rows(size) == fewest) * 1pt, fit-title(title, words, text-width))
  }
  if subtitle != "" { v(1.2em); text(size: titles.size * 0.6pt, styled(if titles.style == "bold" { "regular" } else { "italic" }, subtitle)) }
  if author != "" { v(4 * step); text(size: titles.size * 0.65pt, author) }
  v(1fr)
  if publisher != "" { text(size: size, publisher) }
})

#let half-title(title, words) = title-font({
  mark("section", "half-title")
  set par.line(numbering: none)
  v(s.lines * 0.25 * step)
  align(center, text(size: titles.size * 0.8pt, fit-title(title, words, text-width)))
})

#let copyright-page(body) = {
  set par.line(numbering: none)
  set text(size: calc.min(0.85 * size, 9pt), hyphenate: false)
  set par(justify: false, leading: 0.45em, spacing: 1em)
  if not front-pages.copyright-at-top { v(1fr) }
  body
}

#let quiet-page(body) = {
  set par.line(numbering: none)
  set par(justify: false)
  v(s.lines * 0.22 * step)
  align(center, block(width: 80%, emph(body)))
}

// Spreads the entries out to suit the page, or draws them closer if that saves a page.
#let contents(title, words, entries) = context {
  set par.line(numbering: none)
  let heading(space) = title-font(align(sides.at(titles.align),
    block(inset: (top: space * step, bottom: space * step), text(size: titles.size * 1pt, fit-title(title, words, text-width)))))
  let row(entry) = {
    let part = entry.kind == "part"
    let name = if part { small-caps(entry.title) } else { entry.title }
    let dots = if front-pages.dots and entry.page != "" { box(width: 1fr, inset: (left: 0.5em), align(right, repeat(gap: 0.35em, "."))) }
    let number = if front-pages.numbered { (align(right, entry.number),) } else { () }
    (..number, mark("entry", entry.id) + link(label(entry.id), name + dots), align(right + bottom, link(label(entry.id), entry.page))).map(cell => if part { pad(top: 0.6em, cell) } else { cell })
  }
  let list(space) = {
    set par(justify: false, leading: 0.25em)
    set text(hyphenate: false)
    grid(columns: if front-pages.numbered { (auto, 1fr, auto) } else { (1fr, auto) }, column-gutter: 1em, row-gutter: space * 1em, ..entries.map(row).flatten())
  }
  let fits((space, gutter)) = measure(width: text-width, heading(space) + list(gutter)).height <= lines(s.lines)
  let choices = ((4, 1.1), (4, 0.9), (4, 0.7), (3, 0.6), (3, 0.5), (2, 0.4), (1.5, 0.3), (1, 0.22))
  let choice = choices.find(fits)
  let (space, gutter) = if choice == none { choices.at(2) } else { choice }
  heading(space)
  list(gutter)
}

// --- Print ---

// Thin lines outside the corners that show where to cut, and dashed ones where the cover is folded.
#let crop-marks(cut, folds: ()) = {
  let mark(side, angle: 0deg, dash: none, ..at) = place(side, ..at, line(angle: angle, length: 14pt, stroke: (thickness: 0.25pt, dash: dash)))
  for (edge, inwards) in ((top, 1), (bottom, -1)) {
    let dy = inwards * 4pt
    mark(edge + left, dx: cut, dy: dy, angle: 90deg)
    mark(edge + right, dx: -cut, dy: dy, angle: 90deg)
    mark(edge + left, dx: 4pt, dy: inwards * cut)
    mark(edge + right, dx: -4pt, dy: inwards * cut)
    for x in folds { mark(edge + left, dx: x, dy: dy, angle: 90deg, dash: "dashed") }
  }
}

// An image over the whole of a page. Past the edges it carries on as if in a mirror, for the printer to cut off.
#let over-page(path, width, height) = context {
  let natural = natural(path)
  let factor = calc.max(width / natural.width, height / natural.height)
  let (w, h) = (natural.width * factor, natural.height * factor)
  for column in (-1, 1, 0) {
    for row in (-1, 1, 0) {
      // They overlap a little, as some programs would show a thin line between them
      place(top + left, dx: (width - w) / 2 + column * (w - 0.2pt), dy: (height - h) / 2 + row * (h - 0.2pt),
        scale(x: if column == 0 { 100% } else { -100% }, y: if row == 0 { 100% } else { -100% }, draw(path, w, h)))
    }
  }
}

// The back, the spine and the front of the cover, in one piece that goes around the book. Images come with their own bleed.
#let wrap(width, height, spine, bleed, color, ink, front, back, blurb, title, author, reserved, barcode, generated) = {
  let margin = calc.max(0.25in, 0.11 * width)
  let half(x, (path, before, after, ends), start) = place(top + left, dx: x, block(width: width + bleed, height: 100%, clip: true,
    place(top + left, dx: start - before * 1pt, dy: bleed - ends * 1pt, over-page(path, width + (before + after) * 1pt, height + 2 * ends * 1pt))))
  set text(fill: ink, hyphenate: false)
  if color != none { place(top + left, image(..files.at(color), width: 100%, height: 100%, fit: "stretch")) }
  if back != none { half(0pt, back, bleed) }
  half(bleed + width + spine, front, 0pt)

  if blurb != none {
    // The barcode goes in the corner next to the spine. It takes up 2 × 1.2 inches, a quarter of an inch from the edges.
    let room = height - margin - if reserved { 1.7in } else { margin }
    // Rather a shorter line somewhere than a last one with a single word
    let dressed(size) = { set text(size: size * 1pt, costs: (runt: 1000%)); set par(justify: false, leading: 0.45em, spacing: 1em); blurb }
    context {
      let sizes = range(0, 40).map(i => s.size * 1.15 - i / 2).filter(size => size >= 7)
      let fitting = sizes.find(size => measure(width: width - 2 * margin, dressed(size)).height <= room)
      mark("blurb", fitting != none)
      place(top + left, dx: bleed + margin, dy: bleed + margin, block(width: width - 2 * margin, height: room, align(if fitting == none { top } else { horizon }, dressed(if fitting == none { 7 } else { fitting }))))
    }
  }

  if barcode != none {
    let (path, x, y, wide, high) = barcode
    // A scanner needs white around the bars, which not every image has. It also needs all of them in their own proportions.
    place(top + left, dx: x * 1pt, dy: y * 1pt, block(width: wide * 1pt, height: high * 1pt, fill: white, align(center + horizon, context {
      let natural = natural(path)
      let factor = calc.min((wide * 1pt - 0.2in) / natural.width, (high * 1pt - 0.1in) / natural.height)
      draw(path, natural.width * factor, natural.height * factor)
    })))
  }

  if generated != none {
    let (bars, digits, isbn, x, y, wide, high) = generated
    // The narrowest bar. The barcode is 92% of the full size, which is usual for books and leaves room for the ISBN above it.
    let unit = 0.012in
    let (tall, longer) = (69 * unit, 5 * unit)
    let put(x, y, body) = place(top + left, dx: x, dy: y, body)
    let dressed(size, body) = text(size: size, fill: black, number-type: "lining", top-edge: "cap-height", bottom-edge: "baseline", body)
    place(top + left, dx: x * 1pt, dy: y * 1pt, block(width: wide * 1pt, height: high * 1pt, fill: white, context {
      // White belongs to it too: 11 units before the bars, which have the first digit, and 7 after them
      let start = (wide * 1pt - 113 * unit) / 2 + 11 * unit
      let line = dressed(7pt, isbn)
      let line = dressed(7pt * calc.min(1, 113 * unit / measure(line).width), isbn)
      let digit = calc.min(8pt, 8pt * (6.5 * unit / calc.max(..range(10).map(i => measure(dressed(8pt, str(i))).width))))
      let (above, below) = (measure(line).height + 4pt, 1.5pt + measure(dressed(digit, "0")).height)
      let from = (high * 1pt - above - tall - below) / 2
      put(0pt, from, block(width: 100%, align(center, line)))
      for (at, width, long) in bars { put(start + at * unit, from + above, rect(width: width * unit, height: tall + if long { longer } else { 0pt }, fill: black, stroke: none)) }
      for (i, number) in digits.enumerate() {
        let middle = if i == 0 { -7.5 } else { 7 * i - 0.5 + if i > 6 { 5 } else { 0 } }
        put(start + (middle - 3.5) * unit, from + above + tall + 1.5pt, block(width: 7 * unit, align(center, dressed(digit, number))))
      }
    }))
  }

  if title != none {
    let dressed(size, body, ..edges) = title-font(text(size: size, tracking: 0.06em, weight: if titles.style == "bold" { "bold" } else { "regular" }, top-edge: "cap-height", bottom-edge: "baseline", ..edges, upper(body)))
    context {
      // The fold can be a little off, so the text stays 1/16 of an inch away from it. It looks best on half of the spine.
      let thick = measure(dressed(10pt, title + author, top-edge: "bounds", bottom-edge: "bounds")).height
      let long = measure(dressed(10pt, title)).width + measure(dressed(10pt, author)).width + 30pt
      let size = calc.min(16pt, 10pt * (calc.min(spine - 0.125in, spine / 2) / thick), 10pt * ((height - 2 * margin) / long))
      mark("spine", size >= 7pt)
      if size >= 7pt {
        place(top + left, dx: bleed + width, dy: bleed + margin, rotate(90deg, reflow: true, block(width: height - 2 * margin, height: spine, align(horizon, dressed(size, title) + h(1fr) + dressed(size, author)))))
      }
    }
  }
}

// --- The book ---

#let book(body) = {
  // In a block of its own, as it would be part of the style of every paragraph as well
  { set document(title: details.title, author: details.author, description: details.description, date: datetime(year: details.date.at(0), month: details.date.at(1), day: details.date.at(2))) }
  set page(
    width: page-width + slug + spine-slug, height: page-height + 2 * slug, foreground: if s.crop-marks { crop-marks(s.cut * 1pt) },
    margin: (inside: s.inside * 1pt, outside: s.outside * 1pt, top: s.top * 1pt, bottom: s.bottom * 1pt),
    header: running("header"), header-ascent: 0pt, footer: running("footer"), footer-descent: 0pt,
  )
  set text(
    font: (s.font, "${FALLBACK}"), size: size, lang: s.lang, region: s.region, hyphenate: s.hyphenate, ligatures: s.ligatures,
    number-type: s.number-type, overhang: s.overhang, top-edge: 0.8em, bottom-edge: -0.2em,
    costs: if s.keep-lines { (widow: 100%, orphan: 100%) } else { (widow: 0%, orphan: 0%) },
  )
  set par(justify: s.justify, leading: leading, spacing: gap, linebreaks: "optimized",
    justification-limits: (spacing: (min: 75%, max: 150%), tracking: (min: -0.01em, max: 0.015em)))
  set par.line(numbering: _ => mark("line", none))
  set footnote.entry(gap: 0.3em, separator: line(length: 20%, stroke: 0.4pt))
  show footnote.entry: it => mark("note", none) + if s.print { h(it.indent) + super(numbering(it.note.numbering, ..counter(footnote).at(it.note.location()))) + h(0.05em, weak: true) + it.note.body } else { it }
  // On paper a link is only its words. The number of a footnote is a link too.
  show footnote: it => if s.print { h(0pt, weak: true) + super(counter(footnote).display(it.numbering)) } else { it }
  show link: it => if s.print { it.body } else { it }
  show raw: set text(font: s.font, size: 1.15em) // Typst makes it 0.8em
  body
  [#metadata((pages, headers))<running>]
  context [#metadata(query(<mark>).map(item => {
    let at = item.location().position()
    (..item.value, at.page, at.y / 1pt, at.x / 1pt)
  }))<marks>]
}
`
