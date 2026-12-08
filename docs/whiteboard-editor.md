# The whiteboard editor

`WhiteboardEditor` (`packages/rely-office-react/src/board/`) edits a Rely Board (`.rboard`, see
[board-format.md](board-format.md)) alone or in a room through a `SharedBoard`. This page covers
how the editor behaves under the pointer and the keyboard; the format, the limits and the shared
geometry are in the format document.

## Files

| File | Holds |
| --- | --- |
| `board-model.ts` | what needs no browser: palette, hit tests (`hits`, `objectAt`, `connectTargetAt`, `onFrameEdge`), extents, reading order, copies, `reversed` |
| `board-view.tsx` | one object drawn as SVG, as the renderer draws it |
| `whiteboard-editor.tsx` | the editor: tools, pointer and keys, properties, overlay layer |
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

**What an end binds to.** `connectTargetAt(objects, point, slack, frameReach, except)` decides it,
for the start, the end and an endpoint dragged elsewhere: the frontmost object other than a
connector; a frame only on its title strip or within 8 screen pixels of its outline. Empty space
inside a frame leaves the end free. An endpoint never lands on the object bound at the other end
(no loop onto itself).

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

## Hit areas, hover and cursors

- A connector takes a press within 6 screen pixels of its line (beyond half its width), at any
  zoom: `objectAt(objects, point, slack, lineSlack)` with `lineSlack = 6 / zoom`. It is computed,
  not an invisible SVG stroke, so it costs nothing per object.
- Ellipses, diamonds and triangles are hit by their own outline and inside, not by their box.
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
npx vitest run test/whiteboard-editor.test.tsx test/whiteboard-connectors.test.tsx
npx tsc -p tsconfig.json --noEmit
```

`npm run demo` in `packages/rely-office-react` opens the demo, whiteboard included, in a browser.
