# Context menus

Every editor of `@relybytes/rely-office-react` opens its context menus through one shared
component, so a menu looks, reads and works the same in the spreadsheet, the whiteboard and the
editors that get one later. The code is in `packages/rely-office-react/src/menu/`:

| File | Holds |
| --- | --- |
| `context-menu.tsx` | `ContextMenu` and its entry type `ContextMenuItem` |
| `use-context-menu.ts` | `useContextMenu`, which opens the menu from a right click, a long press, Shift+F10 and the Menu key; `isContextMenuKey`, `isForeignField` |
| `clipboard.ts` | Paste from a menu: `canReadClipboard`, `readClipboard`, `pasteMenuItem` |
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
| `shortcut` | the shortcut that does the same, shown in a `kbd` at the end (hidden from the entry's accessible name) |
| `disabled` | shown and announced (`aria-disabled`), skipped by the keys, never run |
| `hint` | why the entry is off or what it needs: shown under the label and announced as its description (`aria-describedby`) |
| `separator` | a line above the entry |
| `destructive` | drawn in the danger colour |
| `checked` | `true` or `false` makes it a `menuitemcheckbox` with a check mark |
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
  on the menu opens no browser menu.
- The menu is `position: fixed` at (`x`, `y`) of the window and kept 4 pixels inside it: near the
  right or bottom edge it opens the other way, and a submenu with no room on the right opens on the
  left. It is not clipped by a scrolling editor. An ancestor with a `transform`, a `filter` or
  `contain: paint` would become its containing block, so the editors keep none.

The look is one CSS block in `src/styles.css`: `.rely-context-menu`, `.rely-context-menu-item`,
`-separator`, `-shortcut`, `-hint`, `-check`, `-arrow`, `-destructive` and `.rely-context-submenu`.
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
  second of a menu opened by them, opens nothing more.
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
   `pasteUnavailable` ("Use Ctrl+V to paste: this browser does not let the page read the
   clipboard"), so the user knows the shortcut still works.

The whiteboard's Paste and Paste here use it (see [whiteboard-editor.md](whiteboard-editor.md)).

## Labels

`ContextMenuLabels` holds the words every menu shares: `contextMenu`, `cut`, `copy`, `paste`,
`pastePlainText`, `pasteUnavailable`, `delete`, `duplicate`, `selectAll`, `undo`, `redo`,
`rename`. The actions only one editor has (insert rows, bring to front, ...) stay in that editor's
`labels.ts`, in both languages, as the menu names do.

## The editors' menus

- Spreadsheet: `SheetContextMenu` (`src/sheet/sheet-menus.tsx`) maps its `SheetMenuItem`
  (`key`, `onSelect`) to the shared entries; the row, column and cell menus are described in
  [editing.md](editing.md).
- Whiteboard: `BoardContextMenu` (`src/board/board-menu.tsx`) passes its entries through; the
  editor opens it at window coordinates. Its entries are described in
  [whiteboard-editor.md](whiteboard-editor.md).

## Trying it locally

```sh
cd packages/rely-office-react
npx vitest run test/context-menu.test.tsx test/sheet-grid-actions.test.tsx test/whiteboard-polish.test.tsx
```

The demo (`npm run demo` in the same package) shows the spreadsheet's and the whiteboard's menus.
