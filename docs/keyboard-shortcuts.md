# Keyboard shortcuts

Every editor of `@relybytes/rely-office-react` answers the keys people expect from an office
suite: the clipboard, undo and redo, select all, delete, duplicate where it means something,
Escape, and a way into editing. This page lists them per editor and the rules they share.

## Rules every editor follows

The rules live in `src/keyboard.ts`, which every editor uses.

- **Ctrl and Cmd alike.** A command is Ctrl or Cmd with the key, on every system
  (`isCommand`), so Ctrl+Z undoes on a Mac too. The document editor adds Ctrl+Z, Ctrl+Y and
  Ctrl+Shift+Z on a Mac (`RelyCtrlHistoryKeys`), where TipTap binds them to Cmd only.
- **AltGr is never a command.** Windows reports AltGr as Ctrl+Alt, so `@`, `#`, `[` or `€` typed
  with it on an Italian keyboard would read as Ctrl shortcuts. `isAltGraph` recognises it (the
  `AltGraph` modifier, or Ctrl with Alt) and `typesCharacter` treats the key as a typed character:
  it starts a cell edit in the spreadsheet and writes into a selected note on the whiteboard. The
  Option key of a Mac, which types characters too, does the same.
- **Typing elsewhere is left alone.** An editing shortcut never acts while the focus is in an
  input, a textarea, a select or an editable element other than the editor's own typing surface
  (`isTypingTarget`). A find box, a rename field, the speaker notes or a properties field keep
  their own keys, their own undo and their own clipboard.
- **Some browser keys never leave an editor** (`keepBrowserKeys`, called from each editor's root):
  - Ctrl+S (Cmd+S) never opens "Save page as". It calls the editor's `onSaveShortcut` prop, so the
    host saves. It works from anywhere in the editor, its own fields included, and also without
    the prop (the key then does nothing).
  - Ctrl+D (bookmark) and Ctrl+R (reload), with or without Shift, never reach the browser. Where
    Ctrl+D means something (duplicate, fill down) the editor acts first.
- **Copy without a copy event.** Safari may send no copy or cut event to an element with no text
  selected. The spreadsheet and the whiteboard watch Ctrl+C and Ctrl+X: when no event follows, they
  make the copy themselves and put its text on the clipboard through the Clipboard API. A later
  paste of that text inside the editor pastes the cells or the objects, as a normal copy would.

### The save callback

| Editor | Prop |
| --- | --- |
| `DocumentEditor` (docx, odt, Markdown, HTML) | `onSaveShortcut?: () => void` |
| `SheetGrid` (xlsx, ods, csv, tsv) | `onSaveShortcut?: () => void` |
| `SlideEditor` (pptx, odp) | `onSaveShortcut?: () => void` |
| `TextEditor` (txt) | `onSaveShortcut?: () => void` |
| `WhiteboardEditor` (rboard) | `onSaveShortcut?: () => void` |

The editor only reports the key. The host decides what a save is: write the file
(`saveDocx`, `sheet.save()`, `savePptx`, `saveText`), keep a version of a board, or nothing for a
read-only file. The slide show and a read-only editor call it too, so a host can ignore it there.

```tsx
<SheetGrid sheet={sheet} onSaveShortcut={() => void upload(sheet.save())} />
```

- **The context menu from the keyboard.** Shift+F10 (with no Ctrl, Alt or Meta, so AltGr never
  opens it) and the Menu key open the context menu in every editor: the document, the cells,
  headers, a focused sheet tab and a chosen chart of the spreadsheet, a slide thumbnail, the slide
  and the text being written of a presentation, the text editor and the whiteboard. The menus are
  listed in [context-menus.md](context-menus.md).

## Documents (Word, Markdown, HTML)

`DocumentEditor` edits docx, odt, Markdown and HTML the same way: the shortcuts are ProseMirror's
and TipTap's, plus these.

| Keys | What they do |
| --- | --- |
| Ctrl+C, Ctrl+X, Ctrl+V | Copy, cut and paste. Pasted HTML keeps its formatting, cleaned. With track changes on, a cut is a tracked deletion. |
| Ctrl+V of an image file | A screenshot or a file copied in the file manager (an image file with no HTML) goes in as an image of the document, by `onImageFile`, as one undo step. Dropping the file does the same at the drop point. |
| Ctrl+V of a page with images | Each image is fetched and becomes an image of the document; the paste and its images are one undo step, however long the fetch takes. |
| Ctrl+Z | Undo. In a shared document, this client's changes only. |
| Ctrl+Y, Ctrl+Shift+Z | Redo. |
| Ctrl+A | Select the whole text. |
| Delete, Backspace | Delete (kept as a tracked deletion with track changes on). |
| Ctrl+B, Ctrl+I, Ctrl+U | Bold, italic, underline. |
| Ctrl+Shift+C, Ctrl+Shift+V | Copy and paste a formatting. With nothing copied by Ctrl+Shift+C (or once the format painter's brush is done), Ctrl+Shift+V is the browser's paste as plain text. |
| Ctrl+F, Ctrl+H | Find and replace (with the toolbar shown). With the find box already open, the focus goes back to it, its text selected. |
| "[ ] " or "[x] " at the start of a paragraph | Makes it an open or a done task of a checklist. Ctrl+Shift+9 toggles a checklist. |
| Ctrl+K | Insert or edit a link: opens the toolbar's link field (with the toolbar shown). |
| Enter, Shift+Enter in the find box | Next match, previous match. |
| Escape | Closes the find box (from inside it) and the side panel when it floats over the page. |
| Ctrl+S | `onSaveShortcut`. |
| Ctrl+D, Ctrl+R | Nothing: kept from the browser. A document has no duplicate. |

With `features="markdown"` (see [editing.md](editing.md#the-markdown-profile)) the format
painter's Ctrl+Shift+C and Ctrl+Shift+V are not bound, since the profile has no format painter;
Ctrl+Shift+V is the browser's paste as plain text.

With track changes and collaboration on together, what the room applies (another client's
change, this client's undo and redo, the seed of the shared document) is never recorded as a new
tracked change; only what this person types is.

## Spreadsheets (xlsx, ods, csv, tsv)

`SheetGrid` edits every workbook alike; a csv or tsv is a workbook of one sheet.

| Keys | What they do |
| --- | --- |
| Ctrl+C | Copy the selection as tab-separated text. Inside the workbook a paste moves the formulas' relative references. The copied range is framed by a dashed line. |
| Ctrl+X | Cut: the range is framed and nothing goes yet. The paste moves the cells (`moveRange`): values, formulas, look and comments, the source left empty, as one undo step; the formulas keep reading the cells they read, and those that read the moved cells follow them (see `editing.md`). A cut pastes once (its text, still on the system clipboard, brings nothing back after), and any other change of the workbook (an edit, an undo, another client's operation) calls it off, as in Excel. A copy is forgotten when its sheet moved or went. |
| Ctrl+V | Paste at the top-left cell of the selection, the pasted cells chosen after: the workbook's own copy (repeated over a larger selection that holds it a whole number of times) or cut, else text from elsewhere as typed cells, else the first table of an HTML clipboard. A copy leaves out the rows a filter hides. |
| Ctrl+C, Ctrl+X in the cell editor or the formula bar | The browser's copy and cut of the text chosen there. |
| Ctrl+Z | Undo (this client's changes in a shared workbook). |
| Ctrl+Y, Ctrl+Shift+Z | Redo. |
| Ctrl+A | The used range; pressed again, the whole sheet. |
| Delete, Backspace | Clear the selection, or remove the chosen chart. |
| Ctrl+D | Fill down from the first row of the selection; on one row, from the row above. Ctrl+D is fill down here, not duplicate. |
| Ctrl+R | Fill right from the first column; on one column, from the column to the left. |
| Escape | Closes the choices of a list validation first, the focus back on the grid. Else leaves the cell editor without writing, a refused edit included, also from the grid. Stops a drag of the fill handle. On the grid: deselects a chart, stops the format painter, else takes the copy frame away, calls off a cut and shrinks the selection to the active cell. |
| Alt+Down | On a cell with a list validation, from the grid or the cell editor: open its choices. Arrows, Home, End and typing move through them, Enter or Space choose, Escape or Tab close. |
| F2 | Edit the active cell (Edit mode: the arrows move the caret). Typing a character (AltGr ones included) replaces it (Enter mode: the arrows write the cell and move, or point at cells in a formula). |
| Enter, Shift+Enter, Tab, Shift+Tab | Move down, up, right and left, as in Excel; in the editor they write the cell first. In a chosen range they move the active cell inside it, wrapping round, and keep the range. An Enter after a run of Tabs goes back to the column the run started from. |
| Ctrl+Enter | In the editor: write the entry into every chosen cell, formulas moving with each cell. |
| Arrows while typing a formula | After `=`, an operator, `(` or a separator, point at a cell and put its reference in; Shift grows it to a range. |
| Arrows, Shift+Arrows | Move, extend. Hidden and filtered-out rows and columns are passed over, by the arrows, Tab, Enter, Page Up and Page Down alike. |
| Ctrl+Arrows | Jump to the edge of the data: the end of the run of filled cells, or the next filled cell past a gap. With Shift, extend. |
| Home, Ctrl+Home, Ctrl+End | First column of the row, A1, the last used cell. |
| Page Up, Page Down | A screen up or down. |
| Shift+Space, Ctrl+Space | Choose the rows, the columns of the selection. |
| Ctrl+B, Ctrl+I, Ctrl+U | Bold, italic, underline. |
| Shift+F10, the Menu key | The context menu. |
| Ctrl+S | `onSaveShortcut`. |

A cut keeps the references of other cells to the moved range as they were (Excel moves them with
the cells): only the moved formulas themselves keep the cells they named.

## Presentations

| Keys | What they do |
| --- | --- |
| Ctrl+C, Ctrl+X, Ctrl+V | Copy, cut and paste shapes; an image file or text from elsewhere becomes a picture or a text box. The toolbar's Copy and Cut write the system clipboard too (the browser's copy command inside the click, else the Clipboard API), so Ctrl+V after them pastes the shapes. |
| Ctrl+Z | Undo (this client's changes in a shared presentation). |
| Ctrl+Y, Ctrl+Shift+Z | Redo. |
| Ctrl+A | Select every shape of the slide that is not locked. |
| Ctrl+D | Duplicate the selection; in the slide list, the current slide. |
| Delete, Backspace | Delete the selection; in the slide list, the current slide. |
| Arrows, Shift+Arrows | Nudge the selection by a small or a large step. |
| Page Up, Page Down | With nothing selected, the previous or the next slide. |
| Enter | Write into the selected text box or table: the caret goes to the end of its text (Edit text in the menu and a double click do the same). |
| Escape | Leaves the text or the table cell being written, keeping it; else deselects. A click on another shape, another cell or the empty slide keeps it too. |
| Slide list: arrows, Home, End | Go through the slides. Enter or Escape go to the slide. |
| F5, Shift+F5 | Play from the start, from the current slide. |
| In the show | Arrows, Space, Enter, Page Down and N next; Backspace, Page Up and P back; Home, End; Escape leaves; F5 starts again from the first slide and Shift+F5 stays, neither reloading the page. No other key changes the presentation while it plays. A click runs the next effect or moves on, except from a slide whose transition does not advance on click, which only its timer or a key leaves. |
| Ctrl+S | `onSaveShortcut`, the show included. |
| Ctrl+R | Nothing: kept from the browser. |

A shape inserted from the toolbar takes the keys at once. A read-only presentation keeps Ctrl+A
from choosing the whole page.

## Text files

`TextEditor` is a textarea with an undo of its own.

| Keys | What they do |
| --- | --- |
| Ctrl+C, Ctrl+X, Ctrl+V, Ctrl+A | The browser's. |
| Ctrl+Z | Undo. Typing without a 500 ms pause, a new line or a selection is one step; a tab is a step too. The browser's Edit menu goes through the same history. In a shared text, a Yjs undo manager takes back this client's edits only. |
| Ctrl+Y, Ctrl+Shift+Z | Redo. |
| Tab | Writes a tab. |
| Escape, then Tab | Leaves the editor: Tab moves the focus on, so the keyboard is never trapped. |
| Ctrl+S | `onSaveShortcut` (the host calls `handle.saveText()`). |
| Ctrl+D, Ctrl+R | Nothing: kept from the browser. |

## Whiteboards

The whiteboard lists its shortcuts in its own dialog (`?`, the labels' `shortcutList`). Those
shared with the other editors:

| Keys | What they do |
| --- | --- |
| Ctrl+C, Ctrl+X, Ctrl+V | Copy, cut and paste objects (the board's own data type and their text). |
| Ctrl+Z | Undo (this client's changes). |
| Ctrl+Y, Ctrl+Shift+Z | Redo. |
| Ctrl+A | Select every object. |
| Ctrl+D | Duplicate the selection. |
| Delete, Backspace | Delete the selection (a frame with content asks first). |
| Enter, F2 | Edit the text of the selected object. Typing a character on a selected note, shape or text writes it. |
| Escape | Leaves the text, drops a connector being drawn, else clears the selection and the tool. |
| Ctrl+S | `onSaveShortcut`, from the canvas or a text being written. |
| Ctrl+R | Nothing: kept from the browser. |

## Trying them locally

```sh
cd packages/rely-office-react
npx vitest run src/keyboard.test.ts test/sheet-shortcuts.test.tsx test/slide-shortcuts.test.tsx \
  src/document/document-shortcuts.test.tsx src/text/text-shortcuts.test.tsx test/whiteboard-insert.test.tsx
```

The tests drive the keys through Testing Library. What jsdom cannot show (a real Safari copy,
AltGr on a physical keyboard, the browser's own Save dialog) is worth a look in the browsers
before a release.

## Known limits

- Document: a comment or a footnote added in the editor lives in the side panel's data, outside
  the undo history; Ctrl+Z takes its mark or reference out of the text but not the panel's entry.
- Document: Escape inside the text does nothing (the find box and the floating panel close with
  it from inside them).
- Spreadsheet: a cut does not move the references other cells hold to the moved range.
- The Safari copy fallback puts plain text on the clipboard; another application gets the text,
  the editor itself gets the cells or the objects back.
