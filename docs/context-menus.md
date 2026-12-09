# Context menus

Every editor of `@relybytes/rely-office-react` opens its context menus through one shared
component, so a menu looks, reads and works the same in the document, spreadsheet, presentation,
text and whiteboard editors. The code is in `packages/rely-office-react/src/menu/`:

| File | Holds |
| --- | --- |
| `context-menu.tsx` | `ContextMenu` and its entry type `ContextMenuItem` |
| `use-context-menu.ts` | `useContextMenu`, which opens the menu from a right click, a long press, Shift+F10 and the Menu key; `isContextMenuKey`, `isForeignField` |
| `clipboard.ts` | Paste from a menu: `canReadClipboard`, `readClipboard`, `pasteMenuItem`, and `writeClipboardText` for a copy no copy event comes with |
| `text-actions.ts` | Cut, Copy, Paste and Select all on a text field or an editable element (`cutText`, `copyText`, `pasteText`, `selectAllText`) |
| `labels.ts` | the generic words in Italian and English (`ITALIAN_CONTEXT_MENU_LABELS`, `ENGLISH_CONTEXT_MENU_LABELS`) |

All of them are exported from the package index.

## The menu

```tsx
<ContextMenu label="Azioni sulle righe" items={items} x={clientX} y={clientY} onClose={(refocus) => ...} />
```

An entry (`ContextMenuItem`) is:

| Field | Meaning |
| --- | --- |
| `id` | unique in its menu; also the entry's `data-action` |
| `label` | the entry's name |
| `run` | what it does; an entry with a `submenu` opens it instead |
| `shortcut` | the shortcut that does the same, shown in a `kbd` at the end (hidden from the entry's accessible name); written as on Windows (`Ctrl+C`, `Ctrl+Shift+V`), a Mac shows it with its symbols (`⌘C`, `⇧⌘V`, see [Shortcut hints](#shortcut-hints)) |
| `disabled` | shown and announced (`aria-disabled`), skipped by the keys, never run |
| `hint` | why the entry is off or what it needs: shown under the label and announced as its description (`aria-describedby`) |
| `separator` | a line above the entry |
| `destructive` | drawn in the danger colour |
| `checked` | `true` or `false` makes it a `menuitemcheckbox` with a check mark |
| `swatch` | a colour drawn as a small square before the label (the tab colour entries); `none` draws an empty one |
| `submenu` | the entries of a submenu, one level deep |

Behaviour:

- `role="menu"` with an `aria-label`, entries are `button`s with `role="menuitem"` and
  `tabindex="-1"`.
- The first enabled entry takes the focus when the menu opens.
- ArrowDown and ArrowUp move (wrapping), Home and End go to the ends, letters typed in a row
  (within 700 ms, no Ctrl, Alt or Meta) jump to the next entry whose label starts with them.
  Disabled entries are skipped.
- Enter, Space or a click runs the entry: the menu calls `onClose(true)` first, so the focus is
  back where it was before the action moves it, then runs it.
- Escape and Tab call `onClose(true)`. A press anywhere outside the menu (pointerdown or
  mousedown, in the capture phase, so touch works and nothing behind sees it first) calls
  `onClose(false)`: the focus stays where the user pressed.
- An entry with a submenu has `aria-haspopup="menu"` and `aria-expanded`. Its submenu opens with
  ArrowRight, Enter, Space or a click (focus on its first entry), or under the pointer without
  taking the focus. ArrowLeft or Escape closes the submenu and gives the focus back to its entry;
  Tab closes everything.
- Keys inside the menu never reach the editor behind it (propagation stopped), and a right click
  on the menu opens no browser menu. Two browser keys are kept from the browser there too:
  Ctrl/Cmd+D and Ctrl/Cmd+R are prevented in the menu, and Ctrl/Cmd+S is prevented and goes on to
  the editor's root, which calls the host's `onSaveShortcut`.
- The menu is `position: fixed` at (`x`, `y`) of the window and kept 4 pixels inside it: near the
  right or bottom edge it opens the other way, and a submenu with no room on the right opens on the
  left. It is not clipped by a scrolling editor. An ancestor with a `transform`, a `filter` or
  `contain: paint` would become its containing block, so the editors keep none.

The look is one CSS block in `src/styles.css`: `.rely-context-menu`, `.rely-context-menu-item`,
`-separator`, `-shortcut`, `-hint`, `-check`, `-swatch`, `-arrow`, `-destructive` and `.rely-context-submenu`.
It uses the theme tokens (`--rely-surface`, `--rely-border`, `--rely-text`, `--rely-muted`,
`--rely-accent`, `--rely-accent-soft`, `--rely-danger`, `--rely-radius`, `--rely-font`) with
fallbacks, so a menu outside an editor is readable too. Entries are 40 pixels tall on a coarse
pointer. `className` adds classes to the menu element: the spreadsheet adds
`rely-sheet-context-menu`, the whiteboard `rely-board-menu`, so a host that styled those still
reaches them.

## Opening it: `useContextMenu`

```tsx
const ref = useRef<HTMLDivElement>(null);
const { menu, close, handlers } = useContextMenu({ ref, textSurface: true });
return (
  <>
    <div ref={ref} {...handlers}>...</div>
    {menu && <ContextMenu label="..." items={...} x={menu.x} y={menu.y} onClose={close} />}
  </>
);
```

The handlers can also be called from the surface's own handlers. `menu` is `{ x, y, source,
target }` with `source` one of `mouse`, `touch`, `keyboard`.

- **Right click**: opens at the pointer and prevents the browser's menu.
- **Text surfaces** (`textSurface: true`, for a document or a text box being edited): Ctrl+right
  click or Shift+right click is left to the browser, whose menu has the spelling suggestions. On a
  Mac a Ctrl+click is a right click, so there it always reaches the browser's menu in a text
  surface; a two-finger click opens ours.
- **Long press**: a finger (`pointerType: "touch"`) resting 500 ms (`LONG_PRESS_MS`) within
  8 pixels (`LONG_PRESS_SLOP`) opens the menu where it rests. Moving further, lifting, or a second
  finger (pinch, scroll) cancels it. `longPress: false` turns it off.
- **Keyboard**: Shift+F10 (without Ctrl, Alt or Meta, so AltGr is never taken) and the Menu key
  (`ContextMenu`). The menu opens at `keyboardAnchor()` when given, else at the caret or the
  selection inside the surface, else at the middle of the surface. A key typed in an input, a
  text area, a select or an editable element that is not the surface itself is left to that field
  (`isForeignField`), unless `ownField(element)` accepts it as the surface's own text.
- The `contextmenu` event a browser sends after the Menu key or its own long press, within one
  second of a menu opened by them, opens nothing more. Closing the menu or pressing a mouse or pen
  button ends that second at once: a real right click starts with a press, the echo has none.
- `onOpen(state)` runs before opening; returning `false` keeps the menu closed and, for a right
  click, leaves the browser's menu. `disabled` turns everything off.
- `close(refocus = true)` gives the focus back to the element that had it inside the surface when
  the menu opened, else to the surface.

## Paste from a menu

A menu entry is no paste event: the page has to read the clipboard itself, and browsers allow it
only through the asynchronous Clipboard API, with a permission prompt in Chrome and partly in
Firefox and Safari, and only in a secure context. So:

1. An editor's own last copy (the whiteboard keeps one; the slides keep the shapes copied) is
   pasted first, with no permission needed.
2. Otherwise `readClipboard({ html })` reads the system clipboard: `navigator.clipboard.read()` for
   the HTML version when asked, else `readText()`. It returns `null` when the browser has no API,
   the context is not secure, or the user refuses.
3. `pasteMenuItem(labels, { internal, run })` builds the Paste entry: on when the editor has its
   own copy (`internal`) or `canReadClipboard()`; otherwise disabled with the hint
   `pasteUnavailable(keys)` ("Use Ctrl+V to paste: this browser does not let the page read the
   clipboard", with `⌘V` on a Mac, where only Cmd+V fires the paste event), so the user knows
   the shortcut still works.

Every editor's Paste uses it: the whiteboard's own copy, the shapes copied in a slide editor and
the cells copied in the workbook come first; the document and text editors have no copy of their
own and read the system clipboard (the document editor its HTML too, through its own paste
handling).

Cut and Copy from a menu have no copy event either: the document editor runs the browser's copy
or cut command on its selection, so its own HTML reaches the clipboard, and falls back to the plain
text; the others write the text with `writeClipboardText`, which runs the copy command with a
listener of its own and else the asynchronous Clipboard API.

`text-actions.ts` runs the four text entries on a text area or an editable element: the browser's
`copy`, `cut` and `insertText` commands first, inside the click, so the field's own undo and input
events follow; where they do not run, the field is changed by hand (`setRangeText`, or the
selection's range) and an `input` event announces it. The text editor writes through its own undo
instead, and the presentation editor uses it on the text being written.

## Labels

`ContextMenuLabels` holds the words every menu shares: `contextMenu`, `cut`, `copy`, `paste`,
`pastePlainText`, `pasteUnavailable` (a function of the paste keys), `delete`, `deleteKey`,
`duplicate`, `selectAll`, `undo`, `redo`, `rename`. The actions only one editor has (insert rows,
bring to front, ...) stay in that editor's `labels.ts`, in both languages, as the menu names do.

## Shortcut hints

Menus write their shortcuts once, as Windows does, and `ContextMenu` draws them through
`shortcutHint` (`keyboard.ts`): unchanged on Windows and Linux, and on a Mac, Apple devices told by
`isApplePlatform()`, with the modifiers as symbols in the order macOS menus use (`⌥`, `⇧`, then
`⌘` for Ctrl or Cmd): `Ctrl+Shift+V` reads `⇧⌘V`, as Google Docs and Sheets show them there.
Shift is also read in the word a localised menu writes it with (`Maiusc`, `Umschalt`, `Maj`,
`Mayús`), so the whiteboard's `Ctrl+Maiusc+]` reads `⇧⌘]`. A shortcut with a modifier it does not
know is left as written.

The delete entries (clear contents, delete a chart, a slide, a shape, an image) name the key that
deletes with the label `deleteKey`, as the keyboard prints it: `Canc` in Italian, `Del` in English,
and `⌫` on a Mac (`deleteKeyHint`), so an action reads the same in the editors and in the rest of
the product.

## The editors' menus

Every editor opens its menus from a right click, a long press of a finger, Shift+F10 and the Menu
key, the keyboard at the selection or the caret, and gives the focus back where it was. An editor
that cannot be changed shows only what changes nothing (Copy, Select all, Fit), or no menu where
nothing is left. The labels of each editor's menus are in its `labels.ts`, in Italian and English.

| Editor | Where | Entries |
| --- | --- | --- |
| Document (`document-menu.tsx`) | text | Cut, Copy, Paste, Paste as plain text, Select all, Format painter, Clear formatting, Insert link (with a toolbar), Add comment |
| | a task item at the caret | Mark as done or Mark as not done |
| | a link at the caret | Open link, Copy link address, Edit link (the toolbar's field), Remove link |
| | a table | Insert row above or below, Insert column left or right, Delete row, Delete column, Merge cells, Split cell, Delete table |
| | an image | Cut, Copy, Edit alt text (a small dialog), Delete image |
| | read only | Copy, Select all |
| Spreadsheet (`sheet-grid.tsx`) | cells | Cut, Copy, Paste, Paste values only, Paste formats only, insert and delete rows and columns, Clear contents, Clear formatting, Merge, Unmerge, Sort range, Create or Remove a filter, Insert comment, Insert chart, Define named range, Paint format |
| | row and column headers | Cut, Copy, Paste, then the row or column actions; a column adds Create or Remove a filter |
| | a sheet tab | Rename, Insert sheet, Duplicate, Delete, Move left, Move right, Hide sheet, Unhide sheet (submenu), Tab colour (submenu) |
| | a chart | Edit chart, Delete chart |
| | read only | Copy, Select all; no tab or chart menu |
| Presentation (`slide-editor.tsx`) | a slide thumbnail | New slide, Duplicate slide, Delete slide, Move up, Move down, Hide in the show (a toggle) |
| | shapes | Cut, Copy, Paste, Duplicate, Delete, Bring forward, Send backward, Bring to front, Send to back, Edit text (text and tables) |
| | the empty slide | Paste, Select all, Text box, Rectangle, Ellipse |
| | the text being written | Cut, Copy, Paste, Select all |
| | read only | no menu |
| Text (`text-editor.tsx`) | the text | Cut, Copy, Paste, Select all, each a step of the editor's own undo |
| | read only | Copy, Select all |
| Whiteboard (`whiteboard-editor.tsx`) | the selection | Cut, Copy, Paste, Duplicate, Bring forward, Send backward, Bring to front, Send to back, Connect (two objects), Edit text, Edit alt text (an image), Delete |
| | the empty canvas | Paste here, Add a note here, Insert here (shape, text, frame), Select all, Fit |
| | read only | Copy on the selection; Select all and Fit on the canvas |

Things to know:

- The spreadsheet's `SheetContextMenu` (`src/sheet/sheet-menus.tsx`) maps its `SheetMenuItem`
  (`key`, `onSelect`, `submenu`, `checked`) to the shared entries; the whiteboard's
  `BoardContextMenu` (`src/board/board-menu.tsx`) passes its entries through. The other editors
  use `ContextMenu` directly. Details per editor: [editing.md](editing.md) for the spreadsheet,
  [whiteboard-editor.md](whiteboard-editor.md) for the whiteboard.
- A right click selects what it is on first: a cell outside the selection, a shape that is not
  chosen, the slide of a thumbnail, an image or a place in the document's text (an image chosen
  whole, a click inside the selection keeping it). A right click on the slide keeps the shapes
  chosen and the text being written, which a left press would leave.
- The text being written on a slide stays in editing while its menu has the focus, and the part
  chosen when the menu opened is chosen again before an entry runs; the text is kept when the menu
  closes on a press elsewhere, as its blur would keep it.
- In text surfaces (the document, a text being written on a slide, the text editor) Ctrl or Shift
  with the right click opens the browser's menu, with its spelling suggestions.
- Not offered: grouping shapes or whiteboard objects and locking whiteboard objects. The slide
  model has no groups, and a lock needs a new field in the board format (`.rboard`), whose
  versioning makes a new field a new minor version that older editors open read only; that is a
  format decision of its own.

## Trying it locally

```sh
cd packages/rely-office-react
npx vitest run test/context-menu.test.tsx test/sheet-context-menus.test.tsx \
  test/slide-context-menus.test.tsx test/whiteboard-polish.test.tsx \
  src/document/document-menu.test.tsx src/text/text-menu.test.tsx
```

The demo (`npm run demo` in the same package) shows every editor's menus.
