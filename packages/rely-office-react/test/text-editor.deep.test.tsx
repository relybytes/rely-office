// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// Deep checks of the text editor: encodings, line endings, byte order marks, undo, collaboration.

import { act, fireEvent, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import * as Y from 'yjs';
import { TextEditor, joinedEdit, shiftOffset, textChange, type TextEditorHandle } from '../src/text/text-editor.js';
import { dominantLineEnding, lineAndColumn, readTextFile, textNeedsUnicode, writeTextFile, type TextFile } from '../src/text/text-files.js';

const b = (...values: number[]) => new Uint8Array(values);
const utf8 = (s: string) => new TextEncoder().encode(s);
const roundTrip = (bytes: Uint8Array) => [...writeTextFile(readTextFile(bytes)).bytes];

describe('reading', () => {
  test.each([
    ['empty', b(), { text: '', encoding: 'utf-8', byteOrderMark: false, lineEnding: '\n' }],
    ['only a UTF-8 BOM', b(0xef, 0xbb, 0xbf), { text: '', encoding: 'utf-8', byteOrderMark: true }],
    ['only a UTF-16LE BOM', b(0xff, 0xfe), { text: '', encoding: 'utf-16le', byteOrderMark: true }],
    ['ascii', utf8('hello'), { text: 'hello', encoding: 'utf-8' }],
    ['emoji in UTF-8', utf8('ok 😀'), { text: 'ok 😀', encoding: 'utf-8' }],
    ['latin-1 byte', b(0x61, 0xe0), { text: 'aà', encoding: 'windows-1252' }],
    ['UTF-16LE surrogate pair', b(0xff, 0xfe, 0x3d, 0xd8, 0x00, 0xde), { text: '😀', encoding: 'utf-16le' }],
    ['UTF-16BE text', b(0xfe, 0xff, 0x00, 0xe8, 0x00, 0x0a), { text: 'è\n', encoding: 'utf-16be' }],
  ] as const)('%s', (_n, bytes, expected) => {
    expect(readTextFile(bytes)).toMatchObject(expected);
  });

  test('line ending detection', () => {
    expect(dominantLineEnding('a\r\nb\nc\r\n')).toBe('\r\n');
    expect(dominantLineEnding('a\r\nb\n')).toBe('\n');
    expect(dominantLineEnding('a\rb\rc\r\n')).toBe('\r');
    expect(dominantLineEnding('a\r\n\r\n')).toBe('\r\n');
    expect(readTextFile(utf8('a\rb\r')).text).toBe('a\nb\n');
    expect(readTextFile(utf8('a\rb\r')).lineEnding).toBe('\r');
    expect(readTextFile(utf8('a\r\r\nb')).text).toBe('a\n\nb');
  });

  test('line and column', () => {
    expect(lineAndColumn('', 0)).toEqual({ line: 1, column: 1 });
    expect(lineAndColumn('a\n\nb', 2)).toEqual({ line: 2, column: 1 });
    expect(lineAndColumn('a\n\nb', 3)).toEqual({ line: 3, column: 1 });
  });
});

describe('byte exact round trips', () => {
  test.each([
    ['UTF-8 plain', utf8('caffè\nlatte\n')],
    ['UTF-8 BOM CRLF', b(0xef, 0xbb, 0xbf, ...utf8('uno\r\ndue\r\n'))],
    ['UTF-8 CR only', utf8('a\rb\rc')],
    ['UTF-16LE BOM CRLF', b(0xff, 0xfe, 0x61, 0x00, 0x0d, 0x00, 0x0a, 0x00, 0x62, 0x00)],
    ['UTF-16BE BOM', b(0xfe, 0xff, 0x00, 0x61, 0x00, 0xe8)],
    ['UTF-16LE emoji', b(0xff, 0xfe, 0x3d, 0xd8, 0x00, 0xde)],
    ['Windows-1252 euro and accents', b(0x80, 0x20, 0xe8, 0xe9, 0x0d, 0x0a, 0x9c)],
    ['Windows-1252 every mapped high byte', b(...[0x80, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89, 0x8a, 0x8b, 0x8c, 0x8e, 0x91, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0x9b, 0x9c, 0x9e, 0x9f])],
    ['Windows-1252 Latin-1 range', b(...Array.from({ length: 0x60 }, (_, i) => 0xa0 + i))],
    ['Windows-1252 undefined bytes 0x81 0x8D 0x8F 0x90 0x9D', b(0x61, 0x81, 0x8d, 0x8f, 0x90, 0x9d, 0xe8)],
    ['UTF-8 with a BOM then a zero-width no-break space', b(0xef, 0xbb, 0xbf, 0xef, 0xbb, 0xbf, 0x61)],
    ['UTF-16LE with a BOM then a zero-width no-break space', b(0xff, 0xfe, 0xff, 0xfe, 0x61, 0x00)],
    ['UTF-8 with a zero-width no-break space but no BOM... starts with one', b(0xef, 0xbb, 0xbf, 0x62)],
    ['no final newline', utf8('fine')],
    ['blank lines', utf8('\n\n\n')],
  ])('%s', (_n, bytes) => {
    expect(roundTrip(bytes)).toEqual([...bytes]);
  });

  test('a Windows-1252 file with an undefined byte keeps its encoding on save', () => {
    const file = readTextFile(b(0x61, 0x81, 0xe8));
    expect(file.encoding).toBe('windows-1252');
    expect(textNeedsUnicode(file.text)).toBe(false);
    expect(writeTextFile(file).encoding).toBe('windows-1252');
  });

  test('a UTF-8 file with a BOM saved after adding Unicode keeps the BOM', () => {
    const file = readTextFile(b(0xef, 0xbb, 0xbf, 0x61));
    const out = writeTextFile({ ...file, text: 'a π 😀' });
    expect([...out.bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(new TextDecoder().decode(out.bytes.slice(3))).toBe('a π 😀');
  });

  test('a Windows-1252 file that must become UTF-8 gets no BOM and converts line endings', () => {
    const out = writeTextFile({ text: 'π\nx', encoding: 'windows-1252', byteOrderMark: false, lineEnding: '\r\n' });
    expect(out.encoding).toBe('utf-8');
    expect(new TextDecoder().decode(out.bytes)).toBe('π\r\nx');
  });

  test('an emoji in a Windows-1252 file is saved whole as UTF-8', () => {
    const out = writeTextFile({ text: 'a😀', encoding: 'windows-1252', byteOrderMark: false, lineEnding: '\n' });
    expect(new TextDecoder().decode(out.bytes)).toBe('a😀');
  });

  test('UTF-16BE writes surrogates big-endian', () => {
    expect([...writeTextFile({ text: '😀', encoding: 'utf-16be', byteOrderMark: true, lineEnding: '\n' }).bytes]).toEqual([0xfe, 0xff, 0xd8, 0x3d, 0xde, 0x00]);
  });

  test('a CR file keeps CR after an edit with a new line', () => {
    const file = readTextFile(utf8('a\rb'));
    expect(new TextDecoder().decode(writeTextFile({ ...file, text: 'a\nb\nc' }).bytes)).toBe('a\rb\rc');
  });
});

describe('undo helpers', () => {
  test('typing joins, a pause or new line splits', () => {
    const t = (at: number, inserted: string, time: number) => ({ at, removed: '', inserted, time });
    expect(joinedEdit(t(0, 'a', 0), t(1, 'b', 100))).toMatchObject({ inserted: 'ab' });
    expect(joinedEdit(t(0, 'a', 0), t(1, 'b', 700))).toBeNull();
    expect(joinedEdit(t(0, 'a', 0), t(1, '\n', 100))).toBeNull();
    expect(joinedEdit(t(0, 'a', 0), t(5, 'b', 100))).toBeNull();
  });

  test('backspace and delete runs join', () => {
    const d = (at: number, removed: string, time: number) => ({ at, removed, inserted: '', time });
    expect(joinedEdit(d(5, 'e', 0), d(4, 'd', 50))).toMatchObject({ at: 4, removed: 'de' });
    expect(joinedEdit(d(5, 'e', 0), d(5, 'f', 50))).toMatchObject({ at: 5, removed: 'ef' });
  });

  test('text change finds edits', () => {
    expect(textChange('', 'abc')).toEqual({ at: 0, removed: 0, inserted: 'abc' });
    expect(textChange('abc', '')).toEqual({ at: 0, removed: 3, inserted: '' });
    expect(textChange('abcabc', 'abXabc')).toEqual({ at: 2, removed: 1, inserted: 'X' });
  });

  test('a remote change before, at and after the caret', () => {
    expect(shiftOffset(3, [{ delete: 5 }])).toBe(0);
    expect(shiftOffset(3, [{ retain: 3 }, { delete: 1 }])).toBe(3);
    expect(shiftOffset(3, [{ retain: 1 }, { insert: 'ab' }, { delete: 1 }])).toBe(4);
  });
});

const file: TextFile = { text: 'alpha\nbeta', encoding: 'utf-8', byteOrderMark: true, lineEnding: '\r\n' };

function mount(props: Partial<Parameters<typeof TextEditor>[0]> = {}) {
  const ref = createRef<TextEditorHandle>();
  const onChange = vi.fn();
  render(<TextEditor ref={ref} file={file} onChange={onChange} {...props} />);
  const area = screen.getByLabelText('Text') as HTMLTextAreaElement;
  const type = (value: string) => fireEvent.change(area, { target: { value } });
  const undo = () => fireEvent.keyDown(area, { key: 'z', ctrlKey: true });
  const redo = () => fireEvent.keyDown(area, { key: 'y', ctrlKey: true });
  return { ref, onChange, area, type, undo, redo };
}

describe('TextEditor', () => {
  let now = 1_000_000;
  beforeEach(() => {
    now = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
  });
  afterEach(() => vi.restoreAllMocks());

  test('save keeps BOM and CRLF after edits', () => {
    const { ref, type } = mount();
    type('alpha\nbeta\ngamma');
    const bytes = ref.current!.saveText();
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(new TextDecoder().decode(bytes.slice(3))).toBe('alpha\r\nbeta\r\ngamma');
    expect(ref.current!.getFile()).toMatchObject({ text: 'alpha\nbeta\ngamma', encoding: 'utf-8', byteOrderMark: true, lineEnding: '\r\n' });
  });

  test('typing in a run is one undo step, a pause makes two', () => {
    const { area, type, undo, redo } = mount();
    type('alpha\nbetaX');
    now += 100;
    type('alpha\nbetaXY');
    now += 100;
    type('alpha\nbetaXYZ');
    now += 2000;
    type('alpha\nbetaXYZ!');
    undo();
    expect(area.value).toBe('alpha\nbetaXYZ');
    undo();
    expect(area.value).toBe('alpha\nbeta');
    undo();
    expect(area.value).toBe('alpha\nbeta');
    redo();
    expect(area.value).toBe('alpha\nbetaXYZ');
    redo();
    expect(area.value).toBe('alpha\nbetaXYZ!');
  });

  test('Ctrl+Shift+Z redoes', () => {
    const { area, type, undo } = mount();
    type('x');
    undo();
    fireEvent.keyDown(area, { key: 'Z', ctrlKey: true, shiftKey: true });
    expect(area.value).toBe('x');
  });

  test('a new edit after undo drops the redo', () => {
    const { area, type, undo, redo } = mount();
    type('one');
    now += 1000;
    type('two');
    undo();
    now += 1000;
    type('three');
    redo();
    expect(area.value).toBe('three');
  });

  test('Tab inserts a tab and is undoable; Escape then Tab leaves', () => {
    const { area, undo } = mount();
    area.setSelectionRange(5, 5);
    fireEvent.keyDown(area, { key: 'Tab' });
    expect(area.value).toBe('alpha\t\nbeta');
    undo();
    expect(area.value).toBe('alpha\nbeta');
    fireEvent.keyDown(area, { key: 'Escape' });
    const ev = fireEvent.keyDown(area, { key: 'Tab' });
    expect(ev).toBe(true);
    expect(area.value).toBe('alpha\nbeta');
  });

  test('Tab replaces a selection', () => {
    const { area } = mount();
    area.setSelectionRange(0, 5);
    fireEvent.keyDown(area, { key: 'Tab' });
    expect(area.value).toBe('\t\nbeta');
  });

  test('read-only ignores Tab, undo and changes', () => {
    const { area, ref } = mount({ editable: false });
    fireEvent.keyDown(area, { key: 'Tab' });
    fireEvent.keyDown(area, { key: 'z', ctrlKey: true });
    expect(area.value).toBe('alpha\nbeta');
    expect(area.readOnly).toBe(true);
    expect(new TextDecoder().decode(ref.current!.saveText().slice(3))).toBe('alpha\r\nbeta');
  });

  test('status shows line and column of the caret', () => {
    const { area } = mount();
    area.setSelectionRange(8, 8);
    fireEvent.select(area);
    expect(screen.getByText(/2.*3/)).toBeTruthy();
  });

  test('browser historyUndo goes through the editor history', () => {
    const { area, type } = mount();
    type('zzz');
    const event = new InputEvent('beforeinput', { inputType: 'historyUndo', cancelable: true });
    act(() => {
      area.dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(true);
    expect(area.value).toBe('alpha\nbeta');
  });

  test('history holds at most 500 steps', () => {
    const { area, type, undo } = mount();
    let text = 'alpha\nbeta';
    for (let i = 0; i < 520; i += 1) {
      now += 1000;
      text += String(i % 10);
      type(text);
    }
    for (let i = 0; i < 600; i += 1) undo();
    expect(area.value).toBe(`alpha\nbeta${'01234567890123456789'.slice(0, 20)}`);
  });

  test('Ctrl+S calls the save shortcut', () => {
    const onSaveShortcut = vi.fn();
    const { area } = mount({ onSaveShortcut });
    fireEvent.keyDown(area, { key: 's', ctrlKey: true });
    expect(onSaveShortcut).toHaveBeenCalledTimes(1);
  });
});

describe('TextEditor collaboration', () => {
  function pair() {
    const a = new Y.Doc();
    const c = new Y.Doc();
    a.on('update', (u: Uint8Array, o: unknown) => {
      if (o !== 'remote') Y.applyUpdate(c, u, 'local');
    });
    c.on('update', (u: Uint8Array, o: unknown) => {
      if (o !== 'local') Y.applyUpdate(a, u, 'remote');
    });
    return { a, c };
  }

  test('two editors on one text stay in step', () => {
    const { a, c } = pair();
    a.getText('t').insert(0, 'base');
    const first = render(<TextEditor file={file} collaboration={{ text: a.getText('t') }} />);
    const second = render(<TextEditor file={file} collaboration={{ text: c.getText('t') }} />);
    const [one, two] = [first.container, second.container].map((x) => x.querySelector('textarea')!);
    fireEvent.change(one, { target: { value: 'base one' } });
    expect(two.value).toBe('base one');
    fireEvent.change(two, { target: { value: 'two base one' } });
    expect(one.value).toBe('two base one');
  });

  test('undo in collaboration undoes only own edits', () => {
    const { a, c } = pair();
    a.getText('t').insert(0, 'x');
    render(<TextEditor file={file} collaboration={{ text: a.getText('t') }} />);
    const area = screen.getByLabelText('Text') as HTMLTextAreaElement;
    fireEvent.change(area, { target: { value: 'x mine' } });
    act(() => {
      c.getText('t').insert(0, 'theirs ');
    });
    expect(area.value).toBe('theirs x mine');
    fireEvent.keyDown(area, { key: 'z', ctrlKey: true });
    expect(area.value).toBe('theirs x');
    fireEvent.keyDown(area, { key: 'y', ctrlKey: true });
    expect(area.value).toBe('theirs x mine');
  });

  test('a remote insert before the caret moves the caret', async () => {
    const { a, c } = pair();
    a.getText('t').insert(0, 'hello world');
    render(<TextEditor file={file} collaboration={{ text: a.getText('t') }} />);
    const area = screen.getByLabelText('Text') as HTMLTextAreaElement;
    area.focus();
    area.setSelectionRange(6, 6);
    act(() => {
      c.getText('t').insert(0, '>> ');
    });
    await Promise.resolve();
    expect(area.selectionStart).toBe(9);
  });

  test('save in collaboration writes the shared text with the file encoding', () => {
    const { a } = pair();
    a.getText('t').insert(0, 'r1\nr2');
    const ref = createRef<TextEditorHandle>();
    render(<TextEditor ref={ref} file={{ ...file, encoding: 'utf-16le', byteOrderMark: true }} collaboration={{ text: a.getText('t') }} />);
    expect([...ref.current!.saveText()]).toEqual([0xff, 0xfe, 0x72, 0, 0x31, 0, 0x0d, 0, 0x0a, 0, 0x72, 0, 0x32, 0]);
  });
});
