<p align="center">
  <img src="docs/assets/rely-office-hero.svg" width="100%" alt="rely-office: Office files without an office suite. Safe Rust, WebAssembly, in process: read, draw, edit, save, together. 18 formats, 502 sheet functions, 5 React editors, 17 of 17 pages matching LibreOffice.">
</p>

<p align="center">
  <a href="#licence"><img alt="Licence: Apache-2.0, with attribution" src="https://img.shields.io/badge/licence-Apache--2.0%20%2B%20attribution-2563eb"></a>
  <a href="https://github.com/relybytes/rely-office/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/relybytes/rely-office/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://github.com/relybytes/rely-office/actions/workflows/fuzz.yml"><img alt="Fuzz" src="https://github.com/relybytes/rely-office/actions/workflows/fuzz.yml/badge.svg"></a>
  <img alt="unsafe: forbidden" src="https://img.shields.io/badge/unsafe-forbidden-15803d">
  <img alt="Rust and WebAssembly" src="https://img.shields.io/badge/Rust-WebAssembly-c2410c">
  <a href="https://www.npmjs.com/package/@relybytes/rely-office"><img alt="npm" src="https://img.shields.io/npm/v/@relybytes/rely-office?label=npm&color=cb3837"></a>
  <a href="https://github.com/relybytes/rely-office/packages"><img alt="npm on GitHub Packages" src="https://img.shields.io/badge/npm-GitHub%20Packages-7c3aed"></a>
</p>

<p align="center">
  <a href="#for-ai-products">For AI products</a> ·
  <a href="#see-it">See it</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#editing-together">Editing together</a> ·
  <a href="#checked-against-libreoffice">Fidelity</a> ·
  <a href="#formats">Formats</a> ·
  <a href="#roadmap">Roadmap</a>
</p>

**rely-office** is an Office editor to embed in AI products. An assistant or an agent reads Word,
Excel, PowerPoint and OpenDocument files as text, tables and a document tree, writes its work back
as a real docx, xlsx or pptx, and the person who asked for it reviews and edits the result in the
same page, alone or with colleagues, before it goes anywhere.

It reads, draws, edits and writes those files with no office suite anywhere: one Rust library, compiled to WebAssembly, that runs in process in Node
and in the browser. A server gets previews, thumbnails, search text and conversions from it; a page
gets five React editors, for documents, spreadsheets, slides, plain text and whiteboards (the Rely
Board format, `.rboard`), that several people can use at the same time.

It is built and maintained by [RelyBytes S.r.l.](https://relybytes.com) for the Drive of the
[Rely Platform](https://relyplatform.app), where it previews, indexes, edits and exports every
file a team stores. The library is published under the Apache License 2.0; the React editors add
one condition, a visible credit to RelyBytes S.r.l.

## For AI products

- **Give the model the content**: the text of any file for a prompt or a search index, sheets as
  tables, a document as a tree of headings, paragraphs, lists and tables, a presentation as
  slides. No screenshots, no OCR.
- **Let the model write real files**: it builds the tree or fills the cells, and rely-office saves
  a docx, odt, xlsx, ods, pptx or odp that opens in Word, Excel, PowerPoint and LibreOffice, with
  the formulas recalculated.
- **Keep a person in the loop**: what the model wrote opens in the React editors, where people
  correct it, comment on it and record their changes as tracked changes before it is sent.
- **Run where the data is**: in process on your server or in the browser, with no office suite and
  no external service, and every read bounded so an uploaded file cannot exhaust memory.

## See it

| Documents | Spreadsheets |
| --- | --- |
| <img src="docs/assets/editor-document.png" alt="The document editor with a meeting record: headings, a numbered list, a table, an equation and a quote, under a formatting toolbar with the font picker, beside the comments and notes"> | <img src="docs/assets/editor-sheet.png" alt="The spreadsheet grid with a monthly table, its totals computed by formulas, data bars, a threaded comment and a column chart drawn over the cells"> |
| **Slides** | **Together** |
| <img src="docs/assets/editor-slides.png" alt="The slide editor with the slide thumbnails, a slide with a title, three bullet points, a blue badge and two circles, and the speaker notes"> | <img src="docs/assets/editor-together.png" alt="Two document editors side by side on one shared document: on Anna's side, Marco's caret and selection appear with his name"> |

<p align="center">
  <img src="docs/assets/editor-whiteboard.png" width="100%" alt="The whiteboard editor with a frame titled Idee per la campagna holding a yellow and a pink note joined by an arrow, a connector labelled porta a leading to a green ellipse, Obiettivo, and a blue rotated square, Caso di studio, under the toolbar of tools, zoom, background and the list of contents">
</p>

**Whiteboard**: notes, shapes, connectors that follow what they join, frames, freehand and
images on an endless canvas, with a vote, a timer and reactions when people work on it together.

Every picture is the demo of the frontend package, `npm run demo` in
[`packages/rely-office-react`](packages/rely-office-react): the files it opens are made in the page
itself.

## How it works

<p align="center">
  <img src="docs/assets/rely-office-flow.svg" width="100%" alt="Office files go in; rely-office detects the format from the bytes, reads it within limits into one model, and gives back PDF and PNG previews, text for search, a tree for an editor, and files saved back.">
</p>

Every format is read into **one model**: a document becomes one tree whatever its format, a
workbook one editable spreadsheet, a presentation one list of slides. So a `.doc` from 1997, an
`.odt` and a `.docx` are drawn, indexed, edited and saved by the same code, and an editor never
knows which format it opened.

<p align="center">
  <img src="docs/assets/rely-office-architecture.svg" width="100%" alt="Three Rust crates, core, sheet and render, compile to three WebAssembly fronts that make two npm packages: @relybytes/rely-office for a Node server, and @relybytes/rely-office-react for pages, with the editors and the collaboration channel to a CollabRoom in the server.">
</p>

| Layer | What it gives | Where it runs |
| --- | --- | --- |
| `rely-office-core` | format detection from the bytes, text for search, the document tree, the slide model, the Rely Board and its shared geometry, the docx, odt, Markdown, HTML, pptx, odp and rboard writers | Rust, Node, browser |
| `rely-office-sheet` | the editable spreadsheet: 502 functions, names, `LET` and `LAMBDA`, comments and threads, charts, pivot tables, conditional formats, validation; xlsx, ods and csv out | Rust, Node, browser |
| `rely-office-render` | pages typeset through Typst into PDF and PNG, and boards into PDF, PNG and SVG | Rust, Node |
| `@relybytes/rely-office` | every call above, synchronous, no native addon | Node 18 or later |
| `@relybytes/rely-office-react` | reading and writing in the browser, `DocumentEditor`, `SheetGrid`, `SlideEditor`, `TextEditor`, `WhiteboardEditor`, and the collaboration channel | the browser, and the room on any JavaScript server |

**Safe on untrusted files.** The format comes from the bytes, never from the name alone; every
input is capped by [`Limits`](crates/rely-office-core/src/limits.rs) (input size, each decompressed
member, text, rows and columns, images), the spreadsheet caps sheets, cells and formula nesting,
`unsafe` is forbidden across the workspace, and seven `cargo-fuzz` targets run every week. A file from
a stranger cannot exhaust the process that opens it.

## Quick start

```sh
npm install @relybytes/rely-office        # the backend: Node 18 or later
npm install @relybytes/rely-office-react  # the browser: the runtime and the editors
```

Both are published to the public npm registry and to GitHub Packages; the
[backend README](packages/rely-office-node/README.md#install) says how to read them from
GitHub Packages.

### On the backend

```js
const office = require('@relybytes/rely-office');

office.extractText(bytes, 'contratto.docx');            // { format, text, truncated }
office.render(bytes, 'contratto.docx', { thumbnailWidth: 320 }); // { pdf, thumbnail, pages }
office.readDocumentTree(bytes);                         // the tree an editor opens
office.convertToDocx(doc);                              // a Word 97-2003 file as docx
office.renderBoard(office.readBoard(rboard).board, []); // a whiteboard as PDF, PNG or SVG
const sheet = office.openSheet(xlsx, 'conti.xlsx');     // edit, recalculate, save()
```

### In the browser

```tsx
import { DocumentEditor, initDocuments, openDocument } from '@relybytes/rely-office-react';
import '@relybytes/rely-office-react/styles.css';
import '@relybytes/rely-office-react/fonts.css'; // optional: metric-compatible Office fonts

await initDocuments();
const { document } = openDocument(bytes, { fileName }); // docx, doc, odt, Markdown or HTML
<DocumentEditor ref={editor} document={document} />;    // then editor.current.saveDocx()
```

`SheetGrid` edits a workbook from `openSheet`, `SlideEditor` a presentation from
`readPresentation`, `TextEditor` a text file from `openTextFile` and `WhiteboardEditor` a
`.rboard` from `readBoard` the same way. The package
READMEs, [backend](packages/rely-office-node/README.md) and
[frontend](packages/rely-office-react/README.md), have the whole API.

### From Rust

```toml
[dependencies]
rely-office-core = "0.10"    # reading, the document tree, the writers
rely-office-render = "0.10"  # PDF and PNG through Typst
rely-office-sheet = "0.10"   # the editable spreadsheet
```

```rust
use rely_office_core::{Limits, extract_text, read_document_tree, write_docx};
use rely_office_sheet::{CellRef, Locale, Workbook, write_xlsx};

let bytes = std::fs::read("contratto.docx")?;
let text = extract_text(&bytes, Some("contratto.docx"), &Limits::default())?;
let copy = write_docx(&read_document_tree(&bytes, &Limits::default())?)?;

let board = rely_office_core::read_board(&std::fs::read("idee.rboard")?, &Limits::default())?;

let mut workbook = Workbook::new();
workbook.set_input(0, CellRef::new(0, 0), "=SOMMA(B1:B9)", Locale::Italian)?;
let xlsx = write_xlsx(&workbook)?;
```

### From a terminal

```sh
cargo run -p rely-office-cli -- pdf contract.docx       # writes contract.docx.pdf
cargo run -p rely-office-cli -- png sales.xlsx          # one PNG per page
cargo run -p rely-office-cli -- rewrite relazione.doc   # a doc converted to docx
cargo run -p rely-office-cli -- ods sales.xlsx          # a spreadsheet saved as ods
cargo run -p rely-office-cli -- pdf idee.rboard         # a whiteboard on one page
```

## Editing together

Documents, presentations, spreadsheets, text files and whiteboards can be edited by several people at once,
each seeing the others' carets and selections, each undoing only their own edits. The library
carries both ends of the channel and no transport: the host owns the WebSocket, who may join, and
where the room and the versions are stored.

<p align="center">
  <img src="docs/assets/rely-office-collaboration.svg" width="100%" alt="Anna's page says hello to the room in your server and seeds the file; Marco joins and gets the shared document; edits and presence pass through the room; when Anna saves, the host checks the claim and the room tells Marco nothing is unsaved.">
</p>

| Kind | Shared as | Why |
| --- | --- | --- |
| documents, presentations, text | a Yjs document, merged by its CRDT | text and lists of shapes merge without anyone deciding |
| whiteboards | a Yjs document, through `SharedBoard` | notes, shapes and connectors merge like shapes on a slide; the vote, the timer and the reactions live in the room, never in the file |
| spreadsheets | operations the room puts in one order | a formula, a sort or a row insert rewrites cells across sheets, so every client's engine applies each edit in the same order; formulas written meanwhile have their references moved |

A server runs a room in a few lines, with no React and no TipTap installed:

```ts
import { CollabRoom } from '@relybytes/rely-office-react/collab';

const room = new CollabRoom(storedState, {
  events: { update: append, operation: append, saveClaim: verifyThenMarkSaved },
});
socket.on('message', (frame) => room.receive(peer.id, new Uint8Array(frame)));
room.join({ id: peer.id, canWrite, send: (frame) => socket.send(frame) });
```

The protocol, the room's state and the save handshake are in
[docs/collaboration.md](docs/collaboration.md).

## Checked against LibreOffice

Pages are typeset by rely-office and compared with the print of LibreOffice on a corpus of
Italian business documents, spreadsheets and slide decks: every page passes.

<p align="center">
  <img src="docs/assets/rely-office-fidelity.svg" width="100%" alt="Bar chart: the distance of each of the 17 corpus pages and slides from LibreOffice's print, all between 0.003 and 0.023, under the pass threshold of 0.03.">
</p>

| rely-office | LibreOffice |
| --- | --- |
| <img src="docs/assets/compare-rely-office.png" alt="A priced quote as rely-office typesets it: title, customer, a table of five items with totals and VAT, and the conditions"> | <img src="docs/assets/compare-libreoffice.png" alt="The same quote as LibreOffice prints it, line for line the same"> |

The method, the fonts and the figures are in [docs/rendering.md](docs/rendering.md); CI runs the
comparison on every push.

## Formats

| Format | Detect | Text for search | Render | Open in an editor | Save as |
| --- | --- | --- | --- | --- | --- |
| docx, docm | yes | body, headers, footers, notes | pages with sections, floating objects, shapes, charts, SmartArt and equations | `DocumentEditor`, with comments, tracked changes, equations, images and the document's fonts | itself, odt, Markdown, HTML; the macros of a docm kept, never run |
| doc (97-2003, Word 6 and 95) | yes | every story | pages | `DocumentEditor` | docx or odt |
| odt | yes | body, headers and footers | pages | `DocumentEditor` | itself, docx, Markdown, HTML |
| md, html | by name or doctype | yes | pages | `DocumentEditor` | itself, docx, odt |
| xlsx, xlsm | yes | every sheet | pages with print settings, formats, rules, pictures and charts | `SheetGrid`, with names, threaded comments, charts and pivot tables | itself, ods, csv; macros kept, never run |
| ods | yes | every sheet | pages | `SheetGrid` | itself, xlsx, csv |
| xls | yes | every sheet | pages | `SheetGrid` | xlsx |
| xml, Excel 2003 XML (SpreadsheetML) | yes, by its namespace | every sheet | pages with styles, merges and page setup | `SheetGrid`, formulas read from R1C1 | xlsx, ods, csv |
| csv, tsv | by name | yes | pages | `SheetGrid` | itself, xlsx, ods |
| pptx, pptm, odp | yes | slides and notes | slides with masters, fills, tables, pictures, charts and SmartArt | `SlideEditor`, with notes, transitions and animations | itself, pptx or odp; macros kept, never run |
| ppt (97-2003) | yes | every text atom | slides | `SlideEditor` | pptx or odp |
| txt | by name | yes | - | `TextEditor`, encoding, byte order mark and line ending kept | itself |
| rboard (Rely Board) | yes | notes, shapes, text, frame titles, connector labels and image descriptions, in reading order | the board on one page, a page per frame or one frame, as PDF, PNG and SVG; emoji drawn with Noto Emoji | `WhiteboardEditor`, with frames, connectors, freehand, images, votes, a timer and reactions; at most 1,000 objects | itself |

The old binary formats and Excel 2003 XML are read, never written: saving one gives its modern
twin.

## Roadmap

<p align="center">
  <img src="docs/assets/rely-office-roadmap.svg" width="100%" alt="Releases 0.1 to 0.10: read and index, render and write, fidelity, layout, draw and edit, editor components, complete editing, editing together, and the finishing touches.">
</p>

Ten releases took the library from text extraction to a suite people edit together. Since then,
0.15 added the Rely Board, a whiteboard format with its editor, its render and its shared
geometry ([docs/board-format.md](docs/board-format.md)), and 0.16 caps a board at 1,000 objects
and draws its emoji with Noto Emoji. What comes next is in the [roadmap](docs/roadmap.md), the
changes of each release in [CHANGELOG.md](CHANGELOG.md).

## Build and test

```sh
cargo test --workspace
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version "$(node scripts/build-npm.mjs --print-bindgen-version)" --locked
node scripts/build-npm.mjs                          # writes both packages to dist/
node packages/rely-office-node/test/smoke.cjs       # every Node export
(cd packages/rely-office-react && npm test)         # the editors over the real WebAssembly
(cd packages/rely-office-react && npm run demo)     # the demo of the pictures above
SOFFICE=soffice node scripts/corpus.mjs             # pages compared with LibreOffice
```

## Layout

| Path | Purpose |
| --- | --- |
| [`crates/rely-office-core`](crates/rely-office-core) | detection, text, the document tree and its looks, fonts, Markdown and HTML, the slide model, the writers |
| [`crates/rely-office-render`](crates/rely-office-render) | documents to Typst source, typeset to PDF and PNG |
| [`crates/rely-office-sheet`](crates/rely-office-sheet) | the editable spreadsheet: formulas, names, recalculation, comments, charts, pivot tables, rules; xlsx, ods and csv out |
| [`crates/rely-office-cli`](crates/rely-office-cli) | the `rely-office` command |
| [`crates/rely-office-wasm`](crates/rely-office-wasm), [`-render-wasm`](crates/rely-office-render-wasm), [`-sheet-wasm`](crates/rely-office-sheet-wasm) | the WebAssembly fronts |
| [`crates/rely-office-corpus`](crates/rely-office-corpus) | the page comparison with LibreOffice |
| [`packages/rely-office-node`](packages/rely-office-node) | the backend package, and `model.d.ts`, the model both packages declare |
| [`packages/rely-office-react`](packages/rely-office-react) | the frontend package: the browser runtime, the editors, the collaboration channel and the demo |
| [`corpus/`](corpus) | the Italian documents of the comparison |
| [`fonts/`](fonts) | metric-compatible faces and Noto Emoji under the SIL Open Font License 1.1, and DejaVu Math TeX Gyre for equations |
| [`fuzz/`](fuzz) | cargo-fuzz targets |

The design is in [docs/](docs/README.md): [architecture](docs/architecture.md),
[rendering](docs/rendering.md), [editing](docs/editing.md),
[collaboration](docs/collaboration.md), [the document tree](docs/document-tree.md) and the
[roadmap](docs/roadmap.md).

## Free to use, with credit

Use rely-office in any project, open source or commercial, free or paid, at no cost. The one
condition is the credit: whoever ships rely-office, or a product built on it, shows this line
where the product lists the software it uses (its documentation, credits, "About" screen or
licences page) and keeps the `NOTICE` file with it.

> Office files powered by [rely-office](https://github.com/relybytes/rely-office), by
> [RelyBytes S.r.l.](https://relybytes.com)

The React editors also show a small "Powered by RelyBytes S.r.l." line at their bottom left, as
the credit to their maker. Keeping it visible is a condition of their licence: the line may follow
your theme's colours and font, but it stays. To take it off your product,
[contact us](https://relybytes.com/en/contact): with our written permission, the `poweredBy={false}` prop of each
editor hides it.

## Licence

rely-office is released under the [Apache License 2.0](LICENSE), a licence approved by the Open
Source Initiative and used by projects such as Kubernetes and Android. The React editors,
`@relybytes/rely-office-react` from 0.11.0, add one term to it,
[LICENSE-ATTRIBUTION](LICENSE-ATTRIBUTION): the "Powered by RelyBytes S.r.l." line stays visible
wherever an editor is shown. In plain words:

| You can | You must | You don't have to |
| --- | --- | --- |
| use it for free in any project, open source or commercial, free or paid | show the credit of [NOTICE](NOTICE) where your product lists third-party software, and keep `NOTICE` and `LICENSE` with it | publish the code of your product |
| show the React editors to your users, with your theme | keep the "Powered by RelyBytes S.r.l." line of each editor visible, unless we gave you written permission to remove it | show any credit line when you only read, convert or render files on a server |
| change it and ship it inside your product, on a server, in the browser or in an app | mark the files you changed as changed | ask for permission or pay anything |
| combine it with code under any other licence, closed ones included | keep the copyright notices of RelyBytes S.r.l. in the files | use the Apache licence for your own code |

The [LICENSE](LICENSE) and [LICENSE-ATTRIBUTION](LICENSE-ATTRIBUTION) files are the text that counts. One file,
`crates/rely-office-core/src/geometry/enhanced_presets.rs`, is generated from a LibreOffice table
and stays under the Mozilla Public License 2.0; the fonts in `fonts/` carry their own licence texts;
[NOTICE](NOTICE) lists both. Releases before 0.10.2 were published under the Mozilla Public
License 2.0.

## Contributing

Contributions are welcome under the Developer Certificate of Origin: sign off every commit
(`git commit -s`). There is no contributor licence agreement, so the licence of a contribution is
the licence of the project. See [CONTRIBUTING.md](CONTRIBUTING.md). Security reports go through
the private channel in [SECURITY.md](SECURITY.md), never a public issue.
