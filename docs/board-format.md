# Rely Board format (`.rboard`)

Rely Board is an open format for a whiteboard: notes, shapes, text, connectors, freehand strokes,
images and frames, plus the results of ended votes. A board is meant to be usable without Rely:
everything needed to draw it is in the file, and nothing in it points outside the file.

| | |
| --- | --- |
| Extension | `.rboard` |
| MIME type | `application/vnd.relybytes.board+zip` |
| Version | `1.0` |
| Licence of this specification | Apache-2.0, as the rest of the repository |

The Rust core implements it in `crates/rely-office-core/src/board.rs`:

- `read_board(bytes, limits)` reads a file strictly and refuses anything that breaks this
  specification.
- `write_board(board_json, media)` writes a file from the JSON a live room holds. It normalises
  rather than refuses, and returns a report of what it dropped or adjusted.
- `detect_format` recognises a board from its bytes as `DocumentFormat::Board` (`"rboard"`).
- `extract_text` returns a board's text in reading order, for search.
- `board::geometry` is the shared geometry: anchors, connector routes, text breaking and
  fitting, stroke simplification ([below](#shared-geometry)).

[`schemas/board-1.schema.json`](../schemas/board-1.schema.json) is the JSON Schema of
`board.json` for format 1.x, and [`corpus/boards`](../corpus/boards) holds boards that cover
every object type, anchor, route, frames, an image and ended votes. A test checks that every
corpus board is valid, routed as the geometry routes it and written back unchanged, and that the
schema's limits and palette are the library's. Another (`tests/board_elbow_routes.rs` in
`rely-office-core`) routes an elbow connector for every pair of anchors and eight directions at
two distances, checks that none runs through its objects, and compares the drawing of every case
with `tests/snapshots/board-elbow-routes.svg`; `BOARD_SNAPSHOT_UPDATE=1` writes it again.

Both npm packages carry the same board calls (`BoardApi` in `model.d.ts`): `readBoard`,
`writeBoard`, `normaliseBoard`, `boardText`, and the geometry (`layoutBoardText`,
`routeBoardConnector`, `rerouteBoard`, `boardAnchorPoint`, `nearestBoardAnchor`,
`simplifyBoardStroke`, `boardStrokeBounds`, `boardTextHeight`, `boardObjectExtent`, `boardExtent`,
`boardGeometry`). The backend package also draws a board with `renderBoard`, and `render` previews
a `.rboard` like any document. A board crosses as its `board.json`, an object as the JSON of one
object of it, images as bytes under the paths the board names them by.

## Container

A board is a zip archive with these members, in this order:

| Member | Content |
| --- | --- |
| `mimetype` | `application/vnd.relybytes.board+zip`, exactly, as the **first** member and **stored** (not compressed), so the first bytes of the file identify it as with OpenDocument |
| `board.json` | The board, UTF-8 JSON |
| `media/<sha256>.<png\|jpg\|gif\|webp>` | One member per distinct image. The name is the SHA-256 of the bytes in lowercase hexadecimal, and the extension is the type the bytes prove |

A reader refuses a file with any other member, a name that appears twice, a name that leaves the
archive (it fails the patterns above), a `mimetype` that is not first, compressed or exact, or no
`board.json`.

**Images.** Only PNG, JPEG, GIF and WebP are accepted, recognised by their first bytes, never by
their name. SVG and every other type are refused. A reader refuses an image whose member name is
not its SHA-256 and proven extension, and an image object whose `media` names no member. A member
no object names is allowed; a writer leaves it out.

## `board.json`

```json
{
  "formatVersion": "1.0",
  "canvas": { "background": "dots" },
  "objects": [
    { "id": "f1", "type": "frame", "x": 0, "y": 0, "width": 1200, "height": 800, "title": "Idee" },
    { "id": "n1", "type": "note", "x": 40, "y": 80, "width": 200, "height": 200, "frameId": "f1",
      "color": "yellow", "text": "Newsletter mensile", "fontSize": 24 },
    { "id": "c1", "type": "connector", "from": { "objectId": "n1", "anchor": "right" },
      "to": { "point": [600, 300] }, "route": "elbow", "endMarker": "arrow",
      "points": [[240, 180], [420, 180], [420, 300], [600, 300]] }
  ],
  "votes": [
    { "id": "v1", "endedAt": "2026-11-05T10:30:00Z", "endedAutomatically": false,
      "votesPerPerson": 3, "frameId": "f1", "totals": [{ "objectId": "n1", "count": 4 }] }
  ]
}
```

| Field | Content |
| --- | --- |
| `formatVersion` | Required, `"major.minor"` as text, each part 1 to 4 digits |
| `canvas.background` | `dots` (default), `squares` or `plain` |
| `objects` | The objects in drawing order, the first drawn at the back. A frame is drawn below every other object whatever its place |
| `votes` | The ended vote sessions |

Fields a reader does not know are ignored. Optional fields take the default given below when they
are missing or `null`.

### Units

Positions and sizes are in board units: 1 unit is 1 CSS pixel at 100% zoom and 0.75 pt in a PDF.
`x` and `y` are the top left corner. Every number must be finite.

### Common fields

| Field | Content |
| --- | --- |
| `id` | Required, unique in the board, 1 to 64 characters among `A-Z a-z 0-9 . _ -` |
| `type` | Required: `note`, `shape`, `text`, `connector`, `ink`, `image` or `frame` |
| `x`, `y`, `width`, `height` | Required for every type except `connector`. `x` and `y` within ±1,000,000; `width` and `height` from 1 to 100,000 |
| `rotation` | Degrees clockwise, from 0 up to 360, for `note`, `shape`, `text` and `image`. Default 0 |
| `frameId` | The frame the object belongs to, or none. It must name a frame, and a frame belongs to no frame |

### Types

| Type | Own fields (default) |
| --- | --- |
| `note` | `text` (`""`), `color` (`yellow`), `fontSize` (24), `textAlign` (`center`; or `left`, `right`) |
| `shape` | `geometry` (`rectangle`; or `roundedRectangle`, `ellipse`, `diamond`, `triangle`), `fill` (`none` or a palette colour; default `none`), `stroke`, `text` (`""`), `fontSize` (24) |
| `text` | `text` (`""`), `fontFamily` (`sans`; or `serif`, `mono`), `fontSize` (24), `bold` (false), `italic` (false), `color` (`black`) |
| `connector` | `from` and `to` (required), `route` (`straight`; or `elbow`, `curved`), `points` (`[]`), `startMarker` (`none`), `endMarker` (`arrow`), `stroke`, `label` (`""`) |
| `ink` | `points` (required, at least one), `color` (`black`), `strokeWidth` (3, from 1 to 32) |
| `image` | `media` (required, the member path), `altText` (`""`) |
| `frame` | `title` (`""`), `fill` (`none` or a palette colour; default `none`) |

- **`stroke`** is `{ "color", "width", "style" }`: a palette colour (`black`), a width from 1 to 16
  (2), and `solid`, `dashed` or `dotted` (`solid`).
- **A connector end** is either `{ "objectId", "anchor" }`, attached to an object that has bounds,
  with `anchor` among `top`, `right`, `bottom`, `left` and `center` (default `center`), or
  `{ "point": [x, y] }`, a free point.
- **`points`** is a list of `[x, y]` pairs: the route of a connector as the shared geometry laid
  it out (at most 1,000 points), or the simplified points of a stroke (at most 2,000). A
  straight or elbow route is a polyline; a curved route is four points, the ends and the two
  control points of one cubic Bézier curve.
- **`fontSize`** is from 4 to 400 units: the largest size the text is set at. The shared
  geometry sets it smaller when it does not fit.
- **An ink object's stroke width** is `strokeWidth`, because `width` is the side of its bounds.

### Text

Text is plain: line breaks (`\n`) and tabs are kept, and no other control character is allowed. A
reader draws it as text, never as markup.

| Text | Limit |
| --- | --- |
| A note, shape or text object | 5,000 characters |
| A connector label, a frame title | 200 characters |
| An image's `altText` | 500 characters |
| The whole board | 1,000,000 characters |

### Palette

Colours are keys, never free values, so every reader draws a board alike and every text keeps a
contrast of at least 4.5:1 on its colour (WCAG 2.2 SC 1.4.3).

| Key | Name (it) | Colour | Text on it |
| --- | --- | --- | --- |
| `yellow` | Giallo | `#FFE27A` | `#1F2328` |
| `orange` | Arancione | `#FFC08A` | `#1F2328` |
| `pink` | Rosa | `#FFB3CF` | `#1F2328` |
| `purple` | Viola | `#D7BDFF` | `#1F2328` |
| `blue` | Blu | `#2F6FDB` | `#FFFFFF` |
| `lightBlue` | Azzurro | `#A8DBFF` | `#1F2328` |
| `green` | Verde | `#B5E8B0` | `#1F2328` |
| `gray` | Grigio | `#DDE1E6` | `#1F2328` |
| `black` | Nero | `#1F2328` | `#FFFFFF` |

The eight note colours are the first eight; `black` is for lines, strokes and text.

### Votes

A vote session records only the result of a vote that ended:

| Field | Content |
| --- | --- |
| `id` | Required, an id as for objects |
| `endedAt` | Required, RFC 3339 (`2026-11-05T10:30:00Z`) |
| `endedAutomatically` | true when it ended because the last person left (default false) |
| `votesPerPerson` | Required, 1 to 20 |
| `frameId` | The frame the vote covered, or none for the whole board |
| `totals` | `[{ "objectId", "count" }]`, one per note that received votes; `objectId` names a note |

A board keeps at most 1,000 sessions.

### What a board never holds

Who wrote an object, who voted, a running timer, reactions, presence, or links to anything outside
the file.

## Limits

| Limit | Value |
| --- | --- |
| Objects | 1,000 |
| Frames | 500 |
| `board.json`, uncompressed | 8 MB |
| One image | 5 MB |
| Images | 100, and 20 MB together |
| The whole file | 25 MB |

They are part of the format: a file past them is invalid.

## Versioning

`formatVersion` is `major.minor`.

- A minor version only adds optional fields. A reader of the same major opens the file and
  ignores what it does not know. `read_board` returns the version the file declared, so an editor
  can open a board of a later minor read only rather than drop fields it would not keep.
- A new major changes meaning. A reader refuses a higher major with `UNSUPPORTED_VERSION`.
- `write_board` always writes the version this library implements, `1.0`.

## Errors

| Code | When |
| --- | --- |
| `INVALID_BOARD` | The file breaks this specification: members, `board.json`, a field, a reference, an image |
| `UNSUPPORTED_VERSION` | `formatVersion` has a major other than 1 |
| `DAMAGED_CONTAINER` | The bytes are not a zip archive that opens |
| `TOO_LARGE` | The file, `board.json` or the images are past their limits |

## Writing from a live room

A room is edited by browsers nobody vouches for, so `write_board` keeps what it can and reports
each change as `Dropped` or `Adjusted`, with the object's id when there is one:

- an object of an unknown type, with a missing required field, an invalid id, a position off the
  board or text that is not text is **dropped**, as is a second object with an id already used;
- the objects past 1,000 and the frames past 500 are **dropped**;
- a size or number out of range is **brought into range**, an unknown option takes its default,
  and a rotation is brought between 0 and 360;
- control characters are **removed** from text, and text past its limit is **cut**;
- a `frameId` that names no frame, or one on a frame, is **removed**;
- a connector end attached to an object that is gone **becomes a free point** at the end of its
  route; with no route to place it, the connector is **dropped**;
- an image whose bytes are missing, not PNG, JPEG, GIF or WebP, over 5 MB, past the 100th image or
  past 20 MB of images is **dropped**; identical images share one member;
- a vote total that names no note is **dropped**.

The result reads back with `read_board`, and writing it again gives the same bytes. The `board`
fuzz target checks both on arbitrary input. `write_board` refuses only what is no board at all: a
`board.json` that is not a JSON object, has no valid `formatVersion` or declares another major, or
a normalised `board.json` past 8 MB.

## Shared geometry

Every reader draws a board from the same shapes: the editor calls `board::geometry` through the
WebAssembly runtime, and the server's render and writes call it natively.

**Text.** Each family is set in a bundled font: `sans` in Liberation Sans, `serif` in Liberation
Serif, `mono` in Liberation Mono. Text is measured with their advance widths
(`scripts/board-font-metrics.py` writes the table), with no kerning, and broken at line breaks,
then before a word that does not fit, then inside a word wider than the line; a hyphen ends a
word, and spaces at the end of a line do not count. A line is 1.25 times the font size tall.

| Object | Area of its text | Alignment |
| --- | --- | --- |
| Note | The note less 12 units on each side | `textAlign`, centred from top to bottom |
| Shape | The largest rectangle its outline holds (an ellipse's inscribed rectangle, the middle half of a diamond, the lower middle of a triangle), less 6 units | Centred both ways |
| Text | The object | Left, from the top |

The text is set at `fontSize`, or at the largest step of 0.25 units below it that fits the area
both ways. A text that does not fit even at 0.25 is set at 0.25 and marked as overflowing: it is
never cut. `object_text_layout` returns each line with its position, baseline and width in the
object's own units, before rotation; a renderer draws the lines where it says and never wraps
them again. A connector's label is set at 14 units, one line per paragraph, centred on the
middle of the route; a frame's title in bold at 16 units, on one line, its bottom 6 units above
the frame's top left corner.

**Anchors.** `top`, `right`, `bottom` and `left` are the middles of the sides, `center` the
centre, all turned with the object about its centre. A connector dropped on an object snaps to
the nearest side anchor (`nearest_anchor`). A straight or curved connector to a centre starts
where the line toward the other end leaves the object's outline; an elbow one leaves from the
side facing the other end.

**Routes** (`route_connector`, `reroute_connectors`):

- `straight`: the two ends.
- `elbow`: horizontal and vertical segments, at most five, that go around the two objects the
  connector joins (the box each covers once turned) and never through them:
  - each end leaves its side straight for 24 units, or for half the gap to the other object when
    that is less, and the route enters its target from outside along the side's normal;
  - an end on an object's centre leaves from the side facing the other end's object (or free
    point): right or left when it lies more across than up or down, the switch at 45 degrees,
    top or bottom when not;
  - the simple route comes first, turning through the middle between the two stubs when both
    leave along the same axis and at one corner when they do not; it is kept when it crosses
    neither object, never doubles back and has at most five segments;
  - otherwise the route with the fewest turns, then the shortest, along the lines through the
    stubs, the sides of each object grown by its stub and the middle of a gap between the
    objects, kept clear of the grown boxes where it can be and of the objects themselves where
    not; an object that holds the other end's stub (overlapping or touching objects) is not
    avoided;
  - other objects on the board are not avoided. Repeated points and points in a line are dropped.
- `curved`: the ends and two control points, each 0.4 times the distance between the ends (at
  least 24 units) out of its side, or a third of the way toward the other end from a free end or
  a centre.

Route coordinates are rounded to a hundredth of a unit and kept within ±1,000,000, so two
runtimes never disagree on the last bit of a sine.

**Strokes.** `simplify_stroke` drops the points within 0.5 units of the line through their
neighbours (Ramer-Douglas-Peucker), and doubles the tolerance until at most 2,000 points remain.
`stroke_bounds` gives the bounds of the stroke, its width included.

**Extents.** `object_extent` is the box an object covers, its rotation, a connector's route and
label and a frame's title included; `objects_extent` is the box of many, for fitting the view and
for an export. `frame_at` names the frontmost frame holding a point, where an object whose centre
is dropped there belongs.

## Drawing

`render_board` in `rely-office-render` (`renderBoard` in the backend package) draws a board to
PDF, PNG and SVG from the JSON a live room holds, normalised first, or from a file read with
`read_board`:

| Scope | Pages |
| --- | --- |
| `board` (default) | One page fitted to every object |
| `frame` | One page fitted to the frame, its members and the connectors whose ends are on them |
| `framesAsPages` | One page per frame, in reading order; the whole board when it has none |

- A page shows its objects with 40 units of margin, on white. 1 unit is 0.75 pt; a page longer
  than 14,400 pt on a side is scaled down to fit, the limit of common PDF readers.
- A PNG has 2 pixels per unit by default, lowered so no side passes 8,192 pixels.
- An SVG draws text as outlines, so it shows the same without the fonts.
- Frames are drawn first: a 1-unit outline in `#C9CED6`, rounded by 4 units, filled with their
  palette colour at 30% opacity (white with no fill), their title above them.
- A note is its palette colour with corners rounded by 2 units; a shape its outline (a rounded
  rectangle's corner is 15% of its shorter side, at most 24 units), filled or not, stroked with
  its stroke; an image is stretched over its bounds, a missing one drawn as a grey box.
- Text is drawn line by line where the shared geometry laid it out: the text of a note or a
  filled shape in the colour the palette gives for text on its colour, of a text object in its
  own colour, of an unfilled shape, a label and a title in `#1F2328`.
- A connector is a polyline, or one cubic curve for a curved route; an arrow is a filled triangle
  `8 + 2 × width` units long along the last piece of the route. Its label sits on a white box.
- A stroke is a polyline with round caps and joins; a stroke of one point is a dot.

## Reading order

`extract_text` gives, line by line: each frame from top to bottom then left to right, with its
title and then its members in the same order; then the objects outside any frame in the same
order. It takes the text of notes, shapes and text objects, connector labels, frame titles and
image alternative text. A connector is placed by the first point of its route.
