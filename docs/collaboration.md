# Collaboration

Several people editing the same file at once, in the frontend package
`@relybytes/rely-office-react`. The library carries both ends of the channel without a transport:
`CollabRoom` is what a server runs for each open file, `CollabSession` is what a page opens, and a
binding per kind of file joins a session to its editor. The host owns the WebSocket, the
authentication, the storage of the room between connections and the saving of versions.

| Entry point | Holds | Needs |
| --- | --- | --- |
| `@relybytes/rely-office-react/collab` | the protocol, `CollabRoom`, `CollabSession`, the sheet, document and presentation bindings | `yjs`, `y-protocols`, `lib0` (dependencies of the package); no React, so a server imports it |
| `@relybytes/rely-office-react/collab-editor` | `documentCollaborationExtensions(session, user)`, the TipTap side of a shared document | the optional peers `@tiptap/extension-collaboration`, `@tiptap/extension-collaboration-caret`, `@tiptap/y-tiptap` |
| `@relybytes/rely-office-react` | the `collaboration` prop of `DocumentEditor`, `SheetGrid`, `SlideEditor` and `TextEditor` | React |

Every peer dependency is optional, so a server that runs rooms installs none of React or TipTap.

## Two models

| Kind (`CollabKind`) | Shared as | Why |
| --- | --- | --- |
| `document`, `presentation`, `text` | a Yjs document, merged by its CRDT | text and lists of shapes merge without a server deciding |
| `spreadsheet` | a log of operations ordered by the room | a formula, a sort or a row insert rewrites cells across sheets: the workbook's own engine must apply each edit, in one order, on every client |

## The channel

Binary frames, each starting with its kind as a variable-length integer (`CollabFrame`):

| Frame | Carries |
| --- | --- |
| `Sync` (0) | the Yjs sync messages of `y-protocols` |
| `Awareness` (1) | presence: who is here, their cursor, their selection |
| `Control` (2) | a JSON control message |
| `Operation` (3) | a JSON spreadsheet operation |

A client opens with `hello`, carrying a session key that is random and kept across reconnections
and the last operation it applied. The room answers `welcome`: the client's `slot`, whether it may
write, the base version of the file the room starts from, the room's sequence, and three flags:

- `seed`: this client puts the file into an empty shared document and answers `seeded`. One
  writing client seeds at a time; if it leaves first, the room sends `seed` to the next.
- `reload`: the client applied operations the base version does not hold, or missed some the room
  no longer keeps, and must open the base version again.
- `dirty`: the room holds changes no version of the file has.

For a spreadsheet the welcome is followed by the operations the client missed, then `ready`.
`resync` tells a client one of its operations cannot be placed; `error` refuses with a code
(`READ_ONLY`, `INVALID_FRAME`, `NOT_SEEDER`, `SAVE_REFUSED`).

## The room

`new CollabRoom(state, { transform, events, historyLimit })` is built from what the host stored
(`CollabRoomState`: kind, base version, sequences, `seeded`, `dirty`, the Yjs document as one
update, the operations after the base version). The host calls `join(peer)`, `receive(peerId,
frame)` and `leave(peerId)`, and stores what the room reports:

- `events.update`: a change to the shared document, to append;
- `events.operation`: an operation the room ordered, to append;
- `events.change`: the header changed;
- `events.saveClaim`: a client says it saved the room as a version.

**A save claim is not trusted.** The host checks that the version is the file's current one and was
written by that client's user, then calls `markSaved`, which moves the base version, recomputes
`dirty` (from the state vector the client wrote, or from the sequence) and tells every client.
`snapshot()` gives the state to store; `historyLimit` bounds the operations kept before the base
version to place a late one.

A read-only peer (`canWrite: false`) receives everything and has its writes refused.

## The session

`new CollabSession({ kind, address, user, doc?, openSocket?, reconnectDelays?, stableAfter?, random? })`,
then `connect()`. `address` is asked again before every connection, so a host can hand out a
ticket good for one connection. The session reconnects on its own (0.5 s, 1 s, 2 s, 5 s, then
every 10 s by default) until `destroy()`, and on a reconnection the room sends only what it
missed. The waits start again from the first only once a connection has stayed up `stableAfter`
(5 s by default) after its welcome, so a socket that the server closes right after it opens keeps
backing off instead of reconnecting in a loop. Each wait is scaled by a random factor between 0.5
and 1.5 (`random`, `Math.random` by default), so clients a server cut off together do not all
come back at the same moment. Its status is `connecting`, `connected`,
`disconnected`, `refused` or `closed`; `collabPeers(session.awareness)` lists who else is here
with their name and colour.

A socket closed with code 4422 (`CONTENT_REFUSED_CLOSE_CODE`) means the server refused the
content this client sent; sending it again would only be refused again, so the session does not
reconnect. Its status becomes `refused`, the `error` event carries a `CollabSessionError`
(`{ code: 'CONTENT_REFUSED', closeCode: 4422, reason }`, the reason as the server gave it) and
`session.error` keeps it; `connect()` does nothing after it. The local document is left as it was:
the host shows it read-only with a message and opens the file again to go on. Every other close
code reconnects.

To save, the page writes the file through its host, then calls `claimSaved(versionId, { stateVector
})` for a shared document or `claimSaved(versionId, { sequence })` for a spreadsheet.

## Documents

`DocumentEditor` takes `collaboration: { doc, extensions, slot, seed, onSeeded }`. The text lives
in the Yjs fragment `content` (`DOCUMENT_CONTENT_FIELD`), bound by the TipTap collaboration
extensions, which also draw the others' carets. What is not text, the comments, notes, media,
headers and footers, page and sections, lives beside it in `SharedDocumentAside`: comments, notes
and media are maps by index, and the rest is replaced whole, the last writer winning.

The TipTap side needs `@tiptap/y-tiptap` 3.1.0 or later, which is the peer range of the package
(`^3.1.0`). Versions 3.0.10 to 3.0.12 are deprecated upstream: they write top-level Yjs maps named
`__tiptap_position_migrations:*` beside `content`, and a room that refuses unknown top-level
fields (as the Rely Drive server does) closes the socket with 4422 (`CONTENT_REFUSED_CLOSE_CODE`)
as soon as a client sends one. The package is built and tested against
`@tiptap/extension-collaboration` 3.35 and `@tiptap/y-tiptap` 3.3. Two behaviours of those
versions matter to a host:

- With the editor option `enableContentCheck` on, `@tiptap/extension-collaboration` 3.33 and
  later no longer deletes shared content that does not fit the schema: it emits `contentError`
  and leaves the shared document alone. `DocumentEditor` does not turn the check on; a host that
  builds its own editor with it listens for `contentError` itself.
- `@tiptap/y-tiptap` 3.3 keeps the field `lastSelection` of each client's awareness state for
  itself. The package's own awareness fields are `user` and `cursor` (written by the caret
  extension) and `board` (the whiteboard), so a host adds its own fields under other names.

Undo and redo belong to the collaboration extension: the editor turns StarterKit's own history
off (`history: false` of `createRelyDocumentExtensions`), and the Yjs undo manager of
`@tiptap/y-tiptap` takes back this client's changes only, never another's and never the seed.
The Undo and Redo buttons, Ctrl+Z, Ctrl+Y and Ctrl+Shift+Z go through it. The host must resolve a
single copy of `yjs`, `@tiptap/y-tiptap` and `@tiptap/pm` (the extensions are optional peers for
that reason): with two copies the undo manager does not see the editor's transactions as its
own and undo stays empty. `test/document-collab-undo.test.tsx` types and undoes through linked
documents, under React StrictMode, and through a `CollabRoom` with two `CollabSession`s and a
save in between.

A shared document never holds an image whose source is outside it, which a server may refuse:
the editor's `RelyPastedImages` extension (part of `createRelyDocumentExtensions`, see
`pastedImages` there) takes an image pasted, dropped or inserted from HTML out of the text at
once, fetches its bytes and puts it back as an image of the document, or leaves its alternative
text. The colours and font sizes of pasted HTML keep only plain CSS values. Changes another
client made (`y-sync` transactions) are not looked at.

Two clients adding a comment at the same moment never pick the same index: `slotIndex(length,
slot)` gives the first index at or past the end that belongs to the client's slot, out of
`MAX_SLOTS` (64). Past 64 clients slots repeat; a gap is filled with a placeholder.

## Presentations

`SlideEditor` takes `collaboration: { shared, seed, onSeeded }`, where `shared` is a
`SharedPresentation` of the session's document. Slides and shapes are kept by key, not by index,
so a shape another client added does not shift the ones after it; an animation names its shape by
key for the same reason. `matchKeys` tells, after an edit, which items kept their key and which
changed. A slide's background, notes, hidden flag and transition are replaced whole. Undo and
redo take back this client's changes only, one action at a time: the editor calls
`shared.stopCapturing()` (optional in the `shared` type) after each write, so two actions within
the undo manager's 300 ms capture time stay two steps. The speaker notes field shows the shared
notes whenever it does not have the focus, so another client's notes, an undo and a redo show at
once.

## Whiteboards

A room of kind `whiteboard` holds a board as `SharedBoard` keeps it (`board-collab.ts`), in these
shared types of the document (`BOARD_SHARED_TYPES`):

| Type | Holds |
| --- | --- |
| `board` (map) | `formatVersion` and `background` |
| `boardOrder` (array) | The object ids in drawing order |
| `boardObjects` (map of maps) | Each object by id, one entry per field; the `text` of a note, shape or text object is a `Y.Text` |
| `boardMedia` (map) | Image bytes by member path |
| `boardVotes` (array) | The ended vote sessions, totals only |
| `workshop` (map) | The running vote (`vote`) and the timer (`timer`) |
| `ballots` (map) | The notes each voter put votes on, while a vote runs |

- Each field of an object is its own value, the last writer winning per field, so two people
  editing different fields of a note keep both; text typed in one note by two people is merged by
  character. A delete wins over an edit, and the deleter's undo brings the object back.
- Undo and redo take back this client's changes to `board`, `boardOrder`, `boardObjects` and
  `boardMedia` only; votes and the timer are nobody's undo. `stopCapturing()` ends an undo step;
  changes 300 ms apart are separate steps, except after `holdCapturing()`, which keeps one step
  open until the next `stopCapturing()` however long it lasts (the editor holds it for a drag).
- `seed(board, media)` puts a whole board in, outside any undo: the server seeds a room from the
  current version, so a reader alone sees the board. `read()` gives the board's `board.json`, an
  unchanged object keeping its identity, and `mediaFiles()` its images, for `writeBoard`.
- A vote: `startVote(frameId, votesPerPerson, now)`, `castVote(voter, noteId)`,
  `retractVote`, and `endVote(automatically)`, which moves the totals per note into `boardVotes`
  and clears the ballots, so the file never holds who voted. The voter is the session key.
- The timer runs on the server's clock: `startTimer(durationMs, now)`, `pauseTimer`,
  `resumeTimer`, `resetTimer` and `timerRemaining(now)`, `now` being the server's time.
- Presence carries a `board` field: the pointer, the selection and the last reaction
  (`{ kind, at, point }`), shown for 3 seconds and never stored.

`SharedBoard` needs neither React nor a browser, so a server uses it to seed, read and change a
live room.

## Plain text

`TextEditor` takes `collaboration: { text }`, a `Y.Text`: the file's own text is ignored, and what
the others type appears as they type it, the caret moved through their changes (`shiftOffset`).
`readTextFile` and `writeTextFile` keep the file's encoding (UTF-8, UTF-16 LE or BE,
Windows-1252), its byte order mark and its dominant line ending across a save. A file read and saved
unchanged comes back byte for byte: a U+FEFF right after the byte order mark is text and stays, and
the five bytes Windows-1252 leaves undefined (0x81, 0x8D, 0x8F, 0x90, 0x9D) are read as the control
characters of the same number (as the WHATWG decoder does) and written back as those bytes. Only a
character Windows-1252 cannot write turns the save into UTF-8, and the editor says so.

## Spreadsheets

`new SheetCollaboration(session, sheet, { onReload })`, with `sheet` freshly opened from the base
version of the welcome; the grid is given `collaboration.document` instead of the workbook, the
same calls with the edits shared, and the binding itself as `SheetGrid`'s `collaboration` prop.

- Every edit of this client is applied at once, sent as `{ id, base, operation }` and kept until the
  room gives it its turn. An operation is a call of the workbook (`SHEET_MUTATORS`) with its
  arguments and the locale it was typed in.
- The room moves each operation past those it ordered before it with `transformSheetOperation`,
  the same function every client runs: a row inserted above moves a cell down, a deleted range
  drops what was inside it (`shiftIndex`, `shiftSpan`).
- The formulas an operation carries move with it, as the workbook moves the formulas it holds:
  cell inputs, a region put back by undo, the rules of conditional formats and validations (their
  ranges too), defined names and the ranges a chart plots. A reference to inserted or deleted rows or columns shifts, a
  range grows or shrinks, one whose cells were all deleted becomes `#REF!`, as does one pushed past
  the last row or column; a renamed sheet is written with its new name, quoted when it must be, and
  a removed one becomes `#REF!` (`shiftFormula`, `renameFormulaSheet`, `removeFormulaSheet` in
  `formula-references.ts`). Formulas are read as the engine reads them, in either locale: texts,
  function names such as `LOG10(`, defined names, tables and external references are left alone.
  A chart added or changed with ranges whose cells another client deleted keeps those series as
  `#REF!`, as the workbook keeps them for a chart it holds, so an undo of the deletion can put the
  ranges back.
- The placement a chart is added or moved to follows inserted and deleted rows and columns as the
  workbook moves the corner of a chart it placed: pushed by an insertion at or before its cell,
  moved to the edge of a deletion with no offset into it.
- `moveRows` and `moveColumns` are structural too, a permutation (`to` on the shift): what another
  client made before them follows its rows wherever they went (`movedIndex`), a span and each
  range of a formula take the places of their two ends, put back in order as the workbook writes
  them, and a place between rows (an insertion, the landing place of another move) stays after
  the row that was before it. A move made before another's insertion or deletion keeps the rows
  of its band that are left, as far as they stay together, and moves its landing place as an
  insertion's place moves; one whose band was deleted is dropped. Two clients moving the same
  rows at once both apply, in the room's order. Its undo moves the band back from where it landed.
- `setRowsHidden`, `setColumnsHidden`, `setRowHeights` and `setColumnWidths` act on a band, which
  follows the others' structure like a range; their undo sets the sizes the band had back, in runs
  of the same size. `copyStyles` (the format painter) names a source and a target window, each on
  its sheet, moved like those of `copyRange`; its undo puts the target's region back.
- `moveRange` (a cut and paste) names a source window and a target cell like `copyRange` and
  moves past the others' structure the same way; it writes the target and empties the source, and
  the formulas of the workbook that read the moved cells follow them. Its undo moves the cells
  back (a `moveRange` the other way, so those formulas follow them back) and then puts back the
  regions of both as they were; a formula that named a cell the move landed on is moved to the
  source by that undo too. A room that checks the operations it accepts must allow
  `moveRange(number, CellWindow, number, number, number)` (sheet, source window, target sheet,
  row, column).
- Unqualified references belong to the sheet the formula is on (the first sheet for a workbook
  name, which the workbook writes there); a qualified one is matched by name, so an insertion,
  deletion, rename or removal carries the name of its sheet (`sheetName`, set by the binding for
  `SHEET_NAMED_MUTATORS`), and moved past another client's rename of that sheet it carries the new
  name, so a formula written after the rename still moves with it. An operation without it moves
  only unqualified references.
- When the others' operations arrive, the workbook returns to the last state the room agreed
  (`checkpoint` / `rollback` of the `SheetDocument`), applies them, and puts this client's waiting
  edits back on top.
- Undo and redo take back this client's own edits, up to `MAX_SHARED_UNDO` (100). The workbook's
  own history is turned off (`setHistoryEnabled(false)`), since a snapshot of the whole workbook
  would also undo what the others wrote; instead, before each edit, the binding keeps the
  rectangle it touches (`region` / `restoreRegion`, at most 200,000 cells, `MAX_REGION_CELLS`) and
  undoes by putting it back as a new operation. An edit larger than that cannot be undone. A
  region keeps whole the merges that touch it, so undoing an edit of a merged cell merges it
  again. The filter undoes with calls instead: `setFilterColumn` puts back the values the column
  showed, and a `setAutoFilter` puts back the filter it replaced or removed with a
  `setFilterColumn` for each of its filtered columns, which hides those rows again.
- Undoing a deletion of rows or columns inserts them again, puts back what they held, and puts
  back what the deletion broke elsewhere: the formulas of every sheet, the rules and validations,
  the defined names and the charts whose references it cut to `#REF!` or shrank, as they were
  before it (read from sheets of at most 5,000,000 cells, 200,000 formulas in all). These restores
  are `guarded`: a cell, a rule list, a name or a chart another client changed since is left as
  they made it. They also carry the band their undo inserts again (`follows`, a `RestoredBand`), so
  the others' rows and columns, made without it, are moved around it before the restore moves past
  them. Redoing deletes the band again and keeps nothing of the restores.
- Undoing a sheet's removal puts it back at its place with all it held (`restoreSheet` with the
  `sheetSnapshot` taken before the removal: cells, looks, rules, comments, charts, pivot tables,
  its own names) and puts back the formulas, rules, validations, names and charts of the other
  sheets that named it and became `#REF!`, `guarded` like the restores of a deletion. Those carry
  the sheet's place (`restoredSheet`), so the others' changes, made without the sheet, are moved
  past it first; another client's removal of a sheet before it moves the place left, and a sheet
  another client put back at or before it moves it right. Another client's move is first lifted
  into the workbook that holds the sheet put back, so the move and the sheet's place agree on the
  order of the tabs. The rows or columns an undo puts back (`follows`) move with their sheet past
  a sheet another client put back. The sheets another client renamed or removed since the
  snapshot was taken travel with the `restoreSheet` (`sheetRenames`: `[from, to]`, or
  `[name, null]` for a removal), and once the sheet is back its formulas are renamed or broken to
  `#REF!` the same way on every client. When the removed sheet was the only one shown, the removal
  showed the first sheet; the undo hides it again. Redoing removes the sheet again. A sheet
  past the snapshot's 16 MB cannot be kept, and removing it clears this client's undo and redo; an
  undo of a removal is given up, with the undo and redo, when another sheet took the name since.
- The sheet tab operations are mutators too, with these arguments:
  `duplicateSheet(sheet: number, name: string)` (returns the copy's index, `sheet + 1`),
  `moveSheet(from: number, to: number)`, `setSheetHidden(sheet: number, hidden: boolean)` and
  `setSheetTabColor(sheet: number, color: string | null)` (`#RRGGBB`, or `null` for none). A room
  that checks the operations it accepts must allow these four signatures. A copy inserts a sheet
  at `sheet + 1`: the others' sheet indexes from there move right, as past a sheet put back. A
  move takes a sheet out and puts it in at `to`: every sheet index of the others follows its sheet
  (`movedSheetIndex`, exported from `@relybytes/rely-office-react/collab` with `shiftIndex`), a
  place between sheets moves as the sheet's removal and insertion move it, and another move of
  the same sheet starts from where this one left it. A removal before a move drops a move of the
  removed sheet and moves the others' places left; a sheet moved right to just after the removed
  sheet lands where that sheet was, so a move to the end stays inside the workbook. Hiding and
  colouring a tab
  move no index. Their undo: the copy's removal (`removeSheet` of the index the copy got), the move
  back (`moveSheet(to, from)`), and the hidden state and tab colour the sheet had.
- `whenIdle()` resolves once every waiting edit has its turn, so a save writes what the room has
  and nothing it does not.
- `setSelection` and `remoteSelections` share where each client's selection is; the grid draws
  the others' in their colour.
- `onReload` is called when the workbook can no longer follow the room and the file must be
  opened again. A trap of the engine (`SheetEngineError`, see
  [editing.md](editing.md#when-the-engine-traps)) calls it too: the edit that trapped is not sent,
  the waiting edits and the undo history are dropped, the room's later operations are ignored,
  `failure` holds the error and every call of `document` throws it.
- The editable limit of the workbook (see [editing.md](editing.md#the-editable-limit)) refuses
  this client's own edits with `WORKBOOK_TOO_LARGE_TO_EDIT`, which are then neither applied nor
  sent; the others' operations, already ordered by the room, are applied past it.

## Not done

- A room lives in one process: the host routes every connection of a file to it.
- `SlideEditor` shares no presence: the others' selections are not drawn on a slide.
- A vote's ballots are not checked by the room: a modified client can cast more votes than its
  allowance. The interface enforces it.

## Testing

`test/collab.test.ts` runs rooms and sessions over an in-memory network (`test/collab-network.ts`):
seeding and its hand-over, readers refused, `dirty` and save claims, concurrent and late sheet
operations, undo of one's own edits and of deletions with what they broke, past the others' rows
and cells, moved rows and columns, hidden and resized ones and the format painter with their
undo, a rename at the same time as a row insertion, reconnection, a refusal (close code 4422)
that stops it, the back-off of sockets closed right after they open, and formulas and chart ranges
moved past structure (inserted, deleted and moved rows and columns), each checked against what
the workbook does to the same formula already in place. `test/collab-editors.test.tsx` runs two
document editors, two grids and two slide editors against one room; the shared `TextEditor` is
tested in `src/text/text-editor.test.tsx`. Regions and checkpoints are tested on the Rust side in
`crates/rely-office-sheet-wasm/src/tests.rs`.
