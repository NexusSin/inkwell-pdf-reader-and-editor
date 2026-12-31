# Features, compared with Acrobat Reader

Inkwell aims at the free, offline tool set of Adobe Acrobat Reader. This table lists what Reader offers for free and
where Inkwell stands. Adobe's online services (cloud storage, sharing, sending for signature, the AI assistant) and
the paid Acrobat Pro tools are out of scope; Inkwell has a few page tools of its own, listed at the end.

✓ available · ◐ partly · ✗ not available

## Viewing and navigating

| Reader | Inkwell | Notes |
|---|---|---|
| Open PDFs, drag and drop, "Open with", recent files | ✓ | Home screen with recent files in the desktop app; File > Open Recent |
| Password-protected PDFs | ✓ | Asks for the password. A PDF that opens but is marked “no changes” can be edited, saved and translated once you confirm it is yours; saving keeps its protection exactly |
| Page thumbnails | ✓ | Also used to rotate, delete, reorder and insert pages |
| Bookmarks pane | ✓ | Nested outline; a bookmark jumps to its page |
| Attachments pane | ✓ | Document attachments and file-attachment comments; saved where you choose, never opened |
| Layers pane | ✓ | Show or hide optional content on screen |
| Page layouts: single page, scrolling, two-up, two-up scrolling, cover page | ✓ | More menu or View menu |
| Zoom in/out, fit page, fit width, actual size, Ctrl+wheel | ✓ | Actual size is 96 dpi, like Reader's 100% |
| Marquee zoom | ✓ | Z, or the button by the zoom box |
| Rotate view | ✓ | Display only; rotating pages themselves is in the Pages pane |
| Full screen mode | ✓ | Ctrl+L; arrows, Space and clicks turn pages |
| Read mode | ✓ | Ctrl+H |
| Hand tool | ✓ | H, or hold Space with any tool |
| Find text | ✓ | Ctrl+F |
| Previous view / next view | ✓ | Alt+Left / Alt+Right |
| First, last, go to page | ✓ | Home, End, the page box |
| Links inside the document and to the web | ✓ | Web links ask before opening in the browser (desktop app) |
| Select and copy text | ✓ | |
| Tabs for several documents | ◐ | Each document opens in its own window |
| Dark theme | ✓ | System, light or dark (Preferences) |
| Replace document colours (high contrast) | ✓ | Dark pages, white on black, yellow on black |
| Read out loud | ✓ | This page or to the end, with Pause, Resume and Stop. English in a natural voice that comes with the desktop app (Kokoro, 28 voices), other languages and the web edition in the system's voices (on Linux, speech-dispatcher). Voices and speed in Preferences |
| Document properties | ✓ | Title, author, subject and keywords can also be edited |
| Keyboard shortcuts | ✓ | Press ? for the list |

## Commenting

All comments are saved as standard PDF annotations with their author, dates and replies, so Reader and other PDF
readers show them and can reply to them.

| Reader | Inkwell | Notes |
|---|---|---|
| Sticky note | ✓ | N |
| Highlight, underline, strikethrough text | ✓ | Select text, then pick from the menu that appears |
| Squiggly underline | ✓ | |
| Highlight text by dragging across it; an area on blank paper | ✓ | U, then drag |
| Text box, callout | ✓ | X; the arrow of a callout points where you pressed |
| Pencil (freehand drawing) | ✓ | D |
| Rectangle, oval, line, arrow, polygon, connected lines, cloud | ✓ | R, then pick the shape |
| Stamps, dynamic stamps (name and time), custom image stamps | ✓ | Twelve standard stamps, plus stamps you make (your words, any colour, outline, solid or double line), kept on this device |
| Comment on any markup | ✓ | The Comment button on the selected item |
| Comments list, replies, filter | ✓ | Ctrl+Shift+C; comments already in the file can be answered |
| Author name | ✓ | Preferences, or "Change" in the comments list |
| Eraser for drawings | ◐ | Select a drawing and delete it |
| Attach a file as a comment | ✗ | Attachments already in a file can be saved |
| Insert/replace text markup, comment status, summarise comments | ✗ | |

## Fill & Sign

| Reader | Inkwell | Notes |
|---|---|---|
| Fill in form fields | ✓ | Text, check boxes, radio buttons, lists |
| Add text anywhere | ✓ | T |
| Check mark, cross, dot, circle, line | ✓ | K, then pick the mark; also a star and a filled square, in five sizes and any colour |
| Resize and restyle what you placed | ✓ | An item just placed stays selected with handles, so it can be sized and recoloured before the next one |
| Colours | ✓ | Quick swatches, plus ten hues in six shades, recent colours and any colour by its code |
| Signature: draw, type or image | ✓ | Typed in thirteen handwriting styles; kept on this device (on by default) and offered straight from Sign |
| Initials | ✓ | I |
| Date | ✓ | |
| Validate certificate-based digital signatures | ✗ | Signature fields are shown, but certificates are not checked |

## Editing the document's own text

Acrobat Reader cannot change a PDF's own text; that is an Acrobat Pro tool. Inkwell can, one line at a time.

| Acrobat Pro | Inkwell | Notes |
|---|---|---|
| Change existing text | ◐ | E, then click a line; every line that can be changed is outlined. The paragraph opens with its words' looks (bold and italic words stay so) and a note of its alignment. The old words are removed from the page, not covered, and the new ones are set as a word processor would: centred on the same axis, to the same right edge, justified with a ragged last line, or from the same left edge and indents, at the same size, pitch and colour, in the document's own font when it has the characters, else the same font installed on this computer, else one of the same design or metrics, and a standard font only last. Longer text wraps within the paragraph; text that runs over what is below asks, and only Shrink to fit makes it smaller. Undo takes an edit back exactly |
| Change text in scanned pages | ◐ | Desktop app. Clicking a scanned page with Edit text on offers to recognise its text (on this computer; English, French, German, Spanish, Italian, Chinese and Russian, chosen in Preferences). A recognised line is painted over in the colour of the paper and the new words are drawn in Helvetica, at the size and in the colour of the old ones |
| Reflow a paragraph | ✗ | Each line stays on its own line; longer text is not wrapped onto the next |
| Keep the document's own embedded font | ✗ | Embedded fonts usually hold only the letters the document already used |
| Text inside a page pulled in from another PDF (a form XObject: LaTeX cover pages, headers drawn on every page) | ✓ | Only the copy you clicked changes; the same header on other pages keeps its text |
| Rotated or slanted text | ✗ | Whiteout and Text can cover and replace it |

## Measuring

| Reader | Inkwell | Notes |
|---|---|---|
| Distance, perimeter, area | ✓ | M; units (mm, cm, in, pt) and a scale ratio in Preferences; saved as measurement annotations |
| Snap to content, cross-hairs | ✗ | |

## Printing

| Reader | Inkwell | Notes |
|---|---|---|
| Print all pages, the current page, or a range | ✓ | The desktop app lists the printers and copies itself and prints straight to the one picked; elsewhere, the browser's print dialog follows |
| Print with or without comments | ✓ | |
| Fit to paper or actual size | ✓ | Landscape pages turn to fit portrait paper in mixed documents |
| Booklet, poster, several pages per sheet | ✗ | |

## Out of scope

- **Adobe services:** cloud storage, Share, Request e-signatures, Adobe accounts, the AI assistant.
- **Acrobat Pro tools:** reflowing edited paragraphs, making whole scanned documents searchable (OCR text layers),
  export to Office formats, compression, passwords, redaction. Inkwell's whiteout covers content but does not remove it; it is not redaction.
- **Rich media:** 3D models, video, sound and Liquid Mode.

## Inkwell's own tools

- **Pages:** rotate, delete, reorder, insert blank pages, insert pages from another PDF.
- **Whiteout.**
- **Save a flattened copy:** comments and form fields become part of the pages.
- **Export the text:** writes the document's text, page by page, to a text file.
- **Translate (desktop app):** a panel shows the current page in another language and follows the page being read;
  Translate all pages, a selection, Copy and Save as text. Offline, with Mozilla's Firefox Translations models: 57
  languages to and from English, and between them through English. Each language is downloaded once, when first
  needed and only after you agree; Preferences lists them, with Remove. The PDF is not changed.
- **Save translated copy (desktop app):** a new PDF in the chosen language whose text keeps every property of the
  original's: the same fonts (the document's own, or the same font installed on this computer, found by its
  PostScript or full name; otherwise a font of the same design or the same metrics, such as TeX Gyre Pagella for
  Book Antiqua or Liberation Serif for Times New Roman; the summary names any font that had to be replaced, what
  replaced it and how it matches, and, when a closer match is not installed, the Linux package that adds it), the same size (never
  made smaller), colour, bold and italic words, alignment (justified text stays justified), first-line and hanging
  indents, line spacing and space between paragraphs. The fonts are embedded as real fonts, so the copy's text can
  be edited in other PDF editors too. When the translation is longer, the text flows on, column to column, onto new
  pages of the same size and margins; the summary says how many pages there were and are. Formulas, equations and
  code stay exactly as drawn; names (people, projects, products, identifiers, addresses, the authors of each
  reference) are kept as written, while the sentence around them is translated in the new language's word order;
  a table of contents keeps each level's numbers, titles and page numbers at their tab stops, an entry that wraps
  staying one entry; abbreviations the document defines take the new language's form everywhere (IA becomes AI in
  English), listed in the summary, each with one long form set right before its bracket ("High Performance Computing
  (HPC)", "Direct Memory Access (DMA)"); each contents entry is worded as the heading it points to; the copy's spelling
  is checked against a dictionary of its language (downloaded with the language, for the 36 languages that have one):
  plain misspellings are fixed, other unknown words get their sentence translated again, and the rest are listed in
  the summary (and, if asked, highlighted in the copy); text already in
  the new language is kept as it is drawn; figures keep their
  place in documents from a word processor; algorithms are translated line by line, their keywords the same way throughout,
  with their formulas as drawn; tables keep their columns, with cells growing to fit; figures and tables that do not
  fit at the foot of a page go to the top of the next while the text fills the page; running heads and footers repeat, with page numbers counted again; footnotes, links, internal
  references and bookmarks follow their text. Forms, slides and posters keep their pages. Scanned pages are kept and
  listed. Right to left, joined scripts and Asian line breaking are handled, and the text stays selectable. The title
  and bookmarks are translated too.
- **Export pages as images:** PNG or JPEG at 96, 150 or 300 dpi; several pages come as one ZIP.
