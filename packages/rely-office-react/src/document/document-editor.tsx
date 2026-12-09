// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

import { getSchema, type AnyExtension, type Editor, type JSONContent } from '@tiptap/core';
import { EditorContent, useEditor } from '@tiptap/react';
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement,
  type Ref,
} from 'react';
import type * as Y from 'yjs';
import { SharedDocumentAside } from '../collab/document-collab.js';
import type { Block, Comment, DocumentTree, Inline, MediaItem, Note } from '../model.js';
import { saveDocument } from './document-files.js';
import {
  DocumentPanelRail,
  DocumentSidePanel,
  PageBand,
  documentAsideCounts,
  type DocumentPanelTab,
} from './document-side-panel.js';
import { DocumentToolbar } from './document-toolbar.js';
import { PoweredBy } from '../powered-by.js';
import type { DocumentAside, EditorDocument } from './editor-document.js';
import { editorToDocumentTree } from './editor-to-tree.js';
import { TRAILING_PARAGRAPH, createRelyDocumentExtensions } from './extensions.js';
import { fitContentToSchema, type DocumentFeatures } from './features.js';
import type { ExternalImageResolveOptions, ExternalImages } from './external-images.js';
import { ENGLISH_DOCUMENT_EDITOR_LABELS, type DocumentEditorLabels } from './labels.js';
import { mediaDataUrl, sniffImageType } from './media.js';
import { PASTED_IMAGE_TYPES, type AdoptedImage, type PastedImage } from './pasted-images.js';
import { DEFAULT_PAGINATION, type PaginationOptions } from './pagination.js';
import { TRACK_SKIP } from './track-changes.js';
import { contentReferences, type ContentReferences } from './references.js';
import { fontStack, loadDocumentFonts, usedFamilies } from './fonts.js';
import { isCommand, keepBrowserKeys } from '../keyboard.js';
import { ContextMenu } from '../menu/context-menu.js';
import { useContextMenu } from '../menu/use-context-menu.js';
import { AltTextDialog, documentMenuItems, selectAtPoint } from './document-menu.js';

/** Twentieths of a point as CSS pixels. */
const TWIPS_PER_PIXEL = 15;

/** The width of the panel beside the page and of the rail of buttons that opens it, in pixels. */
const PANEL_WIDTH = 320;
const RAIL_WIDTH = 48;
/** The canvas around the page: its padding on both sides and the gap before the panel. */
const CANVAS_GUTTER = 48;

/** The width of an element, followed as it changes; 0 until it is measured. */
function useWidth(element: HTMLElement | null): number {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!element) return;
    const measure = () => setWidth(element.getBoundingClientRect().width);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return width;
}

/**
 * The text of header or footer blocks, a line per paragraph, for the page view to draw; with
 * `page`, the page number and the page count they show are those of that page.
 */
export function blocksText(blocks: Block[], page?: { page: number; pages: number }): string {
  const text = (part: Inline): string => {
    if (part.type === 'hardBreak') return ' ';
    if (part.type !== 'text') return '';
    if (page && part.field === 'page') return String(page.page);
    if (page && part.field === 'pages') return String(page.pages);
    return part.text;
  };
  const inline = (block: Block): string => {
    switch (block.type) {
      case 'paragraph':
      case 'heading':
      case 'listItem':
        return block.content.map(text).join('');
      case 'blockquote':
        return block.blocks.map(inline).join(' ');
      case 'table':
        return block.rows.map((row) => row.cells.map((cell) => cell.blocks.map(inline).join(' ')).join('  ')).join(' ');
      case 'codeBlock':
        return block.text;
      default:
        return '';
    }
  };
  return blocks.map(inline).filter((line) => line.trim().length > 0).join('  ');
}

/** Whether a header or a footer shows the page number or the page count itself. */
function hasPageField(blocks: Block[]): boolean {
  return blocks.some((block) => {
    switch (block.type) {
      case 'paragraph':
      case 'heading':
      case 'listItem':
        return block.content.some((part) => part.type === 'text' && part.field !== undefined);
      case 'blockquote':
        return hasPageField(block.blocks);
      case 'table':
        return block.rows.some((row) => row.cells.some((cell) => hasPageField(cell.blocks)));
      default:
        return false;
    }
  });
}

/** What a host can ask of a mounted document editor. */
export interface DocumentEditorHandle {
  /** The document as it is now, the images inserted since it opened included. */
  getDocument: () => EditorDocument;
  /** The document as a tree, for `writeDocx` or for the host's own storage. */
  getTree: () => DocumentTree;
  /** The document as a docx; needs `initDocuments` to have loaded the module. */
  saveDocx: () => Uint8Array;
  /** The TipTap editor, for commands the toolbar does not offer. */
  editor: Editor | null;
}

/** A document edited together: what binds the editor to a collaboration session. */
export interface DocumentCollaboration {
  /** The session's shared document; its fragment `content` holds the text. */
  doc: Y.Doc;
  /** From `documentCollaborationExtensions` of `@relybytes/rely-office-react/collab-editor`. */
  extensions: AnyExtension[];
  /** The slot of the session's welcome, so the comments and images it adds keep their own indexes. */
  slot: number;
  /** Put `document` into the shared document when it is empty: the welcome said this client seeds. */
  seed: boolean;
  /** Called once this client put the document in. */
  onSeeded?: () => void;
}

export interface DocumentEditorProps {
  /** The document to open; the editor keeps its own state after that, so key it to open another. */
  document: EditorDocument;
  /**
   * What the editor offers: `full` (the default) is everything a docx holds; `markdown` only what
   * Markdown and a Drive "Documento" body hold (see `DocumentFeatures`). In `markdown` the
   * toolbar, the context menu and the shortcuts offer nothing else, the side panel and the page
   * view are off, and the schema has no node or mark for the rest, so pasted content and a
   * document opened from a docx lose it (its text stays). Read once, when the editor is made.
   */
  features?: DocumentFeatures;
  /** Called after every change with the document as it is now. */
  onChange?: (document: EditorDocument) => void;
  /** False shows the document without letting it change. */
  editable?: boolean;
  /** False hides the toolbar, for a host that draws its own over `handle.editor`. */
  toolbar?: boolean;
  /** The words of the toolbar, in the host's language; English by default. */
  labels?: Partial<DocumentEditorLabels>;
  /**
   * The bytes of an image the user chose, or null to refuse it; by default the file's bytes.
   * A host checks the size or uploads the file here.
   */
  onImageFile?: (file: File) => Promise<Uint8Array | null>;
  /**
   * The `src` an inserted image is shown with; by default a `data:` URL of its bytes. It must
   * give the same string for the same item every time (cache an object URL, do not make a new
   * one per call): a pasted image is taken as the document's own only when its source equals it.
   */
  imageSource?: (item: MediaItem) => string;
  /**
   * Images the host keeps outside the document. An image node with a `ref` and no `media` is
   * drawn from `resolve(ref)`, with a placeholder while it runs and when it gives nothing; an
   * address that fails to load is asked for once more with `refresh: true`. With `upload`, an
   * image file chosen, pasted or dropped, and an image fetched from pasted HTML, is handed to it
   * and inserted as `{ ref }` with no bytes (nothing is inserted when it gives null), instead of
   * going through `onImageFile` into `document.media`. `editorToDocumentTree` (so `getTree` and
   * `saveDocx`) writes such an image as its alternative text: the bytes are the host's.
   */
  externalImages?: ExternalImages;
  /** The host's extensions, added after the ones the tree needs. */
  extensions?: AnyExtension[];
  /** Who writes the comments and replies added here; `labels.you` by default. */
  author?: { name: string; initials?: string };
  /**
   * False hides the panel of comments, notes and headers, its rail of buttons and the header and
   * footer edited on the page, for a host that edits them itself.
   */
  sidePanel?: boolean;
  /** Open in the page view, the text on pages of the document's size with their headers. */
  pageView?: boolean;
  /** Open recording tracked changes. */
  trackChanges?: boolean;
  /**
   * Edit a shared document instead of `document`: the text, comments, notes and images are the
   * session's, and `document` only seeds an empty one. Undo takes back this client's changes.
   */
  collaboration?: DocumentCollaboration;
  /** False hides the "Powered by RelyBytes S.r.l." line, which needs RelyBytes S.r.l.'s written permission. */
  poweredBy?: boolean;
  className?: string;
  /**
   * Called on Ctrl+S (Cmd+S on a Mac) anywhere in the editor, for the host to save. The browser's
   * "Save page as" never opens from the editor, with or without this callback.
   */
  onSaveShortcut?: () => void;
}

/** The image files of a paste or a drop that comes without HTML: a screenshot, a file copied in the system's file manager. */
export function imageFilesOf(data: DataTransfer | null): File[] {
  if (!data) return [];
  const files = [...(data.files ?? [])].filter((file) => PASTED_IMAGE_TYPES.includes(file.type));
  if (files.length === 0) return [];
  // An image copied from a page or an office application comes with its HTML, which says where it goes.
  const html = [...(data.types ?? [])].includes('text/html') ? data.getData('text/html') : '';
  return html.trim().length > 0 ? [] : files;
}

/** The bytes of a chosen file; FileReader where `Blob.arrayBuffer` is missing (Safari before 14). */
function readImageFile(file: File): Promise<Uint8Array | null> {
  if (typeof file.arrayBuffer === 'function') {
    return file.arrayBuffer().then((buffer) => new Uint8Array(buffer));
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(file);
  });
}

/**
 * A rich-text editor over the document tree: every block, mark and inline of a docx, doc, odt,
 * Markdown file or HTML page has a place in it, and what it does not show as text (notes,
 * comments, page, headers, sections, objects) is written back as it came in.
 */
export const DocumentEditor = forwardRef(function DocumentEditor(
  {
    document,
    features = 'full',
    onChange,
    editable = true,
    toolbar = true,
    labels,
    onImageFile = readImageFile,
    imageSource = mediaDataUrl,
    externalImages,
    extensions,
    author,
    sidePanel: sidePanelWanted = true,
    pageView: initialPageView = false,
    trackChanges: initialTrackChanges = false,
    collaboration,
    poweredBy = true,
    className,
    onSaveShortcut,
  }: DocumentEditorProps,
  ref: Ref<DocumentEditorHandle>,
): ReactElement {
  const full = features === 'full';
  // The Markdown profile has no comments, notes, headers or pages to show beside the text.
  const sidePanel = sidePanelWanted && full;
  const words = useMemo(() => ({ ...ENGLISH_DOCUMENT_EDITOR_LABELS, ...labels }), [labels]);
  const sharedDoc = collaboration?.doc;
  const slot = collaboration?.slot ?? 0;
  const shared = useMemo(() => (sharedDoc ? new SharedDocumentAside(sharedDoc, slot) : null), [sharedDoc, slot]);
  const sharedFilled = shared !== null && !shared.isEmpty();
  const media = useRef<MediaItem[]>(sharedFilled ? shared.readMedia() : [...document.media]);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const writer = author ?? { name: words.you };
  const writerName = useRef(writer.name);
  writerName.current = writer.name;
  const collaborationExtensions = collaboration?.extensions;
  // The host's object may change on every render; the extensions read it through this ref.
  const externalRef = useRef(externalImages);
  externalRef.current = externalImages;
  const hasExternal = externalImages !== undefined;
  const externalProxy = useMemo<ExternalImages | undefined>(
    () =>
      hasExternal
        ? {
            resolve: (ref: string, options: ExternalImageResolveOptions) =>
              externalRef.current ? externalRef.current.resolve(ref, options) : Promise.resolve(null),
            get labels() {
              return externalRef.current?.labels;
            },
          }
        : undefined,
    [hasExternal],
  );
  const adoptPastedRef = useRef<(image: PastedImage) => Promise<AdoptedImage | null>>(() => Promise.resolve(null));
  const knownMediaRef = useRef<(index: number, src: string) => boolean>(() => false);
  const allExtensions = useMemo(
    () =>
      createRelyDocumentExtensions({
        extensions: [...(extensions ?? []), ...(collaborationExtensions ?? [])],
        author: () => writerName.current,
        history: collaborationExtensions === undefined,
        features,
        ...(externalProxy ? { externalImages: externalProxy } : {}),
        pastedImages: {
          adopt: (image) => adoptPastedRef.current(image),
          isKnownMedia: (index, src) => knownMediaRef.current(index, src),
        },
      }),
    [extensions, collaborationExtensions, features, externalProxy],
  );
  // Content made for the full editor (a docx, a host's JSON) loses what the profile has no type
  // for, instead of TipTap replacing content it cannot read with an empty document.
  const fitContent = useCallback(
    (content: JSONContent): JSONContent => (full ? content : fitContentToSchema(content, getSchema(allExtensions))),
    [full, allExtensions],
  );
  const [aside, setAsideState] = useState<DocumentAside>(() =>
    sharedFilled ? shared.readAside(document.aside) : document.aside,
  );
  const asideRef = useRef(aside);
  const [references, setReferences] = useState<ContentReferences>(() => contentReferences(document.content));
  const [focusComment, setFocusComment] = useState<number | null>(null);
  const [pageViewState, setPageView] = useState(initialPageView);
  const [trackChangesState, setTrackChanges] = useState(initialTrackChanges);
  const pageView = full && pageViewState;
  const trackChanges = full && trackChangesState;
  const [findRequest, setFindRequest] = useState(0);
  const [pages, setPages] = useState(1);
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const [panelTab, setPanelTab] = useState<DocumentPanelTab | null>(null);
  const [linkRequest, setLinkRequest] = useState(0);
  const [altText, setAltText] = useState<{ x: number; y: number; alt: string; at: number } | null>(null);
  const surface = useRef<HTMLDivElement>(null);
  const panelChosen = useRef(false);

  const current = useCallback(
    (editor: Editor): EditorDocument => ({
      content: editor.getJSON(),
      media: media.current,
      aside: asideRef.current,
    }),
    [],
  );

  // Image files pasted or dropped: inserted as the document's own images, each in one undo step.
  const insertFilesRef = useRef<(files: File[], at?: number) => void>(() => undefined);
  const editor = useEditor({
    extensions: allExtensions,
    content: collaboration ? undefined : fitContent(document.content),
    editable,
    immediatelyRender: false,
    editorProps: {
      attributes: { class: 'rely-document-content' },
      handlePaste: (view, event) => {
        if (!view.editable) return false;
        const files = imageFilesOf(event.clipboardData);
        if (files.length === 0) return false;
        event.preventDefault();
        insertFilesRef.current(files);
        return true;
      },
      handleDrop: (view, event, _slice, moved) => {
        if (moved || !view.editable) return false;
        const files = imageFilesOf(event.dataTransfer);
        if (files.length === 0) return false;
        event.preventDefault();
        insertFilesRef.current(files, view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos);
        return true;
      },
    },
    onUpdate: ({ editor: updated, transaction, appendedTransactions }) => {
      // Only the line the editor keeps after a last list or table: not a change of the document.
      const ownLineOnly =
        !transaction.docChanged &&
        appendedTransactions.every((appended) => !appended.docChanged || appended.getMeta(TRAILING_PARAGRAPH));
      if (ownLineOnly) return;
      const now = current(updated);
      setReferences(contentReferences(now.content));
      onChangeRef.current?.(now);
    },
  });

  const asideFonts = aside.fonts;
  const asideFontFiles = aside.fontFiles;
  useEffect(() => {
    if (!asideFonts?.length || !asideFontFiles?.length) return;
    let release: (() => void) | null = null;
    let cancelled = false;
    void loadDocumentFonts(asideFonts, asideFontFiles).then((loaded) => {
      if (cancelled) loaded.release();
      else release = loaded.release;
    });
    return () => {
      cancelled = true;
      release?.();
    };
  }, [asideFonts, asideFontFiles]);
  const documentFamilies = useMemo(
    () => [...(asideFonts ?? []).map((font) => font.name), ...usedFamilies(editor?.getJSON() ?? document.content)],
    // The families in the text are read when the list of the file changes or the editor opens.
    [asideFonts, editor, document.content],
  );

  const page = aside.page;
  const margins = {
    top: page.marginsTwips[0] / TWIPS_PER_PIXEL,
    right: page.marginsTwips[1] / TWIPS_PER_PIXEL,
    bottom: page.marginsTwips[2] / TWIPS_PER_PIXEL,
    left: page.marginsTwips[3] / TWIPS_PER_PIXEL,
  };
  const pageHeight = page.heightTwips / TWIPS_PER_PIXEL;
  const pageWidth = page.widthTwips / TWIPS_PER_PIXEL;
  const width = useWidth(root);
  // The panel sits beside the page only when both fit at full width; otherwise it opens over the
  // canvas, so the page never narrows and its lines break where the file's do.
  const docked = width >= pageWidth + CANVAS_GUTTER + PANEL_WIDTH + RAIL_WIDTH;
  const counts = documentAsideCounts(aside, references, focusComment);
  const openPanel = useCallback((tab: DocumentPanelTab | null) => {
    panelChosen.current = true;
    setPanelTab(tab);
  }, []);
  // A document that comes with comments or notes shows them, when that hides nothing of the page.
  const hasAside = counts.comments > 0 || counts.notes > 0;
  const firstTab: DocumentPanelTab = counts.comments > 0 ? 'comments' : 'notes';
  useEffect(() => {
    if (!sidePanel || panelChosen.current || !docked || !hasAside) return;
    panelChosen.current = true;
    setPanelTab(firstTab);
  }, [sidePanel, docked, hasAside, firstTab]);
  const headerBlocks = aside.headersFooters.header;
  const footerBlocks = aside.headersFooters.footer;
  const header = useCallback((page: number, count: number) => blocksText(headerBlocks, { page, pages: count }), [headerBlocks]);
  const footer = useCallback((page: number, count: number) => blocksText(footerBlocks, { page, pages: count }), [footerBlocks]);
  const showsPageNumber = useMemo(() => hasPageField([...headerBlocks, ...footerBlocks]), [headerBlocks, footerBlocks]);

  useEffect(() => {
    if (!editor) return;
    const storage = (editor.storage as unknown as Record<string, { options: PaginationOptions; pages: number } | undefined>).relyPagination;
    // The Markdown profile has no pages.
    if (!storage) return;
    storage.options = {
      ...DEFAULT_PAGINATION,
      enabled: pageView,
      contentHeight: Math.max(48, pageHeight - margins.top - margins.bottom),
      marginTop: margins.top,
      marginBottom: margins.bottom,
      header,
      footer,
      pageLabel: showsPageNumber ? null : words.pageNumber,
    };
    editor.view.dispatch(editor.state.tr.setMeta('relyTrackSkip', true).setMeta('addToHistory', false));
    const update = () => setPages(storage.pages);
    editor.on('transaction', update);
    return () => {
      editor.off('transaction', update);
    };
  }, [editor, pageView, pageHeight, margins.top, margins.bottom, header, footer, showsPageNumber, words.pageNumber]);

  useEffect(() => {
    if (editor && full) editor.commands.setTrackChanges(trackChanges);
  }, [editor, trackChanges, full]);

  const setAside = useCallback(
    (next: DocumentAside) => {
      const written = shared ? shared.writeAside(asideRef.current, next) : next;
      asideRef.current = written;
      setAsideState(written);
      if (editor) onChangeRef.current?.(current(editor));
    },
    [editor, current, shared],
  );

  useEffect(() => {
    if (!shared) return;
    const read = () => {
      const next = shared.readAside(asideRef.current);
      asideRef.current = next;
      setAsideState(next);
      media.current = shared.readMedia();
    };
    // A seed that lands between the first render and this subscription fires
    // no event here, so what the shared document holds now is read at once.
    if (!shared.isEmpty()) read();
    return shared.observe(() => {
      read();
      if (editor) onChangeRef.current?.(current(editor));
    });
  }, [shared, editor, current]);

  const seedRequested = collaboration?.seed ?? false;
  const onSeededRef = useRef(collaboration?.onSeeded);
  onSeededRef.current = collaboration?.onSeeded;
  const seedSource = useRef(document);
  const seededRef = useRef(false);
  useEffect(() => {
    if (!editor || !shared || !seedRequested || seededRef.current) return;
    seededRef.current = true;
    const source = seedSource.current;
    if (shared.isEmpty()) {
      shared.seed(source);
      editor
        .chain()
        .command(({ tr }) => {
          // The seed is the document as it came, never a change to undo or to track.
          tr.setMeta('addToHistory', false).setMeta(TRACK_SKIP, true);
          return true;
        })
        .setContent(fitContent(source.content))
        .run();
      const seeded = shared.readAside(source.aside);
      asideRef.current = seeded;
      setAsideState(seeded);
      media.current = shared.readMedia();
    }
    onSeededRef.current?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the seed is made once, with the editor's profile
  }, [editor, shared, seedRequested]);

  const addComment = useCallback(() => {
    if (!editor || editor.state.selection.empty) return;
    const comments = asideRef.current.comments ?? [];
    const index = shared ? shared.allocate('comment', comments.length) : comments.length;
    const next: Comment[] = [...comments];
    while (next.length < index) next.push({ author: '', date: '', blocks: [], resolved: true });
    next[index] = {
      author: writer.name,
      ...(writer.initials ? { initials: writer.initials } : {}),
      date: new Date().toISOString(),
      blocks: [{ type: 'paragraph', content: [] }],
      resolved: false,
    };
    setAside({ ...asideRef.current, comments: next });
    setFocusComment(index);
    openPanel('comments');
    editor.chain().focus().setMark('comment', { comment: index }).run();
  }, [editor, setAside, writer.name, writer.initials, shared, openPanel]);

  const insertFootnote = useCallback(() => {
    if (!editor) return;
    const notes = asideRef.current.notes;
    const index = shared ? shared.allocate('note', notes.length) : notes.length;
    const next: Note[] = [...notes];
    while (next.length < index) next.push({ kind: 'footnote', blocks: [] });
    next[index] = { kind: 'footnote', blocks: [{ type: 'paragraph', content: [] }] };
    setAside({ ...asideRef.current, notes: next });
    openPanel('notes');
    editor.chain().focus().insertNoteReference(index).run();
  }, [editor, setAside, shared, openPanel]);

  const insertImage = useCallback(
    async (file: File, at?: number) => {
      if (!editor) return;
      const upload = externalRef.current?.upload;
      if (upload) {
        // The host keeps the image: only its `ref` goes into the document.
        const ref = await upload.call(externalRef.current, file);
        if (typeof ref !== 'string' || ref.trim().length === 0 || editor.isDestroyed) return;
        const image = { type: 'image', attrs: { src: null, alt: file.name, media: null, ref } };
        const chain = editor.chain().focus();
        if (at !== undefined) chain.insertContentAt(Math.min(at, editor.state.doc.content.size), image).run();
        else chain.insertContent(image).run();
        return;
      }
      const bytes = await onImageFile(file);
      if (bytes === null || editor.isDestroyed) return;
      const next = media.current.reduce((highest, item) => Math.max(highest, item.index + 1), 0);
      const index = shared ? shared.allocate('media', next) : next;
      const item: MediaItem = { index, contentType: sniffImageType(bytes), bytes };
      media.current = [...media.current, item];
      shared?.addMedia(item);
      const image = { type: 'image', attrs: { src: imageSource(item), alt: file.name, media: index } };
      const chain = editor.chain().focus();
      if (at !== undefined) chain.insertContentAt(Math.min(at, editor.state.doc.content.size), image).run();
      else chain.insertContent(image).run();
    },
    [editor, onImageFile, imageSource, shared],
  );
  insertFilesRef.current = (files, at) => {
    void files.reduce<Promise<void>>((previous, file) => previous.then(() => insertImage(file, at)), Promise.resolve()).catch(() => undefined);
  };

  // An image is this document's own when it names one of its media items and shows with that
  // item's source; one pasted from a page or another document with a `data-media` is not.
  const sources = useRef(new WeakMap<MediaItem, { from: typeof imageSource; src: string }>());
  knownMediaRef.current = (index: number, src: string): boolean => {
    const item = media.current.find((candidate) => candidate.index === index);
    if (!item) return false;
    let source = sources.current.get(item);
    if (source?.from !== imageSource) {
      source = { from: imageSource, src: imageSource(item) };
      sources.current.set(item, source);
    }
    return source.src === src;
  };

  adoptPastedRef.current = async (image: PastedImage): Promise<AdoptedImage | null> => {
    const name = image.alt.trim() || `image.${image.contentType.slice('image/'.length)}`;
    const file = new File([image.bytes as BlobPart], name, { type: image.contentType });
    const upload = externalRef.current?.upload;
    if (upload) {
      const ref = await upload.call(externalRef.current, file);
      return typeof ref === 'string' && ref.trim().length > 0 ? { src: '', media: null, ref } : null;
    }
    const bytes = await onImageFile(file);
    if (bytes === null) return null;
    const contentType = sniffImageType(bytes);
    if (!PASTED_IMAGE_TYPES.includes(contentType)) return null;
    const next = media.current.reduce((highest, item) => Math.max(highest, item.index + 1), 0);
    const index = shared ? shared.allocate('media', next) : next;
    const item: MediaItem = { index, contentType, bytes };
    media.current = [...media.current, item];
    shared?.addMedia(item);
    return { src: imageSource(item), media: index };
  };

  useImperativeHandle(
    ref,
    () => ({
      getDocument: () => (editor ? current(editor) : { ...document, media: media.current, aside: asideRef.current }),
      getTree: () => editorToDocumentTree(editor ? current(editor) : { ...document, aside: asideRef.current }),
      saveDocx: () => saveDocument(editor ? current(editor) : { ...document, aside: asideRef.current }),
      editor,
    }),
    [editor, current, document],
  );

  const contextMenu = useContextMenu({
    ref: surface,
    disabled: !editor,
    // The spelling suggestions stay in the browser's menu: Ctrl or Shift with the right click.
    textSurface: true,
    ownField: (element) => element === editor?.view.dom,
    keyboardAnchor: () => {
      if (!editor) return null;
      try {
        const at = editor.view.coordsAtPos(editor.state.selection.from);
        return { x: at.left, y: at.bottom };
      } catch {
        return null;
      }
    },
    onOpen: ({ x, y, source }) => {
      if (!editor) return false;
      if (source !== 'keyboard') selectAtPoint(editor, x, y);
      return undefined;
    },
  });
  const menuItems = () => {
    if (!editor) return [];
    // The image the menu is about, before the focus coming back moves the selection.
    const imageAt = editor.state.selection.from;
    return documentMenuItems({
      editor,
      labels: words,
      editable,
      onLink: toolbar && editable ? () => setLinkRequest((count) => count + 1) : undefined,
      onComment: editable && full ? addComment : undefined,
      features,
      onAltText: () => {
        const place = contextMenu.menu ?? { x: 0, y: 0 };
        setAltText({ x: place.x, y: place.y, alt: (editor.state.doc.nodeAt(imageAt)?.attrs.alt as string | undefined) ?? '', at: imageAt });
      },
    });
  };

  const defaultFont = aside.defaultFont;
  const fontStyle = {
    ...(defaultFont?.family ? { '--rely-document-font': fontStack(defaultFont.family) } : {}),
    ...(defaultFont?.sizeHalfPoints ? { '--rely-document-size': `${defaultFont.sizeHalfPoints / 2}pt` } : {}),
  } as CSSProperties;
  const pageStyle: CSSProperties | undefined = pageView
    ? ({
        ...fontStyle,
        '--rely-page-width': `${pageWidth}px`,
        '--rely-page-margin-top': `${margins.top}px`,
        '--rely-page-margin-right': `${margins.right}px`,
        '--rely-page-margin-bottom': `${margins.bottom}px`,
        '--rely-page-margin-left': `${margins.left}px`,
        '--rely-page-height': `${pageHeight}px`,
      } as CSSProperties)
    : ({ ...fontStyle, '--rely-page-width': `${pageWidth}px` } as CSSProperties);
  const setHeaders = (key: 'header' | 'footer', blocks: Block[]) =>
    setAside({ ...asideRef.current, headersFooters: { ...asideRef.current.headersFooters, [key]: blocks } });
  const pageNumber =
    pageView && !showsPageNumber ? <span className="rely-page-number">{words.pageNumber(pages)}</span> : null;
  const headerBand = (
    <PageBand
      kind="header"
      blocks={headerBlocks}
      media={media.current}
      imageSource={imageSource}
      editable={editable}
      labels={words}
      others={counts.headers}
      onOthers={() => openPanel('headers')}
      onChange={(blocks) => setHeaders('header', blocks)}
    />
  );
  const footerBand = (
    <PageBand
      kind="footer"
      blocks={footerBlocks}
      media={media.current}
      imageSource={imageSource}
      editable={editable}
      labels={words}
      others={0}
      onOthers={() => openPanel('headers')}
      onChange={(blocks) => setHeaders('footer', blocks)}
    >
      {pageNumber}
    </PageBand>
  );

  return (
    <div
      ref={setRoot}
      className={['rely-document-editor', pageView ? 'rely-page-view' : '', className].filter(Boolean).join(' ')}
      style={pageStyle}
      onKeyDown={(event) => {
        const key = event.key.toLowerCase();
        if (isCommand(event) && (key === 'f' || key === 'h') && editable && toolbar) {
          event.preventDefault();
          setFindRequest((count) => count + 1);
          return;
        }
        // Insert link, as the context menu's hint says (the browser would focus its address bar).
        if (isCommand(event) && key === 'k' && !event.shiftKey && !event.altKey && editable && toolbar) {
          event.preventDefault();
          setLinkRequest((count) => count + 1);
          return;
        }
        keepBrowserKeys(event, onSaveShortcut);
      }}
    >
      {toolbar && editable && editor ? (
        <DocumentToolbar
          editor={editor}
          labels={words}
          onImage={insertImage}
          onComment={addComment}
          onFootnote={insertFootnote}
          trackChanges={trackChanges}
          onTrackChanges={setTrackChanges}
          pageView={pageView}
          onPageView={setPageView}
          findRequest={findRequest}
          linkRequest={linkRequest}
          documentFamilies={documentFamilies}
          features={features}
        />
      ) : null}
      <div
        className={['rely-document-workspace', sidePanel && panelTab ? (docked ? 'rely-panel-docked' : 'rely-panel-over') : '']
          .filter(Boolean)
          .join(' ')}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && panelTab && !docked) openPanel(null);
        }}
      >
        <div className="rely-document-body">
          <div className="rely-document-page">
            {pageView && !sidePanel ? (
              <div className="rely-page-header rely-page-header-first" aria-hidden="true">
                {header(1, pages)}
              </div>
            ) : null}
            {pageView && sidePanel ? <div className="rely-page-band-slot rely-page-band-slot-header">{headerBand}</div> : null}
            {!pageView && sidePanel ? headerBand : null}
            <div ref={surface} className="rely-document-surface" {...contextMenu.handlers}>
              <EditorContent editor={editor} />
            </div>
            {pageView && !sidePanel ? (
              <div className="rely-page-footer rely-page-footer-last" aria-hidden="true">
                {footer(pages, pages)}
                {pageNumber}
              </div>
            ) : null}
            {pageView && sidePanel ? <div className="rely-page-band-slot rely-page-band-slot-footer">{footerBand}</div> : null}
            {!pageView && sidePanel ? footerBand : null}
          </div>
        </div>
        {sidePanel && panelTab ? (
          <DocumentSidePanel
            tab={panelTab}
            onTab={openPanel}
            onClose={() => openPanel(null)}
            aside={aside}
            references={references}
            media={media.current}
            imageSource={imageSource}
            editable={editable}
            labels={words}
            author={writer}
            focusComment={focusComment}
            onAsideChange={setAside}
            onDeleteComments={(comments) => editor?.chain().focus().removeComments(comments).run()}
            onDeleteNote={(note) => editor?.chain().focus().removeNoteReferences([note]).run()}
          />
        ) : null}
        {sidePanel ? <DocumentPanelRail tab={panelTab} counts={counts} labels={words} onTab={openPanel} /> : null}
      </div>
      {contextMenu.menu && editor ? (
        <ContextMenu label={words.contextMenu} items={menuItems()} x={contextMenu.menu.x} y={contextMenu.menu.y} onClose={contextMenu.close} />
      ) : null}
      {altText && editor ? (
        <AltTextDialog
          labels={words}
          initial={altText.alt}
          x={altText.x}
          y={altText.y}
          onClose={() => {
            setAltText(null);
            editor.commands.focus();
          }}
          onApply={(alt) => {
            setAltText(null);
            // The image the menu was opened on, wherever the focus left the selection since.
            const { at } = altText;
            editor.chain().focus().setNodeSelection(at).updateAttributes('image', { alt }).setNodeSelection(at).run();
          }}
        />
      ) : null}
      {poweredBy ? <PoweredBy /> : null}
    </div>
  );
});
