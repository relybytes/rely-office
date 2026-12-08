# The whiteboard editor

`WhiteboardEditor` (`packages/rely-office-react/src/board/`) edits a Rely Board (`.rboard`, see
[board-format.md](board-format.md)) alone or in a room through a `SharedBoard`. This page covers
how the editor behaves under the pointer and the keyboard; the format, the limits and the shared
geometry are in the format document.

## Files

| File | Holds |
| --- | --- |
| `board-model.ts` | what needs no browser: palette, hit tests (`hits`, `objectAt`, `connectTargetAt`, `onFrameEdge`), extents, reading order, copies, `reversed`, quick create (`placeConnectedClone`, `neighbourInDirection`), `newEmoji`, the palette search (`searchScore`) |
| `board-view.tsx` | one object drawn as SVG, as the renderer draws it |
| `board-insert.tsx` | the shape menu and the quick insert palette (`QuickInsertPalette`, `rankEntries`) |
| `whiteboard-editor.tsx` | the editor: tools, pointer and keys, properties, overlay layer, connection dots, drops, the handle |
| `labels.ts` | the Italian and English words; every new string has both |

Every change goes through `SharedBoard` (`updateObjects`, `addObjects`, `transact`), so a peer sees
each gesture's result whole, and `stopCapturing` ends each step of the undo.

## Connectors

**Drawing.** With the connector tool (C) a drag from one object to another connects them. A click
(less than 6 units of movement) arms the connector instead: a line follows the pointer and the
next click ends it, on an object (bound) or on empty space (a free end). Esc or a right click drops
an armed connector and keeps the tool. After a connector is made the tool stays on, so several
pairs are connected in a row; Esc (with nothing being drawn) or V goes back to select. Pressing C
again while the tool is on goes through the route of the next connectors: elbow, straight,
curved. A hint under the toolbar names the route.

**What an end binds to.** `connectTargetAt(objects, point, slack, frameReach, except)` finds the
object, for the start, the end and an endpoint dragged elsewhere: the frontmost object other than a
connector; a frame only on its title strip or within 8 screen pixels of its outline. Empty space
inside a frame leaves the end free. An endpoint never lands on the object bound at the other end
(no loop onto itself). The editor's `resolveEnd` then picks the anchor, the same for the preview
and for the drop:

- within 12 screen pixels of one of the target's four side anchors, that side;
- with Alt held, the side nearest to the pointer, wherever it is over the object;
- otherwise `center`: a floating end that leaves where the line towards the other end crosses the
  outline, so it faces the other object however the two move. A press on an object's body with
  the connector tool starts from its centre too;
- a frame, taken by its edge, binds by its nearest side;
- with Ctrl (or Cmd) held, nothing: the end stays a free point.

`center` anchors are valid since format 1.0 and are routed by the core, so the export draws them
the same. Ctrl and Alt are read on every pointer move and on their own key presses, so the preview
changes without moving the pointer.

**Live preview.** While a connector is drawn (the tool, a connection dot, an endpoint) the editor
draws the connector it would make, routed by `routeBoardConnector` with the tentative anchors and
the current style, instead of a straight line. It is the same object the drop adds, so the preview
and the result match exactly. Moves are applied once per animation frame. The target gets an
accent outline and its four side anchors, the chosen one filled. The hint under the toolbar reads
"Ctrl per non agganciare · Alt per fissare il lato" while drawing.

**Moving.** A connector dragged or nudged without the objects it is bound to lets go of those ends
where the line now ends, so it never shows away from an object it still claims. Ends whose
objects move with it stay bound. The drag is one undo step.

**Label editor.** Editing a label (double click, Enter) opens the box centred on `routeMiddle`,
where the renderer draws the label, for every route.

**Style of new connectors.** The route, outline (colour, style, width) and arrows last chosen in
the properties for a selection of connectors become the style of the next connector (the tool, L
and Collega). It lasts for the editor's session; the starting style is an elbow with an arrow at
the end.

**Properties of connectors.** Outline colour, style and width (each change patches only that field
on each object: three widths stay three widths), the route as three icon buttons, arrow at the
start and at the end (when every selected connector has it the button turns it off, otherwise it
turns it on for all), Inverti direzione (swaps the ends and walks the route back, so the arrow
points the other way), and for a single connector a Label field of at most 200 characters. Each
control is a step of its own in the undo.

## Connection dots

A single selected note, shape, text or image shows four dots, 14 screen pixels outside the middle
of its sides (placed with the runtime's `boardAnchorPoint`, so they follow rotation). An unselected
one shows them after the pointer rests on it for 400 ms with the select tool; they stay while the
pointer is on them. Hovering never makes anything: a press is needed.

- **Drag** a dot at least 6 pixels: the connector flow above takes over from that side, in the
  remembered style. Dropped on an object, it binds there and that object becomes the selection; the
  tool stays select. One undo step.
- **Drag to empty space**: a dashed ghost of a copy of the object follows the pointer, and the drop
  adds the copy there, connected (with Ctrl held, a connector with a free end instead).
- **Click** a dot without dragging: quick create on that side (below).
- **Esc** while dragging drops the connector.

The dots are hidden on objects smaller than 40 pixels on screen, while viewing, on a phone, and
during moves and resizes. They stay while the object's own text is typed, so a click on one
carries the diagram on. The rotate handle sits 36 pixels above the object, clear of the top dot.
The dots of a rested-on object live in their own overlay component fed by an external store, like
the hover outline, so showing them never draws the board again.

## Quick create

`placeConnectedClone(objects, source, direction)` copies the source (geometry, size, colours,
outline, font; no text, no frame) 80 units away in the direction. When an object other than a
frame or a connector is in the way, it steps sideways by the source's size plus 40, alternating
sides, up to five tries, and falls back to the first spot.

- A **click on a dot** adds the copy on that side, joined by an elbow arrow from that side to the
  opposite side of the copy, in the source's outline colour; the copy is selected and its editor
  opens. On a **note** a click adds the note alone (no arrow); a drag from its dot connects.
- **Ctrl+Arrow** (Cmd+Arrow) on a selected note, shape, text or image does the same in that
  direction, always connected, without opening the editor; pressed again it makes a chain.
- **Alt+Arrow** selects the object connected to the selection in that direction (its centre within
  45 degrees), with `preventDefault`, so the browser never goes back in its history.
- Arrow and Shift+Arrow still nudge.

The copy and its arrow are added in one `SharedBoard` transaction followed by `stopCapturing`: one
undo step, and a peer sees both appear together, never a dangling arrow.

## Inserting

- **Shape menu.** The shape button shows and uses the last geometry; the caret next to it opens a
  menu of the five geometries. A click there inserts that shape next to the selection (or in the
  middle of the view) and makes it the last geometry: any geometry in two clicks. An entry dragged
  onto the canvas places the shape where it is dropped. S chooses the shape tool with the last
  geometry, R with the rectangle, O with the ellipse. New shapes have a light grey fill, so they
  are readable and take a press anywhere inside.
- **Tool lock.** Q, the padlock button, or a double click on a tool's button keeps a creation tool
  (note, shape, text, frame) on after each object, and a new object then does not open its editor
  (text still does: a text object exists only once typed). A hint names the locked tool. Esc
  unlocks and goes back to select. The connector and pen tools stay on anyway.
- **Quick insert palette.** Ctrl+/ (Cmd+/) or the ＋ button opens a search box over the canvas:
  notes in the eight colours, the five geometries, text, frame, the connector tool, an image from
  the computer, the emoji grid, the host's entries (`insertItems`), and, while searching, each emoji
  by name. Every built-in entry is found by its Italian and English words whatever the labels; a
  search matches the start of a word, a part of one or its letters in order, ignoring accents. With
  nothing typed the five entries used last come first. Enter inserts at the pointer, else next to
  the selection, else in the middle of the view; the arrows move, Esc closes. It is a `combobox`
  with `aria-activedescendant` over a `listbox`.
- **Emoji stickers.** The palette's "Emoji e adesivi" entry lists 24 emoji in a grid (the arrows
  move in two directions); picking one adds a `text` object of size 64, 96 by 80 units, centred on
  the insertion point (`newEmoji`). The export draws it with Noto Emoji like any text.
- **Drops.** Files dragged onto the canvas go through the image path one after the other, the
  first at the drop point and each next one 24 units further down and right; the image limits and
  their notices apply. Plain text (or HTML, as text) becomes notes as a paste does. A shape from
  the menu lands at the drop point. "Rilascia per inserire" covers the canvas while something is
  dragged over it. `onExternalDrop(event, at)` sees every drop first; returning true claims it.
- **Image button.** It inserts next to the selection, or in the middle of the view.

An image and its bytes reach the room in one transaction, so a peer never sees an image without
its picture.

## Typing and the keyboard

- A printable character typed with one note, shape or text selected opens its editor and replaces
  the text with that character. Single-key tool shortcuts then apply only with nothing selected or
  with a selection that holds no text. Shift+1 and Shift+2 (by key position) keep fitting the view
  and the selection, so `!` and `@` do not start a text.
- **Tab** while typing in a note ends it and starts the next note 20 units to its right, of the
  same colour and size. Shift+Tab leaves the editor as before.
- **Ctrl+Enter** (Cmd+Enter) while typing in a shape or a note ends it and quick-creates the next
  one to the right, connected, its editor open.
- A paste lands at the local pointer (the editor tracks it), alone or in a room; in the middle of
  the view when the pointer is off the board.
- `singleKeyShortcuts={false}` turns off every shortcut of one character (tools, Q, L, ?, + and -)
  for people whose assistive technology types characters; Ctrl, Alt and Shift shortcuts stay.
  AltGr is never taken for Ctrl.

## Frames

A frame is a container. It is hit only by its title strip and within 8 screen pixels of its
outline: a press on empty space inside it starts a marquee (which selects what it covers whole),
and a double click there adds a note that belongs to the frame. A frame drawn, resized or dropped
around objects takes in those whose centre falls inside it (a resize also lets go of members left
outside), in the same undo step as the frame. While objects are dragged, the frame they would drop
into gets an accent outline.

## The host's API

Props:

| Prop | Does |
| --- | --- |
| `insertItems` | entries added to the palette: `{ id, label, keywords?, icon?, run({ at, handle }) }` |
| `onExternalDrop(event, at)` | sees every drop on the canvas first, with the board point; true claims it |
| `singleKeyShortcuts` | false turns the one-character shortcuts off (true by default) |

Handle methods, beside `board`, `media`, `selection`, `selectedFrame`, `fitView`,
`zoomToSelection` and `shared`:

| Method | Does |
| --- | --- |
| `insertImage(bytes, { at?, altText?, select? })` | adds a PNG, JPEG, GIF or WebP as one step within the limits; resolves to `{ ok: true, ids }` or `{ ok: false, reason }` (`readOnly`, `objectLimit`, `imageLimit`, `svg`, `imageType`, `unreadable`) and shows the editor's notice on a refusal |
| `insertObjects(objects, { at?, select? })` | adds objects with new ids, the middle of their box at `at`, as one step; connectors between them stay bound, the rest is normalised as a board (`invalid` when nothing is left), and loose objects join the frame they land in |
| `viewportCenter()` | the board point in the middle of the view |
| `pointer()` | the board point under the pointer, or null |
| `openQuickInsert()` | opens the palette |

Without `at`, an insertion goes next to the selection or in the middle of the view. A host entry
that inserts an image from the host's own storage:

```tsx
<WhiteboardEditor
  ref={board}
  insertItems={[
    {
      id: 'drive-image',
      label: 'Immagine da Drive',
      keywords: ['drive', 'image', 'immagine'],
      run: ({ at, handle }) => void pickFromDrive().then(({ bytes, name }) => handle.insertImage(bytes, { at, altText: name })),
    },
  ]}
/>
```

`newEmoji(emoji, at)` (exported) builds the sticker object for `insertObjects`.

## Hit areas, hover and cursors

- A connector takes a press within 6 screen pixels of its line (beyond half its width), at any
  zoom: `objectAt(objects, point, slack, lineSlack)` with `lineSlack = 6 / zoom`. It is computed,
  not an invisible SVG stroke, so it costs nothing per object.
- Ellipses, diamonds and triangles are hit by their own outline and inside, not by their box.
- A frame is hit by its title strip and within 8 screen pixels of its outline only.
- Resize handles are 10 pixels, the rotate handle and the connector endpoints have a radius of 7.
  On a coarse pointer (`(pointer: coarse)`) each also gets an invisible 20 pixel target.
- With the select tool, the object under the pointer gets a 1.5 pixel accent outline. The cursor
  is `move` over a selected object and `pointer` over a connector.
- The hovered id lives outside React state (`HoverState`, read with `useSyncExternalStore`): a
  hover change re-renders only the `HoverOutline` overlay, never the board, so it stays under a
  frame on a board of 1,000 objects. The cursor is set on the SVG element directly.

## Text objects

A text object made with the text tool is a draft until its first character: a click with the
tool and a click away leave nothing on the board and nothing in the undo. Its first character adds
it as one step. A text object whose editing ends with nothing but spaces is removed. A text box
dragged with the tool keeps the dragged height as its minimum and grows with its text.

## Navigation

- The wheel is listened to natively and not passively: Ctrl (or Cmd) and the wheel, and a
  trackpad pinch, zoom the board and never the page. Safari's gesture events zoom it too.
- Shift+1 fits the board, Shift+2 the selection (also `handle.zoomToSelection()` and the zoom
  menu's "Zoom sulla selezione").
- The zoom menu shows the current zoom as its label; when it is no step it is an entry of its own.
- Space held for panning is released when the window loses focus or the page is hidden.
- N chooses the note tool (it adds no note); the image button and I open the file picker.

## Trying it locally

```sh
cd packages/rely-office-react
node scripts/sync-model.mjs
npx vitest run test/whiteboard-editor.test.tsx test/whiteboard-connectors.test.tsx test/whiteboard-insert.test.tsx
npx tsc -p tsconfig.json --noEmit
```

`npm run demo` in `packages/rely-office-react` opens the demo, whiteboard included, in a browser.
