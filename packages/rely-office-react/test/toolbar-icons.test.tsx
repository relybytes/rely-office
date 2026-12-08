// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// Every toolbar button has a name a screen reader can read, and none draws its icon with a text
// symbol: symbols take their size and weight from the system's fonts and came out squashed.

import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createRef } from 'react';
import {
  DocumentEditor,
  ENGLISH_DOCUMENT_EDITOR_LABELS,
  ENGLISH_SHEET_GRID_LABELS,
  ENGLISH_SLIDE_EDITOR_LABELS,
  ENGLISH_TEXT_EDITOR_LABELS,
  ENGLISH_WHITEBOARD_EDITOR_LABELS,
  SheetGrid,
  SlideEditor,
  TextEditor,
  WhiteboardEditor,
  newTextShape,
  readTextFile,
  type DocumentEditorHandle,
} from '../src/index.js';
import { ICON_NAMES, Icon } from '../src/icons.js';
import type { DocumentTree } from '../src/model.js';
import { documentTreeToEditor } from '../src/document/tree-to-editor.js';
import { createSheet } from '../src/runtime/index.js';
import { loadWasm } from './wasm.js';

beforeAll(loadWasm);

/** The symbols the toolbars used to draw with, and any other arrow, box, shape or pictograph. */
const GLYPH =
  /[↶↷≡≣≢☰•⇤⇥“―⤓↗▣∑⊞━┃⬚⊟✖✎✓✗⌕▯▾⧩◐▥▦▧↵⎘◌▭◯△⧉✂⎀⿻⬆⬇▢⟳✧▶⏮×⊘□┼▔▁▏▕⇕⇔↑↓›−²₂¹←-⇿⌀-⏿─-➿⬀-⯿\p{Extended_Pictographic}]/u;

/** The name a screen reader gives a control: its label, or the words in it, or its title. */
function accessibleName(element: HTMLElement): string {
  const labelledBy = element.getAttribute('aria-labelledby');
  if (labelledBy) return labelledBy.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? '').join(' ').trim();
  return (element.getAttribute('aria-label') ?? element.textContent ?? '').trim() || (element.getAttribute('title') ?? '').trim();
}

/**
 * Check every button of each container: a name, and words or an icon rather than a symbol; and
 * the face of every select (its chosen option) for a symbol.
 */
function expectNamedIconButtons(containers: HTMLElement[]): number {
  let checked = 0;
  for (const container of containers) {
    for (const button of within(container).queryAllByRole('button')) {
      const text = (button.textContent ?? '').trim();
      const where = `${accessibleName(button) || button.outerHTML.slice(0, 120)}`;
      expect(accessibleName(button), `a button without a name: ${button.outerHTML.slice(0, 160)}`).not.toBe('');
      expect(GLYPH.test(text), `"${where}" draws its icon with a symbol: "${text}"`).toBe(false);
      // A button with text says something: a word, not a lone letter or sign standing for an icon.
      if (text !== '') expect(/\p{L}{3,}/u.test(text), `"${where}" shows "${text}" instead of an icon`).toBe(true);
      checked += 1;
    }
    // A closed select shows its chosen option as its face: words there too, never a symbol.
    for (const select of Array.from(container.querySelectorAll('select'))) {
      const face = (select.selectedOptions[0]?.textContent ?? '').trim();
      const where = accessibleName(select) || select.outerHTML.slice(0, 120);
      expect(GLYPH.test(face), `the select "${where}" shows a symbol: "${face}"`).toBe(false);
    }
  }
  return checked;
}

function documentTree(): DocumentTree {
  return {
    blocks: [{ type: 'paragraph', content: [{ type: 'text', text: 'Minutes' }] }],
    media: [],
    report: {
      truncated: false, textBoxes: 0, footnotes: 0, endnotes: 0, comments: 0, headersAndFooters: 0,
      fieldsKeptAsText: 0, charts: 0, smartArt: 0, equations: 0, shapes: 0, embeddedObjects: 0,
      unsupportedLinks: 0, oversizedImages: 0, imagesOverLimit: 0, missingImages: 0,
      trackedInsertions: 0, trackedDeletions: 0, hiddenRuns: 0,
    },
    notes: [],
    headersFooters: { header: [], footer: [] },
    page: { widthTwips: 11906, heightTwips: 16838, marginsTwips: [1440, 1440, 1440, 1440] },
    comments: [],
  };
}

describe('toolbar icons', () => {
  test('every icon is a 24 unit line drawing hidden from screen readers', () => {
    for (const name of ICON_NAMES) {
      const { container, unmount } = render(<Icon name={name} />);
      const svg = container.querySelector('svg')!;
      expect(svg.getAttribute('viewBox')).toBe('0 0 24 24');
      expect(svg.getAttribute('aria-hidden')).toBe('true');
      expect(svg.getAttribute('focusable')).toBe('false');
      expect(svg.getAttribute('stroke')).toBe('currentColor');
      expect(svg.getAttribute('fill')).toBe('none');
      expect(svg.childElementCount).toBeGreaterThan(0);
      unmount();
    }
  });

  test('the document editor: toolbar, table tools and find bar', async () => {
    const L = ENGLISH_DOCUMENT_EDITOR_LABELS;
    const ref = createRef<DocumentEditorHandle>();
    render(<DocumentEditor ref={ref} document={documentTreeToEditor(documentTree()).document} labels={L} />);
    await waitFor(() => expect(ref.current?.editor).toBeTruthy());
    const toolbar = screen.getByRole('toolbar', { name: L.toolbar });
    // The table tools show while the caret is in a table, the find bar once opened.
    act(() => {
      fireEvent.click(within(toolbar).getByRole('button', { name: L.insertTable }));
    });
    await waitFor(() => expect(within(toolbar).getByRole('button', { name: L.mergeCells })).toBeTruthy());
    fireEvent.click(within(toolbar).getByRole('button', { name: L.find }));
    const find = await screen.findByRole('search');
    expect(expectNamedIconButtons([toolbar, find])).toBeGreaterThan(40);
    for (const name of [L.undo, L.bold, L.alignJustify, L.bulletList, L.insertTable, L.mergeCells]) {
      expect(within(toolbar).getByRole('button', { name }).querySelector('svg.rely-icon')).not.toBeNull();
    }
  });

  test('the spreadsheet: toolbar, borders menu, a side panel and the sheet tabs', async () => {
    const L = ENGLISH_SHEET_GRID_LABELS;
    const sheet = await createSheet({ locale: 'en' });
    try {
      render(<SheetGrid sheet={sheet} labels={L} />);
      const toolbar = screen.getByRole('toolbar', { name: L.toolbar });
      fireEvent.click(within(toolbar).getByRole('button', { name: L.borders }));
      const borders = screen.getByRole('dialog', { name: L.borders });
      fireEvent.click(within(toolbar).getByRole('button', { name: L.conditionalFormats }));
      const panel = screen.getByRole('complementary', { name: L.conditionalFormats });
      const tabs = screen.getByRole('tablist', { name: L.sheets }).parentElement!;
      expect(expectNamedIconButtons([toolbar, borders, panel])).toBeGreaterThan(30);
      expect(within(tabs).getByRole('button', { name: L.addSheet }).querySelector('svg.rely-icon')).not.toBeNull();
      expect(GLYPH.test(within(tabs).getByRole('button', { name: L.addSheet }).textContent ?? '')).toBe(false);
    } finally {
      sheet.free();
    }
  });

  test('the slide editor', () => {
    const L = ENGLISH_SLIDE_EDITOR_LABELS;
    const presentation = {
      widthEmu: 12_192_000,
      heightEmu: 6_858_000,
      truncated: false,
      media: [],
      slides: [{ shapes: [newTextShape({ x: 0, y: 0, width: 4_000_000, height: 800_000 }, 'Agenda')] }],
    };
    render(<SlideEditor presentation={presentation} labels={L} />);
    const toolbar = screen.getByRole('toolbar', { name: L.toolbar });
    fireEvent.click(within(toolbar).getByRole('button', { name: L.effects }));
    const effects = screen.getByRole('complementary', { name: L.effects });
    expect(expectNamedIconButtons([toolbar, effects])).toBeGreaterThan(25);
  });

  test('the text editor', () => {
    const L = ENGLISH_TEXT_EDITOR_LABELS;
    render(<TextEditor file={readTextFile(new TextEncoder().encode('notes\n'))} labels={L} />);
    expectNamedIconButtons([screen.getByRole('toolbar', { name: L.toolbar })]);
  });

  test('the whiteboard, with a text chosen so its properties show', () => {
    const L = ENGLISH_WHITEBOARD_EDITOR_LABELS;
    const view = render(
      <WhiteboardEditor
        board={{ board: { formatVersion: '1.0', objects: [{ id: 't', type: 'text', x: 0, y: 0, width: 200, height: 40, text: 'Idea' }] } }}
        viewMode="edit"
        labels={L}
      />,
    );
    fireEvent.keyDown(view.container.querySelector('.rely-whiteboard-editor')!, { key: 'a', ctrlKey: true });
    const toolbars = screen.getAllByRole('toolbar');
    expect(toolbars.length).toBeGreaterThan(1);
    expect(expectNamedIconButtons(toolbars)).toBeGreaterThan(10);
    expect(screen.getByRole('button', { name: L.bold }).querySelector('svg.rely-icon')).not.toBeNull();
  });
});
