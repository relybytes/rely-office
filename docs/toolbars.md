# Toolbars

The toolbars of the document, spreadsheet, presentation, text and whiteboard editors, and the
small buttons of their panels, share one look: square buttons with one icon each, a name for screen
readers and a tooltip.

## Toolbar icons

- Every icon is an inline SVG from `packages/rely-office-react/src/icons.tsx` (`<Icon name="undo" />`):
  a line drawing on a 24 unit grid (`viewBox="0 0 24 24"`), `stroke="currentColor"`, stroke
  width 2, round caps and joins, no fill (the half disc of Conditional formatting is the one filled
  part). It is `aria-hidden` and `focusable="false"`: the button around it carries the name.
- No toolbar button draws its icon with a text symbol or an emoji (`↶`, `A↓`, `⊞`, `▾`, `×` and the
  like). A symbol took its size, weight and proportions from whatever font the system had, so the
  icons came out squashed and uneven; the SVG are the same everywhere. Bold, Italic, Underline and
  Strikethrough are drawn too, not typed as letters.
- The whiteboard keeps its own set (`board-icons.tsx`, `BoardIcon`, see
  [whiteboard-editor.md](whiteboard-editor.md)), drawn on the same grid with the same stroke; its
  Bold and Italic buttons use the shared icons.
- The icons are bundled: no icon library, no font, no request. The path data is our own.
- The cells' own symbols are content, not icons: the icon sets of a conditional format and the
  emoji reactions of a whiteboard stay characters.

To add an icon, add its drawing to `PATHS` in `icons.tsx` (24 unit grid, strokes only) and use the
name; `ICON_NAMES` lists them all.

## Sizes

| Custom property | Default | Under a finger (`pointer: coarse`) |
| --- | --- | --- |
| `--rely-tool-size` | `28px` | `32px` |

- `.rely-tool` is an `inline-flex` box, `--rely-tool-size` high and at least as wide, with its
  content centred. Its side padding leaves exactly the 16 pixel icon and the border, so a button
  with one icon is a square and nothing in it is squeezed; a button with words (Fit view, No fill)
  grows to fit them. Buttons do not shrink when the toolbar wraps.
- A colour tool (`.rely-tool-colour`, Text colour, Fill, Outline, cell fill) is a `label` around a
  hidden `input type="color"`; a label never matches `:disabled`, so a disabled one is dimmed by
  `.rely-tool-colour:has(input:disabled)`, as `.rely-tool:disabled` dims a button.
- Duplicate slide (`duplicateSlide`, two slides with a plus) and Duplicate, for shapes
  (`duplicate`), have icons of their own.
- `.rely-icon` is 16 by 16 pixels with `flex-shrink: 0`. Smaller places set their own size: 12
  pixels in the filter and list arrows of a cell, 10 in the markers of hidden rows and columns, 14
  in the menus' check marks and submenu arrows.
- The square padding also applies to a `.rely-tool` inside a panel (`.rely-toolbar-panel`, such as
  the find bar), whose own button rule would otherwise widen it.
- The small icon buttons of side panels are squares as high as the panel's buttons: the slide
  effects panel's move earlier, move later and remove (26 pixels) and the remove button of a sheet
  comment reply (28 pixels). The border menu's placement buttons sit in columns of
  `--rely-tool-size`, so they do not stretch across the menu.
- Selects (`.rely-tool-select`) keep their own width; groups (`.rely-tool-group`) are 2 pixels
  apart inside and 10 pixels apart from each other. A select shows words, never a symbol, even
  when nothing is chosen: the empty line spacing option reads "Line spacing" ("Interlinea").

## Colours and themes

The icons are drawn in `currentColor`, so they follow the theme tokens (`--rely-text`, and
`--rely-accent` on a pressed button) in a light or a dark theme alike; a host that sets the tokens
for a dark theme gets light icons with nothing more to do.

## Accessibility

Every toolbar button keeps its `aria-label` and `title` (the same words, in English and Italian
through the labels), and a toggle its `aria-pressed`. `test/toolbar-icons.test.tsx` renders each
editor and fails when a toolbar button has no accessible name or shows a bare symbol instead of an
icon (or a lone letter where an icon belongs), or when a select shows a symbol as its face.

## Trying it locally

In `packages/rely-office-react`, `npm run demo` opens the demo with every editor; `npx vitest run
test/toolbar-icons.test.tsx` runs the checks above.
