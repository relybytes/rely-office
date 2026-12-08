// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactElement,
  type Ref,
} from 'react';
import * as Y from 'yjs';
import { ENGLISH_TEXT_EDITOR_LABELS, type TextEditorLabels } from './labels.js';
import { PoweredBy } from '../powered-by.js';
import { isCommand, keepBrowserKeys } from '../keyboard.js';
import { pasteMenuItem, readClipboard, writeClipboardText } from '../menu/clipboard.js';
import { ContextMenu, type ContextMenuItem } from '../menu/context-menu.js';
import { useContextMenu } from '../menu/use-context-menu.js';
import { lineAndColumn, textNeedsUnicode, writeTextFile, type TextFile } from './text-files.js';

/** What a host can ask of a mounted text editor. */
export interface TextEditorHandle {
  /** The file as it is now, its encoding and line ending kept. */
  getFile: () => TextFile;
  /** The bytes a save writes; see `writeTextFile` for when the encoding changes. */
  saveText: () => Uint8Array;
  focus: () => void;
}

/** The shared text a collaborative editor writes into, kept in sync by the host's session. */
export interface TextCollaboration {
  text: Y.Text;
}

export interface TextEditorProps {
  /** The file to open; the editor keeps its own state after that, so key it to open another. */
  file: TextFile;
  /** Called after every change with the text as it is now. */
  onChange?: (text: string) => void;
  /** False shows the text without letting it change. */
  editable?: boolean;
  labels?: Partial<TextEditorLabels>;
  /** Start with long lines wrapped; false scrolls them sideways. */
  wrapLines?: boolean;
  /**
   * Edit a shared text instead of the file's own: the text of `file` is ignored, and what others
   * write appears as they write it.
   */
  collaboration?: TextCollaboration;
  /** False hides the "Powered by RelyBytes S.r.l." line, which needs RelyBytes S.r.l.'s written permission. */
  poweredBy?: boolean;
  className?: string;
  /**
   * Called on Ctrl+S (Cmd+S on a Mac) anywhere in the editor, for the host to save (with
   * `handle.saveText()`). The browser's "Save page as" never opens from the editor.
   */
  onSaveShortcut?: () => void;
}

/** One step of the undo history of a text edited alone: what was replaced, where, and by what. */
export interface TextEdit {
  at: number;
  removed: string;
  inserted: string;
  /** When it was made, for typing within `TEXT_UNDO_GROUP_MS` to join the step before. */
  time: number;
}

/** The most steps a text edited alone can undo. */
export const MAX_TEXT_UNDO_STEPS = 500;
/** Typing (or deleting) without a pause longer than this is one undo step. */
export const TEXT_UNDO_GROUP_MS = 500;

/**
 * The step `edit` makes of the last one of the history: the two joined when both are typing, or
 * both deleting, in one run without a pause, a new line or a selection; otherwise null.
 */
export function joinedEdit(last: TextEdit | undefined, edit: TextEdit): TextEdit | null {
  if (!last || edit.time - last.time > TEXT_UNDO_GROUP_MS) return null;
  const typing = (step: TextEdit) => step.removed === '' && step.inserted.length > 0 && !step.inserted.includes('\n');
  const deleting = (step: TextEdit) => step.inserted === '' && step.removed.length > 0 && !step.removed.includes('\n');
  if (typing(last) && typing(edit) && edit.at === last.at + last.inserted.length) {
    return { ...last, inserted: last.inserted + edit.inserted, time: edit.time };
  }
  if (deleting(last) && deleting(edit)) {
    // Backspace runs to the left, Delete stays where it is.
    if (edit.at + edit.removed.length === last.at) return { ...last, at: edit.at, removed: edit.removed + last.removed, time: edit.time };
    if (edit.at === last.at) return { ...last, removed: last.removed + edit.removed, time: edit.time };
  }
  return null;
}

/** Where a change between two texts is: the prefix and the suffix they share, and what replaced the rest. */
export function textChange(before: string, after: string): { at: number; removed: number; inserted: string } {
  const shortest = Math.min(before.length, after.length);
  let prefix = 0;
  while (prefix < shortest && before.charCodeAt(prefix) === after.charCodeAt(prefix)) prefix += 1;
  let suffix = 0;
  while (
    suffix < shortest - prefix &&
    before.charCodeAt(before.length - 1 - suffix) === after.charCodeAt(after.length - 1 - suffix)
  ) {
    suffix += 1;
  }
  return {
    at: prefix,
    removed: before.length - prefix - suffix,
    inserted: after.slice(prefix, after.length - suffix),
  };
}

type Delta = { insert?: string | object; delete?: number; retain?: number }[];

/** An offset moved through a remote change, so a caret stays on the text it was beside. */
export function shiftOffset(offset: number, delta: Delta): number {
  let position = 0;
  let shifted = offset;
  for (const step of delta) {
    if (position > offset) break;
    if (step.retain !== undefined) {
      position += step.retain;
    } else if (step.insert !== undefined) {
      shifted += typeof step.insert === 'string' ? step.insert.length : 1;
    } else if (step.delete !== undefined) {
      if (position < offset) shifted -= Math.min(step.delete, offset - position);
      position += step.delete;
    }
  }
  return Math.max(0, shifted);
}

/**
 * A plain text file in a monospaced editor: the encoding, byte order mark and line ending of the
 * file are kept on save, and the status line says where the caret is.
 */
export const TextEditor = forwardRef(function TextEditor(
  {
    file,
    onChange,
    editable = true,
    labels,
    wrapLines = true,
    collaboration,
    poweredBy = true,
    className,
    onSaveShortcut,
  }: TextEditorProps,
  ref: Ref<TextEditorHandle>,
): ReactElement {
  const words = useMemo(() => ({ ...ENGLISH_TEXT_EDITOR_LABELS, ...labels }), [labels]);
  const area = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(() => collaboration?.text.toString() ?? file.text);
  const textRef = useRef(text);
  const [caret, setCaret] = useState(0);
  const [wrap, setWrap] = useState(wrapLines);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const origin = useMemo(() => ({}), []);
  // A text edited alone keeps its own history: the browser's is lost as soon as the text is set
  // from code (a Tab, an undo). A shared text uses a Yjs undo manager over this client's edits.
  const undone = useRef<TextEdit[]>([]);
  const redone = useRef<TextEdit[]>([]);
  const sharedText = collaboration?.text;
  // Made and destroyed by the same effect, so a remount (React StrictMode) gets a live one.
  const [undoManager, setUndoManager] = useState<Y.UndoManager | null>(null);
  useEffect(() => {
    if (!sharedText) {
      setUndoManager(null);
      return;
    }
    const manager = new Y.UndoManager(sharedText, { trackedOrigins: new Set([origin]), captureTimeout: TEXT_UNDO_GROUP_MS });
    setUndoManager(manager);
    return () => manager.destroy();
  }, [sharedText, origin]);
  // The selection a remote edit shifted, put back once React has drawn the new text: setting the
  // value of a text area moves its caret to the end.
  const remoteSelection = useRef<{ start: number; end: number } | null>(null);
  // Escape lets the next Tab leave the editor instead of writing a tab, so the keyboard is never trapped.
  const tabLeaves = useRef(false);

  const show = useCallback((next: string) => {
    textRef.current = next;
    setText(next);
    onChangeRef.current?.(next);
  }, []);

  useEffect(() => {
    if (!collaboration) return;
    const shared = collaboration.text;
    show(shared.toString());
    const observe = (event: Y.YTextEvent) => {
      if (event.transaction.origin === origin) return;
      const element = area.current;
      if (element && globalThis.document?.activeElement === element) {
        // Edits that arrive before a render shift the selection already waiting to be put back.
        const base = remoteSelection.current ?? { start: element.selectionStart, end: element.selectionEnd };
        remoteSelection.current = { start: shiftOffset(base.start, event.delta as Delta), end: shiftOffset(base.end, event.delta as Delta) };
      }
      show(shared.toString());
    };
    shared.observe(observe);
    return () => shared.unobserve(observe);
  }, [collaboration, origin, show]);

  useLayoutEffect(() => {
    const selection = remoteSelection.current;
    const element = area.current;
    if (!selection || !element) return;
    remoteSelection.current = null;
    element.setSelectionRange(selection.start, selection.end);
  }, [text]);

  const write = (next: string) => {
    const before = textRef.current;
    if (before === next) return;
    const change = textChange(before, next);
    if (collaboration) {
      const shared = collaboration.text;
      shared.doc?.transact(() => {
        if (change.removed > 0) shared.delete(change.at, change.removed);
        if (change.inserted.length > 0) shared.insert(change.at, change.inserted);
      }, origin);
    } else {
      const removed = before.slice(change.at, change.at + change.removed);
      const edit: TextEdit = { at: change.at, removed, inserted: change.inserted, time: Date.now() };
      const joined = joinedEdit(undone.current[undone.current.length - 1], edit);
      if (joined) undone.current[undone.current.length - 1] = joined;
      else undone.current = [...undone.current.slice(-(MAX_TEXT_UNDO_STEPS - 1)), edit];
      redone.current = [];
    }
    show(next);
  };

  /** Put the caret (or a selection) at `start`..`end` once the text is drawn. */
  const placeCaret = (start: number, end = start) => {
    const element = area.current;
    if (!element) return;
    queueMicrotask(() => {
      element.setSelectionRange(start, end);
      setCaret(start);
    });
  };

  /** Undo or redo one step; false when there is none. */
  const travel = (direction: 'undo' | 'redo'): boolean => {
    if (!editable) return false;
    if (undoManager) {
      const stack = direction === 'undo' ? undoManager.undoStack : undoManager.redoStack;
      if (stack.length === 0) return false;
      if (direction === 'undo') undoManager.undo();
      else undoManager.redo();
      return true;
    }
    const from = direction === 'undo' ? undone : redone;
    const to = direction === 'undo' ? redone : undone;
    const step = from.current[from.current.length - 1];
    if (!step) return false;
    from.current = from.current.slice(0, -1);
    // A step undone and done again never joins the typing that follows.
    to.current = [...to.current, { ...step, time: 0 }];
    const current = textRef.current;
    const [gone, back] = direction === 'undo' ? [step.inserted, step.removed] : [step.removed, step.inserted];
    show(`${current.slice(0, step.at)}${back}${current.slice(step.at + gone.length)}`);
    // An undo chooses what it puts back, as editors do; otherwise the caret goes after the change.
    if (direction === 'undo' && back.length > 0) placeCaret(step.at, step.at + back.length);
    else placeCaret(step.at + back.length);
    return true;
  };
  const travelRef = useRef(travel);
  travelRef.current = travel;

  // Undo and redo from the browser's own menus come as input events.
  useEffect(() => {
    const element = area.current;
    if (!element) return;
    const listener = (event: InputEvent) => {
      if (event.inputType !== 'historyUndo' && event.inputType !== 'historyRedo') return;
      event.preventDefault();
      travelRef.current(event.inputType === 'historyUndo' ? 'undo' : 'redo');
    };
    element.addEventListener('beforeinput', listener);
    return () => element.removeEventListener('beforeinput', listener);
  }, []);

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    const key = event.key.toLowerCase();
    if (isCommand(event) && !event.altKey && (key === 'z' || key === 'y')) {
      // Always this editor's: the browser's history knows neither the tabs nor the others' changes.
      event.preventDefault();
      travel(key === 'y' || event.shiftKey ? 'redo' : 'undo');
      return;
    }
    if (event.key === 'Escape') {
      tabLeaves.current = true;
      return;
    }
    // Shift pressed on its way to Shift+Tab keeps the way out open.
    if (['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) return;
    const leaving = tabLeaves.current;
    tabLeaves.current = false;
    if (event.key !== 'Tab' || !editable || leaving || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    const element = event.currentTarget;
    const start = element.selectionStart;
    const end = element.selectionEnd;
    write(`${textRef.current.slice(0, start)}\t${textRef.current.slice(end)}`);
    placeCaret(start + 1);
  };

  useImperativeHandle(
    ref,
    () => ({
      getFile: () => ({ ...file, text: textRef.current }),
      saveText: () => writeTextFile({ ...file, text: textRef.current }).bytes,
      focus: () => area.current?.focus(),
    }),
    [file],
  );

  /** The text chosen in the area, and where. */
  const chosen = () => {
    const element = area.current;
    const start = element?.selectionStart ?? 0;
    const end = element?.selectionEnd ?? start;
    return { start, end, text: textRef.current.slice(start, end) };
  };
  /** Put `inserted` in place of the text chosen, as one step of this editor's undo. */
  const replaceChosen = (inserted: string) => {
    const { start, end } = chosen();
    write(`${textRef.current.slice(0, start)}${inserted}${textRef.current.slice(end)}`);
    placeCaret(start + inserted.length);
    area.current?.focus();
  };
  const contextMenu = useContextMenu({
    ref: area,
    // The browser's own menu stays one Ctrl or Shift away.
    textSurface: true,
    keyboardAnchor: () => {
      const box = area.current?.getBoundingClientRect();
      return box ? { x: box.left + 16, y: box.top + 16 } : null;
    },
  });
  const menuItems = (): ContextMenuItem[] => {
    const selection = chosen();
    const copy: ContextMenuItem = {
      id: 'copy',
      label: words.copy,
      shortcut: 'Ctrl+C',
      disabled: selection.text === '',
      run: () => void writeClipboardText(chosen().text),
    };
    const selectAll: ContextMenuItem = { id: 'selectAll', label: words.selectAll, shortcut: 'Ctrl+A', run: () => area.current?.select() };
    if (!editable) return [copy, selectAll];
    return [
      {
        id: 'cut',
        label: words.cut,
        shortcut: 'Ctrl+X',
        disabled: selection.text === '',
        run: () => {
          writeClipboardText(chosen().text);
          replaceChosen('');
        },
      },
      copy,
      pasteMenuItem(words, {
        internal: false,
        run: () =>
          void readClipboard().then((read) => {
            if (read) replaceChosen(read.text);
          }),
      }),
      selectAll,
    ];
  };

  const position = lineAndColumn(text, caret);
  const lossy = file.encoding === 'windows-1252' && textNeedsUnicode(text);
  const track = () => setCaret(area.current?.selectionStart ?? 0);

  return (
    <div className={['rely-text-editor', className].filter(Boolean).join(' ')} onKeyDown={(event) => keepBrowserKeys(event, onSaveShortcut)}>
      {editable ? (
        <div className="rely-toolbar" role="toolbar" aria-label={words.toolbar}>
          <label className="rely-tool-check">
            <input type="checkbox" checked={wrap} onChange={(event) => setWrap(event.target.checked)} />
            {words.wrapLines}
          </label>
        </div>
      ) : null}
      <textarea
        ref={area}
        className="rely-text-area"
        aria-label={words.text}
        value={text}
        readOnly={!editable}
        spellCheck={false}
        wrap={wrap ? 'soft' : 'off'}
        onChange={(event) => {
          write(event.target.value);
          track();
        }}
        onSelect={track}
        onKeyUp={track}
        onClick={track}
        {...contextMenu.handlers}
        onKeyDown={(event) => {
          contextMenu.handlers.onKeyDown(event);
          if (!event.defaultPrevented) onKeyDown(event);
        }}
      />
      <div className="rely-text-status" aria-live="polite">
        <span>{words.position(position.line, position.column)}</span>
        <span>{words.encoding(file.encoding)}</span>
        <span>{words.lineEnding(file.lineEnding)}</span>
        {lossy ? <span className="rely-text-warning">{words.savedAsUnicode}</span> : null}
      </div>
      {contextMenu.menu ? (
        <ContextMenu label={words.contextMenu} items={menuItems()} x={contextMenu.menu.x} y={contextMenu.menu.y} onClose={contextMenu.close} />
      ) : null}
      {poweredBy ? <PoweredBy /> : null}
    </div>
  );
});
