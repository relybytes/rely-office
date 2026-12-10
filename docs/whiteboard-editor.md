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
| `board-snap.ts` | snapping: the lines in view (`snapLinesOf`), a moved box (`snapMove`), a resized edge (`snapEdge`), the angle (`snapAngle`) |
| `board-arrange.ts` | arranging several objects: `shiftedPatch`, `alignOffsets`, `distributeOffsets`, `scaledPatch`, `steppedOrder` |
| `board-menu.tsx` | the context menu (`BoardContextMenu`, over the shared `ContextMenu`) |
| `board-icons.tsx` | the bundled SVG icons (`BoardIcon`) |
| `whiteboard-editor.tsx` | the editor: tools, pointer and keys, properties, overlay layer, connection dots, drops, the handle |
| `labels.ts` | the Italian and English words; every new string has both |

Every change goes through `SharedBoard` (`updateObjects`, `addObjects`, `transact`), so a peer sees
each gesture's result whole, and `stopCapturing` ends each step of the undo. Loose changes (typing,
nudges) a pause of 300 ms apart are steps of their own. A move, resize, group resize or rotation
calls `holdCapturing` when it starts: every change it writes, however long the pointer rests on
the way, is one undo step, closed by `stopCapturing` when the drag ends (and whenever the drag is
dropped, by Escape, a long press or a refused copy).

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
objects move with it stay bound. The drag is one undo step, however long it lasts.

**Label editor.** Editing a label (double click, Enter) opens the box centred on `routeMiddle`,
where the renderer draws the label, for every route. Enter finishes the label (and a frame's
title), Shift+Enter breaks a label's line. A click on an endpoint handle without moving it changes
nothing: the end stays bound as it was and no undo step is added.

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
- From a **text**, the copy is a draft, as a text made with the text tool: its editor opens (from
  Ctrl+Arrow too) and the arrow shows, but neither reaches the board until the first character,
  which adds both as one step. Left empty (Esc, a click elsewhere), they leave nothing behind.
- A **double click** on a dot is one click: its second press and the double click itself, within
  500 ms and 8 pixels of the dot, do nothing, so no note lands in the gap and no label editor
  opens on the new arrow.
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
  with `aria-activedescendant` over a `listbox`. Esc and a choice give the keyboard back to the
  canvas; when the keyboard moves elsewhere (a click in a field of the host page, Tab), the palette
  closes and the keyboard stays where it went. The shape menu gives the keyboard back to its caret
  on Esc and Tab, and closes when the keyboard leaves it.
- **Emoji stickers.** The palette's "Emoji e adesivi" entry lists 24 emoji in a grid (the arrows
  move in two directions); picking one adds a `text` object of size 64, 96 by 80 units, centred on
  the insertion point (`newEmoji`). The export draws it with Noto Emoji like any text.
- **Drops.** Files dragged onto the canvas go through the image path one after the other, the
  first at the drop point and each next one 24 units further down and right; the image limits and
  their notices apply. Plain text (or HTML, as text) becomes notes as a paste does. A shape from
  the menu lands at the drop point. "Rilascia per inserire" covers the canvas while something is
  dragged over it. `onExternalDrop(event, at)` sees every drop first; returning true claims it.
- **The limit of 1,000 objects** is checked against the room as it is at the moment of each
  insertion, not as the last render saw it: images dropped together or inserted by the host one
  after another (`insertImage` called several times at once) stop at the limit with its notice.
- **Image button.** It inserts next to the selection, or in the middle of the view.

An image and its bytes reach the room in one transaction, so a peer never sees an image without
its picture.

## Typing and the keyboard

- A printable character typed with the select tool and one note, shape or text selected opens
  its editor and replaces the text with that character. Single-key tool shortcuts then apply only
  with nothing selected or with a selection that holds no text. With a creation tool or the
  connector tool on (a locked note tool keeps the last note selected), C, Q and the tool keys keep
  their meaning and Enter edits the selection. Enter and F2 edit only an object with a text to
  edit (a note, a shape, a text, a frame's title, a connector's label); on an image or a pen
  stroke they do nothing. Enter, Space, Delete and Backspace pressed on a button or a link of a
  panel (the contents, a vote, the timer, a hint) belong to it and never act on the canvas.
  Shift+1 and Shift+2 (by key position) keep fitting
  the view and the selection, so `!` and `@` do not start a text.
- Ctrl+/ (the palette) and Ctrl+] and Ctrl+[ (the drawing order, `}` and `{` with Shift) go by the
  character the key types. Only on a layout whose key there types no ASCII character (Cyrillic,
  Greek, the Italian `è`) do they go by the key's place (`event.code`): on the Italian layout the
  `Slash` key types `-` and `BracketRight` types `+`, and Ctrl with those stays the browser's page
  zoom.
- **Tab** while typing in a note ends it and starts the next note 20 units to its right, of the
  same colour and size. Shift+Tab leaves the editor as before.
- **Ctrl+Enter** (Cmd+Enter) while typing in a shape or a note ends it and quick-creates the next
  one to the right, connected, its editor open.
- A paste lands at the local pointer (the editor tracks it, in screen coordinates, so a scroll or
  a zoom under a still pointer moves the point with the view), alone or in a room. The pointer is
  forgotten when it leaves the board or the window loses focus: the paste then lands in the middle
  of the view, and the palette inserts next to the selection or in the middle of the view.
  `handle.pointer()` is null then.
- `singleKeyShortcuts={false}` turns off every shortcut that types a character (tools, Q, L, C,
  ?, + and -, Shift+1 and Shift+2) and typing into the selection, for people whose assistive
  technology types characters: Enter then edits a text. Shortcuts with Ctrl or Alt stay.
  AltGr is never taken for Ctrl. The prop is the starting choice: the viewer can change it in the
  shortcuts dialog (below), and that choice wins on that device.

## Frames

A frame is a container. It is hit only by its title strip and within 8 screen pixels of its
outline: a press on empty space inside it starts a marquee (which selects what it covers whole),
and a double click there adds a note that belongs to the frame. A frame drawn, resized or dropped
around objects takes in those whose centre falls inside it (a resize also lets go of members left
outside), in the same undo step as the frame. While objects are dragged, the frame they would drop
into gets an accent outline.

An image is copied with its bytes up to the 5 MB a board image may have, so it pastes whole into
another board. The limit of 100 images and 20 MB counts the images the board shows: the bytes of
a deleted image stay in the room for its undo, but no save writes them, so they leave room for new
ones.

A frame carries its members: a move, an align, a duplicate (Ctrl+D) and a copy (Ctrl+C, Ctrl+X, the
menu's Copy) take them with it, and their copies belong to the frame's copy. Objects added by a
paste, a duplicate or a text drop whose centre lands in a frame join it, as a created or dropped
object does.

## The host's API

Props:

| Prop | Does |
| --- | --- |
| `onChange(board)` | called after every change with the board as it is now; never for the board as it was opened, read only or not |
| `insertItems` | entries added to the palette: `{ id, label, keywords?, icon?, run({ at, handle }) }` |
| `onExternalDrop(event, at)` | sees every drop on the canvas first, with the board point; true claims it |
| `singleKeyShortcuts` | false turns the one-character shortcuts off (true by default); the viewer's own choice in the shortcuts dialog wins |
| `toolbarEnd` | the host's buttons at the end of the toolbar; they live in the editor's element, so they come along into full screen |

Handle methods, beside `board`, `media`, `selection`, `selectedFrame`, `fitView`,
`zoomToSelection` and `shared`:

| Method | Does |
| --- | --- |
| `insertImage(bytes, { at?, altText?, select? })` | adds a PNG, JPEG, GIF or WebP as one step within the limits; resolves to `{ ok: true, ids }` or `{ ok: false, reason }` (`readOnly`, `objectLimit`, `imageLimit`, `svg`, `imageType`, `unreadable`) and shows the editor's notice on a refusal |
| `insertObjects(objects, { at?, select? })` | adds objects with new ids, the middle of their box at `at`, as one step; connectors between them stay bound, the rest is normalised as a board (`invalid` when nothing is left), and loose objects join the frame they land in |
| `viewportCenter()` | the board point in the middle of the view |
| `pointer()` | the board point under the pointer, or null |
| `openQuickInsert()` | opens the palette |
| `element()` | the editor's outermost element: the element to put in full screen, with the toolbar (and `toolbarEnd`), menus and dialogs inside it; a host portals its own panels into it while in full screen |
| `align(alignment)` | lines the selection up: `left`, `center`, `right`, `top`, `middle`, `bottom`; one step |
| `distribute(distribution)` | spreads three or more selected objects evenly: `horizontal`, `vertical`; one step |
| `reorder(step)` | moves the selection through the drawing order: `forward`, `backward`, `front`, `back`; one step |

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
it as one step. A text object whose editing ends with nothing but spaces is removed. An undo that
brings such a text back empty (the removal is a step of its own) goes one step further, to the text
it had before it was emptied, and a redo past the emptying goes on to the removal: an undo never
leaves an invisible text on the board. A text box dragged with the tool keeps the dragged height as
its minimum and grows with its text.

## Navigation

- The wheel is listened to natively and not passively: Ctrl (or Cmd) and the wheel, and a
  trackpad pinch, zoom the board and never the page. Safari's gesture events zoom it too.
- Shift+1 fits the board, Shift+2 the selection (also `handle.zoomToSelection()` and the zoom
  menu's "Zoom sulla selezione").
- The zoom menu shows the current zoom as its label; when it is no step it is an entry of its own.
- Space held for panning is released when the window loses focus or the page is hidden.
- N chooses the note tool (it adds no note); the image button and I open the file picker.

## Snapping and guides

A moved selection lines up with the edges and centres of the other objects within 6 screen pixels,
each axis on its own, and accent guide lines (`#D6246E`, apart from the selection's blue) cross
the view where it lined up. A resize snaps the moving edges of an unturned object the same way.
Only objects whose box meets the view are snapped to (`snapLinesOf`, gathered once at the first
movement of a drag, never per move), so a board of 1,000 objects stays quick. Connectors and
freehand strokes are never snapped to. Alt held during the drag turns snapping off.

The grid button next to the background menu ("Aggancia alla griglia") also snaps a moved box's
corner, and a resized edge, to the 24 unit grid when no object is nearer: with it on, every move
and resize lands on the grid, however far from a line it is dropped. It is the viewer's choice,
kept on the device (below), not part of the board.

- **Shift** on a resize keeps the proportions: a corner follows the side pulled further, a side
  handle scales the other side about the middle. An image always keeps them.
- **Shift** on the rotation handle turns in steps of 15 degrees (`snapAngle`).

## Arranging several objects

- **Alt and a drag** on an object moves copies (`copiesOf`: connectors between the copies stay on
  the copies) and leaves the originals; the copies become the selection. Copies and move are one
  undo step and one object limit check. Alt pressed only after the press stops the snapping.
- **Several selected objects** get a dashed box with eight handles: a drag scales each object's
  place and size within the box (`scaledPatch`; a turned object keeps its angle, a stroke's points
  and a free connector end scale too), connectors on them are routed again, members follow their
  frame. Shift keeps the box's proportions. No rotation of a group.
- **Align and distribute.** With two or more objects other than connectors selected, the floating
  toolbar has align left, centre, right, top, middle, bottom, and, with three or more, distribute
  horizontally and vertically (the outer two stay, the gaps between neighbours become equal).
  Ctrl+Shift+Arrow aligns by that edge. Connectors follow their ends; a frame's members move with
  it; objects settle into the frame they land in.
- **Drawing order.** Ctrl+] and Ctrl+[ (by key position) bring forward and send backward by one
  place past the next object that does not move; with Shift, to the front and to the back.
  `SharedBoard.reorder(ids, step)` takes `front`, `back`, `forward` and `backward`; the stepped
  order is `steppedOrder`. Z-order is the array order, so no format change.

Each of these is one `SharedBoard` transaction between two `stopCapturing` calls: one undo step,
and one change for the peers, with the connectors already routed.

## Context menu

A right click, a finger resting 500 ms without moving (it replaces the drag it began), Shift+F10
or the Menu key opens the context menu. On an object it acts on the selection (the object joins it
first): cut, copy, paste, duplicate, bring forward, send backward, bring to front, send to back,
connect (two objects), edit the text (one note, shape, text, frame or connector), the alternative
text (one image: the focus goes to its field in the floating toolbar), delete. On the canvas: paste
here, add a note here, insert here (a submenu: a shape of the last geometry, a text, a frame, each
centred on the point the menu opened at), select all, fit to view. A reader gets copy, select all
and fit. Each entry shows its shortcut and does exactly what the shortcut does. Objects cannot be
locked: a lock needs a new field of the board format (see [context-menus.md](context-menus.md)).

The menu is the shared `ContextMenu` ([context-menus.md](context-menus.md)), placed at window
coordinates and kept inside the window: the first enabled entry takes the focus, the arrows, Home,
End and typed letters move, Enter or Space runs, Esc and Tab close it and give the focus back to
the canvas; a press elsewhere closes it and leaves the focus there. The right click that drops a
connector being drawn opens nothing.

The menu's Paste does what Ctrl+V does. The browser does not let a page read the board's own data
type from the system clipboard, so each editor keeps its last copy (Ctrl+C or the menu's Copy) and
the text that copy put on the system clipboard. The menu's Paste reads the system clipboard's
text: while it is still that text, the copy is pasted as board objects; anything copied since, in
another application too, is pasted as text. When the browser does not allow reading the clipboard,
the last copy is pasted. With no copy of its own and no clipboard the page may read, Paste (and
Paste here) is disabled with a hint pointing to Ctrl+V (`pasteUnavailable`). The copy belongs to
its editor, never to another one on the page.

## Floating toolbar

The properties of the selection float above it, centred, 48 pixels clear of its top edge: beyond
the connection dots (19 pixels out) by more than 24 pixels, and beyond the rotation handle. Near
the top edge of the view it goes below the selection, clamped to the view. It hides while
anything is dragged. It holds what the selection shares: for shapes and connectors together the
outline colour, for strokes their colour and a width from 1 to 32, then align and distribute for
two objects or more, and always connect (two objects), the drawing order, duplicate and delete.

It is one stop of the Tab order, between the selection and the next object: Tab on the canvas
with a selection moves the focus to its first control (Alt+F10 does too). Inside it Left and Right,
Home and End move between the controls (a text field keeps its caret until it reaches its end, a
menu keeps Up and Down for its value), Enter and Space work them, Tab walks on to the next object,
and Shift+Tab or Esc go back to the canvas with the selection kept. Walking the objects with the
keyboard therefore takes two Tabs per object while the toolbar shows (select tool, editable
board); when viewing there is no toolbar and one Tab is one object.

## Icons, hints and the welcome

- The toolbar and the floating toolbar draw bundled SVG line icons (`BoardIcon`, 24 unit grid,
  the text colour), the same on every system, instead of Unicode symbols and emoji. Bold and
  Italic use the icons the other editors share ([toolbars.md](toolbars.md)).
- A one-line hint under the toolbar names what the active tool does (`toolHints`, in Italian and
  English), the connector hint with the route and Ctrl and Alt, and, while a tool is locked, the
  lock. The × button hides the tool hints for good on that device; the shortcuts dialog brings them
  back. The hints while drawing a connector and for a locked tool always show.
- An empty board shows "La lavagna è vuota", the line "Doppio clic per una nota · Ctrl+/ per
  inserire · ? per le scorciatoie" and three buttons: add a note in the middle of the view, quick
  insert, shortcuts. It goes with the first object and never shows when viewing or on a phone.
  Presses outside its buttons reach the canvas.

## Accessibility

- A polite live region announces the selection: the kind and text of one object, its place in the
  Tab order ("2 di 5") and what it is connected to ("collegato a: a, c"); for a connector, from
  what to what; for several, how many. It is said when the selection changes and not again while
  it stays: typing in the selected note, a peer's edit or a connector routed again say nothing.
- Tab and Shift+Tab walk the objects in reading order, connectors included (they come by the start
  of their route), with a stop at the selection's floating toolbar on the way (see above). The
  shortcuts dialog can leave the connectors out. Alt+Left or Alt+Up on a connector selects the
  object at its start, Alt+Right or Alt+Down the one at its end.
- A dashed focus ring around the selection shows while the canvas has the keyboard focus
  (`:focus-visible`).
- Creating and connecting work from the keyboard: Ctrl+/ inserts a first note, Ctrl+Arrow adds the
  next one connected, Enter edits a text or a connector's label.
- The shortcuts dialog has preferences: single-key shortcuts, connectors in the Tab order, the
  tool hints. Esc closes it from any of its controls, Tab and Shift+Tab stay inside it, and on
  closing the canvas takes the keyboard back.
- Not verified yet with a screen reader: the NVDA smoke test of the plan (the selection announced)
  is still to run before the release; the live region's behaviour is covered by the unit tests
  only.

**Viewer preferences** (hints hidden, grid snapping, single-key shortcuts, connectors in the Tab
order) are kept in `localStorage` under `rely-board-preferences`, read and written in `try`, so a
private window or blocked storage only forgets them. They never reach the board or the room.

## Trying it locally

```sh
cd packages/rely-office-react
node scripts/sync-model.mjs
npx vitest run test/whiteboard-editor.test.tsx test/whiteboard-connectors.test.tsx test/whiteboard-insert.test.tsx test/whiteboard-polish.test.tsx
npx tsc -p tsconfig.json --noEmit
```

`npm run demo` in `packages/rely-office-react` opens the demo, whiteboard included, in a browser.
