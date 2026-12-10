# Testing

## Where the tests are

| Layer | Location | Run with |
| --- | --- | --- |
| Rust unit tests | next to the code, `src/**/tests.rs` | `cargo test --all-targets` |
| Rust integration tests | `crates/*/tests/*.rs` | `cargo test --all-targets` |
| React and editor tests | `packages/rely-office-react/src/**/*.test.ts(x)` and `packages/rely-office-react/test/` | `npx vitest run` in `packages/rely-office-react` |

The React tests load the WebAssembly modules from `packages/rely-office-react/wasm/`, so build
them first with `node scripts/build-npm.mjs --no-pack`.

## Deep suites

The deep suites check behaviour end to end, the way a user meets it, rather than one function at a
time. Each check collects every mismatch and fails once with the full list.

- `crates/rely-office-sheet/tests/deep_*.rs`: the formula engine (arithmetic, aggregates, text,
  dates, lookups, references, names, dynamic arrays and spill, Italian and English input), number
  formats and styles, structural edits (fill, move, insert, delete, hide) and save and reopen in
  xlsx, ods and csv. `deep_lookup_support/` holds the shared checker.
- `packages/rely-office-react/test/*.deep.test.ts(x)`: the editors through their components and
  bindings: document editing, collaborative undo and docx round trips, grid editing, clipboard,
  drag and modes, sheet structure through the collaboration layer, slide model, editor and pptx
  and odp round trips, the text editor and the whiteboard.

Expected values follow what Excel and LibreOffice do, except where the docs record a deliberate
difference (for example in [editing.md](editing.md), a reference to a cell a move lands on keeps
naming that cell). The product is Italian first: formulas evaluate with the Italian decimal comma,
and a month or day name that exists in both languages continues in Italian.

## Optional tools

Some deep checks use tools that are not always installed. Without them the check is skipped with a
message on standard error, never failed.

| Tool | Used by | When missing |
| --- | --- | --- |
| LibreOffice (`soffice`) | `deep_roundtrip.rs`: our files opened and saved again by LibreOffice | skipped, `LibreOffice not installed` |
| Python with python-docx | `document-roundtrip.deep.test.ts`: a docx made by python-docx | the suite is skipped with a warning |
| Python with openpyxl 3.1 | `tests/deep_fixtures/make_openpyxl.py` regenerates the two openpyxl workbooks | not needed to run the tests: the generated `openpyxl_*.xlsx` are committed |

The openpyxl workbooks are committed as binary fixtures because they are real files written by
another library, which is the point of the check; regenerate them with
`python -I crates/rely-office-sheet/tests/deep_fixtures/make_openpyxl.py crates/rely-office-sheet/tests/deep_fixtures`.

## Timing

The whiteboard drag tests pause for a real 350 ms in the middle of a drag, longer than the 300 ms
undo capture time, to prove a drag stays one undo step. Yjs reads its own reference to `Date.now`,
so fake timers cannot replace that wait.
