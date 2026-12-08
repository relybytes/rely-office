# Documentation

| Document | Covers |
| --- | --- |
| [architecture.md](architecture.md) | why the library exists, crates and packages, the modules, the decisions, the WebAssembly boundary |
| [document-tree.md](document-tree.md) | the document tree of docx, doc, odt, Markdown and HTML: blocks, inline content, marks, the looks of tables and paragraphs, floating images, comments, tracked changes, equations, media, embedded objects, the import report, an example |
| [rendering.md](rendering.md) | documents to PDF and PNG through Typst: what each format becomes, the layout rules, fonts, the corpus comparison with LibreOffice, fuzzing |
| [editing.md](editing.md) | writing a docx, an odt, Markdown and HTML from the tree and a pptx and an odp from the slides, Markdown and HTML read, images and styles pasted into the document editor, and the editable spreadsheet and its editable limit: typing, formulas, names and functions, comments, charts, edits (moving rows and columns included), conditional formats and validation (the list choices of a cell included), sheet tabs (duplicate, move, hide, tab colour, in xlsx and ods), the grid's context menus (cells, headers, tabs, charts) and format painter, xlsx, ods and csv out, the JavaScript API |
| [board-format.md](board-format.md) | the Rely Board format (`.rboard`): the container, `board.json`, the palette, the limits, versioning, errors, what a write from a live room normalises, the reading order of its text |
| [whiteboard-editor.md](whiteboard-editor.md) | the whiteboard editor: drawing and binding connectors (click-click, the tool staying on, frames, side and centre anchors, Ctrl and Alt, the live preview), their remembered style and properties, connection dots and quick create, the shape menu, the tool lock, the quick insert palette and emoji stickers, drops, typing to edit, frames as containers, the host's insertion API, hit areas, hover and cursors, text objects, wheel and zoom, snapping and guides, Alt-drag duplicate, group resize, align, distribute and drawing order, the context menu, the floating toolbar, icons, hints and the welcome, accessibility and viewer preferences, full screen |
| [keyboard-shortcuts.md](keyboard-shortcuts.md) | the keyboard shortcuts of each editor (documents, spreadsheets, presentations, text, whiteboards) and the rules they share: Ctrl and Cmd alike, AltGr never a command, fields left alone, Ctrl+S handed to the host through `onSaveShortcut`, Ctrl+D and Ctrl+R kept from the browser, the copy made without a copy event in Safari |
| [toolbars.md](toolbars.md) | the toolbars every editor shares: the bundled SVG icons (`icons.tsx`) in place of text symbols, square buttons and `--rely-tool-size`, colours in light and dark themes, the accessible names and the test that guards them |
| [context-menus.md](context-menus.md) | the context menu every editor shares: its entries (shortcuts written as each platform writes them, Ctrl on Windows and ⌘ on a Mac, hints, toggles, destructive, one level of submenus), keys, focus and position, opening it from a right click, a long press, Shift+F10 and the Menu key (`useContextMenu`), the browser's menu kept for spelling in text, Cut, Copy and Paste from a menu and the clipboard, the shared labels, and the menus of each editor (document, spreadsheet, presentation, text, whiteboard) |
| [collaboration.md](collaboration.md) | several people editing one file at once: the channel, the room a server runs, the session a page opens and when it stops reconnecting, the document, presentation, text and spreadsheet bindings, the spreadsheet's mutators and their undo (the sheet tab operations included) |
| [roadmap.md](roadmap.md) | the steps and their status, known risks |
| [ci.md](ci.md) | the workflows, and the safeguards of a public repository: fork pull requests skipped, approval for outside collaborators, read-only token, rulesets |

Each npm package has its own README: the backend package
[`@relybytes/rely-office`](../packages/rely-office-node/README.md) with the Node API and the
limits, the frontend package [`@relybytes/rely-office-react`](../packages/rely-office-react/README.md)
with the browser runtime and the editor components; [CHANGELOG.md](../CHANGELOG.md) lists the
changes of each release.
