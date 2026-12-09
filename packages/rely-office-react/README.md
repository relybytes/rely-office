# @relybytes/rely-office-react

Office editors to embed in AI products: the place where what an assistant or an agent wrote
becomes a docx, xlsx or pptx that a person reviews, corrects and comments on before it is sent.

Office documents in the browser, for the frontend: a docx, doc, odt, Markdown or HTML file, a
pptx, ppt or odp and an xlsx, xls, ods or csv read and written by [rely-office](https://github.com/relybytes/rely-office)
compiled to WebAssembly, a Rely Board whiteboard (`.rboard`), five React editors over them, and
real-time collaboration over Yjs.

| Component | Edits | Saves |
| --- | --- | --- |
| `DocumentEditor` | the document tree in a rich-text editor (TipTap): headings, Word's named styles, fonts, sizes, line spacing, every mark of the tree, nested lists, tables with merged cells and resizable columns, images resized, floating images with their wrapping and side, comments, tracked changes recorded while typing, footnote references, equations, page breaks, a page view with headers and footers, find and replace, a format painter | docx, odt, Markdown or HTML |
| `SheetGrid` | a `SheetDocument`: cells, formulas with function suggestions, styles, borders, number formats, merges, conditional formats and data validation with their editors, comments, defined names, charts made from a selection, changed, dragged and resized, rows and columns resized by drag, and inserted, deleted, cleared, hidden, resized, moved (by drag too), frozen and sorted from the menus of their headers and of the cells, the format painter, the fill handle, frozen panes, sort and filter, the file's pictures, sheets, the clipboard | xlsx, ods or csv |
| `SlideEditor` | the slide model: shapes moved along guides, resized, rotated, selected several at a time, copied and written into, preset shapes, text styled, pictures, tables edited cell by cell, backgrounds, slides added, duplicated, reordered and hidden, speaker notes, transitions and animations, the slide show | pptx or odp |
| `TextEditor` | a plain text file, its caret and its long lines wrapped or not | the same file, in its encoding, byte order mark and line ending |
| `WhiteboardEditor` | a board: notes, shapes, text, connectors, freehand, images and frames, the reading-order list of its contents, and in a room the others' pointers, a vote, a timer and reactions | `.rboard` |

Every editor takes the office keys (Ctrl or Cmd with C, X, V, Z, Y, A and D where it makes sense,
Delete, Escape, Enter and F2) and hands Ctrl+S to the host through its `onSaveShortcut` prop, so
the browser's "Save page as" never opens; the table of each editor's keys is in
[docs/keyboard-shortcuts.md](../../docs/keyboard-shortcuts.md).

The backend has its own package, [`@relybytes/rely-office`](../rely-office-node/README.md), with
the same model plus rendering to PDF and PNG, which this package leaves out: the typesetter is
31 MB of WebAssembly and belongs on a server.

## Install

```sh
npm install @relybytes/rely-office-react
npm install react react-dom @tiptap/core @tiptap/pm @tiptap/react @tiptap/starter-kit @tiptap/extension-image @tiptap/extension-list @tiptap/extension-table
```

React 18 or later and TipTap 3 are peer dependencies, so an application that already has them
keeps one copy. Each release is published to the public npm registry and to GitHub Packages
under the `@relybytes` scope; reading it from GitHub Packages needs the `.npmrc` of the
[backend package](../rely-office-node/README.md#install).

## Load the WebAssembly

Two modules, loaded once and only when needed: `initDocuments` for documents and presentations,
`initSheets` for spreadsheets. By default each fetches its `.wasm` next to the module, which
webpack, Next.js and Vite resolve as an asset; pass a URL or the bytes otherwise.

```ts
import { initDocuments, initSheets } from '@relybytes/rely-office-react';

await initDocuments();
await initSheets('/static/rely_office_sheet_wasm_bg.wasm');
```

## A document

```tsx
import { DocumentEditor, ITALIAN_DOCUMENT_EDITOR_LABELS, openDocument, type DocumentEditorHandle } from '@relybytes/rely-office-react';
import '@relybytes/rely-office-react/styles.css';

const { document, report } = openDocument(bytes, { fileName: 'verbale.docx' }); // docx, doc, odt, md or html
const editor = useRef<DocumentEditorHandle>(null);

<DocumentEditor
  ref={editor}
  document={document}
  labels={ITALIAN_DOCUMENT_EDITOR_LABELS}
  onChange={(next) => scheduleAutosave(next)}
  onImageFile={async (file) => (file.size > 10_000_000 ? null : new Uint8Array(await file.arrayBuffer()))}
/>;

const docx = editor.current!.saveDocx(); // Uint8Array
const odt = saveDocumentAs(editor.current!.getDocument(), 'odt'); // or 'docx', 'markdown', 'html'
```

The macros of a docm ride along unrun and `saveDocx` writes them back, so the bytes are a docm
again (`report.macros` says the file held some); the same holds for a pptm in the slide editor
and an xlsm in the grid, whose `sheet.macros()` answers `kept`, `dropped` or `none`.

The page keeps the width of the document's page, so its lines break where the file's do: a
narrower editor scrolls the page sideways instead of narrowing it (on a phone, under 720 pixels,
the text follows the screen). The page's own header and footer are edited on the page, over and
under the text. A rail of buttons at the right edge opens a panel on what the document holds
around its text, one tab at a time, each button with how many items it holds: the comments with
their replies and their resolved state, the notes in the order the text refers to them, and the
headers and footers the page does not edit in place (a first or even page's, an earlier
section's), reached also from a button under the page header. The panel sits beside the page when
the editor is wide enough for both, and opens over the canvas otherwise (Escape or its close
button closes it); a document that comes with comments or notes opens it beside the page. Each is
a small editor with the same schema as the page, so a header keeps its table and its logo. The
toolbar adds a comment on the selection (by `author`, or `labels.you`) and a footnote at the
caret, and opens the panel on them; deleting a comment or a note takes its marks or its reference
out of the text, and saving keeps only what the text still refers to, the notes numbered in order.
`sidePanel={false}` leaves the panel, the rail and the header and footer to the host. Comments
are tinted from `--rely-comment` over `--rely-surface`, so they read in a dark theme too.

The toolbar sets the font, the size and the line spacing, and the style list holds Word's
named styles (title, subtitle, intense quote, caption, no spacing) beside the headings: they are
written to the docx as Word's own styles. `pageView` (or its toolbar button) lays the text on pages
of the document's size, with its margins, its header and its footer and the pages numbered; a
paragraph that does not fit is split between its lines and a table between its rows, and the page
number and page count a header or a footer shows are filled in on each page. A page break goes in
at the caret. Ctrl+F opens find and replace. The format painter copies the formatting of the
selection and paints it on the next one, once with a click and until Escape with a double click;
Ctrl+Shift+C and Ctrl+Shift+V copy and paste a formatting as in Word. With tracked changes on (`trackChanges`, or the
toolbar), what is typed is marked inserted, what is deleted stays, marked deleted, and a change of
formatting keeps the formatting it replaced, all by `author`, until it is accepted or rejected,
one change or all of them; rejecting a formatting change puts the old formatting back.
An image is resized by dragging its corner, its proportions kept, and a table column by dragging
its edge; both sizes are saved. A floating image stands beside the text on its side; chosen, the
toolbar sets how the text goes around it (in line, square, top and bottom, behind or in front of
the text) and its side, and it is saved where it was placed.
A table keeps the look the document gives it, drawn as it is and saved as it was: its lines, the
margins of its cells, and each cell's fill, edges and vertical alignment, as do the borders and
shading of a paragraph. A cell whose text is edited keeps its look; a table, a row or a column
added in the editor has none of its own, and a new table is saved with Word's grid.

An image pasted, dropped or inserted from HTML never keeps a source outside the document, nor
the media index another document gave it: unless it is one of this document's own images, its
bytes are fetched (without credentials, when the page that serves them allows it through CORS,
up to 10 MB each, 50 images and 40 MB a paste, four at a time), checked to be PNG, JPEG, GIF or
WebP, handed to `onImageFile` like a chosen file, and inserted as a new image of the document;
one that cannot be fetched leaves its alternative text. `imageSource` must give the same string
for the same item every time (cache an object URL rather than make one per call): a pasted image
is taken as one of the document's own only when its source equals it. A colour, font size or font family pasted
with a value other than a plain one (`var()`, `calc()`, `url()`, `;`) is dropped.

A host that stores images itself passes `externalImages: { resolve, upload?, labels? }`: an
image node with a `ref` and no `media` is drawn from the address `resolve(ref, { refresh })`
gives (asked again with `refresh: true` when it fails to load), with a loading and an unavailable
placeholder, and with `upload` an inserted, pasted or dropped image is uploaded and inserted as
`{ ref }` with no bytes. Saving to a file writes such an image as its alternative text
([docs/editing.md](../../docs/editing.md#images-the-host-keeps)).

What the editor does not show rides along and is written back untouched: the page, the sections
and the embedded objects. `report` counts what the mapping had to leave out: marks a code run
cannot carry and images whose bytes are missing.

`features="markdown"` makes the editor offer only what Markdown and a Drive "Documento" body
hold (paragraphs, headings 1 to 6, bold, italic, underline, strike, inline code, links, bulleted,
numbered and task lists, quotes, code blocks, rules, tables, images and line breaks): the
toolbar, the context menu and the shortcuts lose the rest, there is no side panel, page view or
track changes, and the schema has no node or mark for anything else, so a paste cannot bring it in
and a docx opened in it keeps its text without its formatting
([docs/editing.md](../../docs/editing.md#the-markdown-profile)).

A host that draws its own editor uses the mapping and the extensions without the component:

```ts
import { Editor } from '@tiptap/core';
import { createRelyDocumentExtensions, documentTreeToEditor, editorToDocumentTree } from '@relybytes/rely-office-react';

const { document } = documentTreeToEditor(tree);
const editor = new Editor({ extensions: createRelyDocumentExtensions({ extensions: myOwn }), content: document.content });
const back = editorToDocumentTree({ ...document, content: editor.getJSON() });
```

## A spreadsheet

```tsx
import { SheetGrid, ITALIAN_SHEET_GRID_LABELS, WorkbookTooLargeToEditError, openSheet } from '@relybytes/rely-office-react';

const sheet = await openSheet(bytes, 'conti.xlsx', { locale: 'it' });

<SheetGrid sheet={sheet} labels={ITALIAN_SHEET_GRID_LABELS} onChange={() => setDirty(true)} />;

const xlsx = sheet.save(); // or sheet.saveOds(), sheet.saveCsv(0)
```

A workbook with more than 1,000,000 cells with content is not opened for editing, as Google
Sheets does with its own limit: `openSheet` throws a `WorkbookTooLargeToEditError` (code
`WORKBOOK_TOO_LARGE_TO_EDIT`, with `cellCount` and `limit`) and the host offers the file's
download and its PDF preview instead, which no such limit applies to. An open workbook refuses,
with the same error, an edit that would grow it past the limit; the grid shows
`labels.tooLargeToEdit` and changes nothing. `maxEditableCells` sets another limit and `null`
leaves only the engine's own cap of 2,000,000 cells:

```ts
try {
  sheet = await openSheet(bytes, 'conti.xlsx', { maxEditableCells: 1_000_000 });
} catch (error) {
  if (error instanceof WorkbookTooLargeToEditError) showDownloadAndPreview(error.cellCount, error.limit);
  else throw error;
}
```

The grid changes the workbook in place and draws only the cells in view, so a large sheet scrolls
as a small one. A cell is typed into directly or through the formula bar; Enter, Tab and the
arrows move, Shift extends, Delete clears, Ctrl+B, I and U style, Ctrl+Z and Ctrl+Y undo and redo.
The formula bar shows a formula in the workbook's locale, `=SOMMA(A1;0,5)` in Italian. A copy inside the workbook
pastes its formulas with their references moved, a cut and paste moves the cells with their
formulas and look; text from another program is pasted as typed cells. A value a stop validation refuses is not written, and the message of the rule is shown.
A cell with a list validation shows an arrow that opens all its choices (also Alt+Down), see
[editing.md](../../docs/editing.md#list-validation-in-the-grid).

Dragging the edge of a column or row header resizes it and a double click fits it; dragging the
square at the corner of the selection fills the cells it reaches, numbers along their trend, dates
a day at a time, months, weekdays and numbered texts counting on, formulas with their references
moved (Ctrl+D and Ctrl+R fill down and right). The toolbar sorts by the active column, puts filter
buttons on the table (each opens the list of its values to show), freezes the rows and columns
above and left of the active cell, sets borders, and opens the panels that add and remove the
conditional formats and the validations of the selection. While a formula is typed the functions
it could be calling are offered in the locale's names; Tab or Enter takes one. The pictures and
charts of the file are drawn over the cells, each chart from the cells as they are now.

The comments panel writes the comment of the active cell (by `author`), a new one opening a
thread as Excel 365 does, answers it, resolves and reopens it, and a commented cell shows a mark
and its comment with the replies on hover; the names panel defines the names formulas read. The
charts panel inserts a chart of the selection in the type chosen, and changes the chosen one: its
type, title, legend, stacking and data. A chart is chosen by a click, moved by dragging it,
resized by its corner and removed with Delete. The pivot panel makes a pivot table of the
selection, places each column of it on the rows, the columns, the values (with how they are
summarised) or the filters, sets its form (compact, outline or tabular), where its subtotals go
and whether its labels repeat, and refreshes and removes the tables of the sheet.

## A presentation

```tsx
import { SlideEditor, ITALIAN_SLIDE_EDITOR_LABELS, readPresentation, type SlideEditorHandle } from '@relybytes/rely-office-react';

const presentation = readPresentation(bytes); // pptx, odp or ppt
const slides = useRef<SlideEditorHandle>(null);

<SlideEditor ref={slides} presentation={presentation} labels={ITALIAN_SLIDE_EDITOR_LABELS} />;

const pptx = slides.current!.savePptx(); // or saveOdp()
```

A shape is moved by dragging it or with the arrows (Shift for larger steps), resized from its
corners, rotated from the handle above it (Shift for steps of 15 degrees) and written into with a
double click or Enter; the formatting of each run is kept while its text changes. A moved shape
snaps to the edges and centres of the slide and of the other shapes, and a guide shows where (Alt
moves freely). Shift and a click, or a box dragged over the slide, select several shapes, which
move, colour, copy and delete together; Ctrl+C, Ctrl+X, Ctrl+V and Ctrl+D copy, cut, paste and
duplicate them, and text or an image pasted from elsewhere becomes a text box or a picture. The
shapes menu draws twenty presets, from the triangle to the speech bubble. A table is written into
cell by cell, with rows and columns added or removed and each cell coloured. What a slide draws
from its layout and master shows locked. Ctrl+Z and Ctrl+Y undo and redo every change, a drag as
one, up to 100 of them.

The effects panel sets the slide's transition, its duration and when it advances, and adds,
orders and times the animations of the selected shapes. F5, or the play button, plays the show
over the whole screen: a click, the space bar or an arrow runs the next animation or brings the
next slide in with its transition, hidden slides are skipped and Escape leaves. `SlideShow` plays
a presentation by itself, for a host's own player.

## A whiteboard

```tsx
import { WhiteboardEditor, ITALIAN_WHITEBOARD_EDITOR_LABELS, readBoard, writeBoard, type WhiteboardEditorHandle } from '@relybytes/rely-office-react';

const read = readBoard(bytes); // a .rboard
const board = useRef<WhiteboardEditorHandle>(null);

<WhiteboardEditor ref={board} board={read} labels={ITALIAN_WHITEBOARD_EDITOR_LABELS} />;

const { bytes: saved } = writeBoard(board.current!.board(), board.current!.media());
```

The tools are select, hand, note, shape, text, connector, pen, eraser, image and frame (V, H, N,
S, T, C, P, E, I, F). A double click on the canvas adds a note; a drag moves, the handles resize
and rotate; a connector dropped on an object snaps to its nearest side and follows it. The
connector tool draws by a drag or by two clicks and stays on until Esc; C again changes the route,
and new connectors take the style last chosen in the properties (route, outline, arrows), which
also hold a label field and a button to reverse the direction. A selected object shows four
connection dots: a drag from one draws a connector with a live preview of its real route (Ctrl
leaves an end free, Alt fixes the side, an end dropped on a body follows the side facing the other
object), a click adds the next object on that side already connected, and Ctrl+Arrow does the same
from the keyboard. The shape button keeps the last geometry and its caret lists them all (R and O
choose the rectangle and the ellipse), Q locks a tool, typing on a selected note starts editing
it, and Ctrl+/ opens a quick insert palette with notes, shapes, emoji stickers and the host's own
`insertItems`. Files and text dropped on the canvas are inserted where they land, and the handle's
`insertImage`, `insertObjects`, `viewportCenter` and `pointer` let a host insert as well. An object
whose centre is dropped in a frame belongs to it, a frame drawn around objects takes them in, and
a frame moves its members; inside a frame a press is empty space. Moved and resized objects snap
to the others in view with guides (Alt turns it off, a grid button adds the grid), Shift keeps
proportions and turns in steps of 15 degrees, Alt and a drag moves a copy, several selected
objects resize together and align or distribute from the floating toolbar of the selection
(Ctrl+Shift+Arrow aligns, Ctrl+] and Ctrl+[ step the drawing order), and a right click, a long
press, Shift+F10 or the Menu key opens a context menu. The icons are bundled SVG, a hint names
what the active tool does, an empty board offers its first actions, and a live region announces
the selection. Text is laid out
by the core's shared geometry, so it breaks where the PDF breaks it. The view pans with the hand,
the wheel or Space and a drag, and zooms from 1% to 400% with Ctrl and the wheel (never the page),
a pinch or the menu; Shift+2 and `zoomToSelection()` zoom to the selection. Every action has a key (`?` lists them), Tab follows the reading order and "Elenco contenuti"
lists the board as text. Below 768 pixels of width the board opens to view. Images are checked by
their bytes and drawn again without their EXIF data, at most 4,096 pixels on a side. Given
`collaboration: { shared, awareness, voter, serverOffset }`, the editor edits a room's
`SharedBoard`, shows the others' pointers and selections, and offers the vote, the timer and
reactions.

[docs/whiteboard-editor.md](../../docs/whiteboard-editor.md) describes the interactions in
detail.

A board holds at most 1,000 objects: past it the editor adds nothing and shows `objectLimit`.
`toolbarEnd` puts the host's own controls at the end of the toolbar (a full-screen button,
export, save a version); give them the class `rely-tool` to take the toolbar's size and states.
For full screen, put `handle.element()` in full screen: the toolbar with those controls, the menus
and the dialogs are inside it, and a host panel portalled into it stays visible.
The editor draws emoji with the browser's own fonts; the exports of the backend package draw
them with Noto Emoji, which this package does not ship.

## Editing together

Each editor takes a `collaboration` prop and edits a shared copy instead of its own: documents,
slides and plain text merge as a Yjs document, a spreadsheet as a log of operations a room orders.
`@relybytes/rely-office-react/collab` holds the room a server runs and the session a page opens,
with no React in it; `@relybytes/rely-office-react/collab-editor` holds the TipTap extensions of a
shared document, which need the optional peers:

```sh
npm install @tiptap/extension-collaboration @tiptap/extension-collaboration-caret @tiptap/y-tiptap@^3.1.0
```

`@tiptap/y-tiptap` must be 3.1.0 or later (the peer range is `^3.1.0`). Versions 3.0.10 to 3.0.12
are deprecated: they write top-level Yjs maps named `__tiptap_position_migrations:*` into the
shared document, which a room that accepts only the fields it knows refuses by closing the socket
with code 4422.

```tsx
import { CollabSession } from '@relybytes/rely-office-react/collab';
import { documentCollaborationExtensions } from '@relybytes/rely-office-react/collab-editor';

const session = new CollabSession({ kind: 'document', address: fetchTicketUrl, user: { name, color } });
session.connect();
// once `session.welcome` is set, on the 'control' event of the welcome:
const welcome = session.welcome!;
<DocumentEditor
  document={opened}
  collaboration={{
    doc: session.doc,
    extensions: documentCollaborationExtensions(session, { name, color }),
    slot: welcome.slot,
    seed: welcome.seed,
    onSeeded: () => session.markSeeded(),
  }}
/>;
```

A server that refuses what a client sent closes its socket with code 4422
(`CONTENT_REFUSED_CLOSE_CODE`): the session stops reconnecting, its status becomes `refused` and
it emits an `error` event `{ code: 'CONTENT_REFUSED', closeCode, reason }`, also kept as
`session.error`. The host shows the document read-only (`editable={false}`) with a message and
offers to open it again:

```ts
session.on('status', (status) => setReadOnly(status === 'refused'));
session.on('error', (error) => showBanner(error.code)); // 'CONTENT_REFUSED'
```

The protocol, the room's storage and save claims, and each binding are described in
[docs/collaboration.md](../../docs/collaboration.md).

## The look

`styles.css` styles the four components; every colour, the radius, the font and the page width
are custom properties set on the component's root class, so a host restyles them on a parent:

```css
.my-app .rely-document-editor { --rely-accent: #7c3aed; --rely-font: 'Lato', sans-serif; }
```

Toolbar buttons are squares of `--rely-tool-size` (28 pixels, 32 under a finger) with bundled
SVG icons drawn in the text colour; see [docs/toolbars.md](../../docs/toolbars.md).

The words of every toolbar come in English and Italian (`ENGLISH_*_LABELS`, `ITALIAN_*_LABELS`);
pass any of them to translate the rest.

Every editor shows a small "Powered by RelyBytes S.r.l." line at its bottom left
(`.rely-powered-by`), the credit to its maker. It may follow your theme's colours and font, and it
stays visible: that is a condition of the licence. To take it off your product,
[contact us](https://relybytes.com/en/contact); with our written permission, `poweredBy={false}` hides it.

## Fonts

A document opens in its own body font and size (`defaultFont` of the tree), and every family the
editor writes is a stack ending with the bundled family of the same metrics and the generic
family: `fontStack('Calibri')` is `'Calibri', 'Carlito', sans-serif`, so a machine without
Calibri lays the text out with Calibri's widths. The font picker lists the document's families
first (those its file lists and those its text uses), and says which bundled face a family the
browser lacks is shown with. The faces a document embeds are loaded with the FontFace API while
it is open (`loadDocumentFonts`) and written back on save.

The bundled families are opt-in, with their SIL Open Font License texts in `dist/fonts/`:

```ts
import '@relybytes/rely-office-react/fonts.css'; // Carlito, Caladea, Liberation Sans, Serif, Mono
```

Without it a substitute is used only where the machine has it.

## The runtime alone

`@relybytes/rely-office-react/runtime` exports the WebAssembly calls without the components, for
a page that only reads or converts: `detectFormat`, `extractText`, `readSheets`,
`readDocumentTree`, `writeDocx`, `writeOdt`, `writeMarkdown`, `writeHtml`, `convertToDocx`,
`readPresentation`, `writePptx`, `writeOdp`, `convertToPptx`, `createSheet` and `openSheet`, each
as the backend package has it.

## Develop

```sh
npm ci
npm test            # mapping, components and runtime, over the real WebAssembly
npm run typecheck
npm run demo        # the three editors on a local page
```

The `.wasm` modules come from `node scripts/build-npm.mjs` at the root of the repository.

## Free to use, with credit

Use it in any project, open source or commercial, free or paid, at no cost. Whoever ships it, or a
product built on it, shows "Office files powered by [rely-office](https://github.com/relybytes/rely-office),
by [RelyBytes S.r.l.](https://relybytes.com)" where the product lists the software it uses, and keeps
`NOTICE` with it. The editors also keep their "Powered by RelyBytes S.r.l." line visible wherever
they are shown; removing it needs our written permission: [contact us](https://relybytes.com/en/contact).

## Licence

[Apache License 2.0](LICENSE), with the attribution of [NOTICE](NOTICE) required (section 4(d)), and
from 0.11.0 the additional term of [LICENSE-ATTRIBUTION](LICENSE-ATTRIBUTION): the "Powered by
RelyBytes S.r.l." line of the editors stays visible.
