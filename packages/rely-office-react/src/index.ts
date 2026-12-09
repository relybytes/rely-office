// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

export * from './runtime/index.js';

export {
  DocumentEditor,
  type DocumentCollaboration,
  type DocumentEditorHandle,
  type DocumentEditorProps,
} from './document/document-editor.js';
export {
  openDocument,
  saveDocument,
  saveDocumentAs,
  type OpenDocumentOptions,
  type SavedDocumentFormat,
} from './document/document-files.js';
export type {
  DocumentAside,
  EditorDocument,
  EditorMappingReport,
  TreeToEditorOptions,
} from './document/editor-document.js';
export { BlocksEditor } from './document/blocks-editor.js';
export { DocumentSidePanel } from './document/document-side-panel.js';
export { editorContentToBlocks, editorToDocumentTree } from './document/editor-to-tree.js';
export {
  compactComments,
  compactNotes,
  contentReferences,
  threadRoot,
  type ContentReferences,
} from './document/references.js';
export {
  RelyImage,
  RelyMarkdownImage,
  createRelyDocumentExtensions,
  cleanAnchor,
  safeCssColor,
  safeCssFontFamily,
  safeCssFontSize,
  type RelyDocumentExtensionOptions,
  type RelyImageOptions,
} from './document/extensions.js';
export {
  DEFAULT_EXTERNAL_IMAGE_LABELS,
  MAX_IMAGE_REF_LENGTH,
  cleanImageRef,
  type ExternalImageLabels,
  type ExternalImageResolveOptions,
  type ExternalImages,
} from './document/external-images.js';
export { fitContentToSchema, type DocumentFeatures } from './document/features.js';
export { FONT_FAMILIES, FONT_SIZES, LINE_SPACINGS, RelyParagraphFormat, cleanFormat } from './document/formatting.js';
export {
  FORMAT_PAINTING_CLASS,
  RelyFormatPainter,
  applyFormat,
  formatPainterKey,
  formatPainterState,
  readFormat,
  type FormatPainterMode,
  type FormatPainterState,
  type PaintedFormat,
  type PaintedParagraph,
} from './document/format-painter.js';
export {
  BUNDLED_FONT_FAMILIES,
  fontGeneric,
  fontStack,
  fontSubstitute,
  isFontAvailable,
  loadDocumentFonts,
  pickerFamilies,
  stackFamily,
  usedFamilies,
  type LoadedFaces,
} from './document/fonts.js';
export { RelyPagination, pageBreaks, type PaginationOptions } from './document/pagination.js';
export {
  MAX_PASTED_IMAGE_BYTES,
  MAX_PASTED_IMAGES,
  MAX_PASTED_TOTAL_BYTES,
  PASTED_IMAGE_CONCURRENCY,
  PASTED_IMAGE_TYPES,
  RelyPastedImages,
  fetchPastedImage,
  isAllowedImageDataUrl,
  type AdoptedImage,
  type PastedImage,
  type PastedImagesOptions,
} from './document/pasted-images.js';
export { RelySearch, findMatches, type SearchMatch, type SearchState } from './document/search.js';
export { RelyTableLooks, RelyTableView } from './document/table-looks.js';
export { RelyTrackRecording, TRACK_SKIP } from './document/track-changes.js';
export {
  ENGLISH_DOCUMENT_EDITOR_LABELS,
  ITALIAN_DOCUMENT_EDITOR_LABELS,
  type DocumentEditorLabels,
} from './document/labels.js';
export { bytesDataUrl, mapBlockImages, mapBlockInlines, mediaDataUrl, sniffImageType } from './document/media.js';
export { blocksToEditorContent, documentTreeToEditor } from './document/tree-to-editor.js';

export { ContextMenu, type ContextMenuItem, type ContextMenuProps } from './menu/context-menu.js';
export {
  LONG_PRESS_MS,
  LONG_PRESS_SLOP,
  isContextMenuKey,
  isForeignField,
  useContextMenu,
  type ContextMenuSource,
  type ContextMenuState,
  type UseContextMenu,
  type UseContextMenuOptions,
} from './menu/use-context-menu.js';
export { canReadClipboard, pasteMenuItem, readClipboard, writeClipboardText, type ClipboardContent } from './menu/clipboard.js';
export { chosenText, copyText, cutText, pasteText, selectAllText } from './menu/text-actions.js';
export { ENGLISH_CONTEXT_MENU_LABELS, ITALIAN_CONTEXT_MENU_LABELS, type ContextMenuLabels } from './menu/labels.js';

export {
  GridAxis,
  cellName,
  columnName,
  fillTarget,
  parseCellName,
  parseTabSeparated,
  toTabSeparated,
  type CellPosition,
} from './sheet/geometry.js';
export { ENGLISH_SHEET_GRID_LABELS, ITALIAN_SHEET_GRID_LABELS, type SheetGridLabels } from './sheet/labels.js';
export {
  SheetGrid,
  type SheetGridCollaboration,
  type SheetGridHandle,
  type SheetGridProps,
} from './sheet/sheet-grid.js';
export { acceptFunction, functionTokenAt, suggestFunctions, type FunctionToken } from './sheet/formula-hints.js';

export { bodyFromEditedElement } from './slides/edited-text.js';
export { ENGLISH_SLIDE_EDITOR_LABELS, ITALIAN_SLIDE_EDITOR_LABELS, type SlideEditorLabels } from './slides/labels.js';
export {
  SlideEditor,
  type SlideCollaboration,
  type SlideEditorHandle,
  type SlideEditorProps,
} from './slides/slide-editor.js';
export * from './slides/slide-model.js';
export { SlideEffectsPanel } from './slides/slide-effects-panel.js';
export { SlideShow, type SlideShowProps } from './slides/slide-show.js';
export * from './slides/slide-tools.js';
export { ShapeView, SlideView, TextBodyView, type MediaUrls, type TableCellPlace } from './slides/slide-view.js';

export { ENGLISH_TEXT_EDITOR_LABELS, ITALIAN_TEXT_EDITOR_LABELS, type TextEditorLabels } from './text/labels.js';
export {
  TextEditor,
  shiftOffset,
  textChange,
  type TextCollaboration,
  type TextEditorHandle,
  type TextEditorProps,
} from './text/text-editor.js';
export {
  dominantLineEnding,
  lineAndColumn,
  readTextFile,
  textNeedsUnicode,
  writeTextFile,
  type LineEnding,
  type TextEncodingName,
  type TextFile,
} from './text/text-files.js';

export {
  ENGLISH_WHITEBOARD_EDITOR_LABELS,
  ITALIAN_WHITEBOARD_EDITOR_LABELS,
  BOARD_REACTIONS,
  BOARD_EMOJI,
  type BoardEmojiName,
  type BoardReaction,
  type BoardToolName,
  type WhiteboardEditorLabels,
} from './board/labels.js';
export {
  WhiteboardEditor,
  type WhiteboardCollaboration,
  type WhiteboardEditorHandle,
  type WhiteboardEditorProps,
  type WhiteboardInsertContext,
  type WhiteboardInsertItem,
  type WhiteboardInsertOptions,
  type WhiteboardInsertRefusal,
  type WhiteboardInsertResult,
  type WhiteboardTool,
} from './board/whiteboard-editor.js';
export { BoardObjectView, textLayout, type BoardObjectViewProps } from './board/board-view.js';
export {
  BoardImageError,
  MAX_BOARD_IMAGE_BYTES,
  MAX_IMAGE_SIDE,
  prepareBoardImage,
  sha256Hex,
  sniffBoardImage,
  type BoardImageRefusal,
  type PreparedBoardImage,
} from './board/board-images.js';
export {
  BOARD_CLIPBOARD_TYPE,
  BOARD_PALETTE,
  NOTE_COLORS,
  PALETTE_COLORS,
  SELECTION_COLOR,
  CANVAS_COLOR,
  contrast,
  copiesOf,
  newEmoji,
  pastedText,
  readingIds,
  readingOrder,
  type BoardClipboard,
} from './board/board-model.js';
export {
  BOARD_ALIGNMENTS,
  alignOffsets,
  distributeOffsets,
  steppedOrder,
  type BoardAlignment,
  type BoardDistribution,
  type BoardOrderStep,
} from './board/board-arrange.js';
export { snapAngle, snapMove, type SnapLines, type SnapResult } from './board/board-snap.js';
export { BoardIcon, type BoardIconName } from './board/board-icons.js';
