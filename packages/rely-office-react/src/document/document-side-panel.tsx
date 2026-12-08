// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

import { useState, type CSSProperties, type ReactElement } from 'react';
import type { Block, Comment, HeadersFooters, MediaItem } from '../model.js';
import { Icon } from '../icons.js';
import { BlocksEditor } from './blocks-editor.js';
import type { DocumentAside } from './editor-document.js';
import type { DocumentEditorLabels } from './labels.js';
import { threadRoot, type ContentReferences } from './references.js';

/** What the side panel shows, one at a time. */
export type DocumentPanelTab = 'comments' | 'notes' | 'headers';

/** The headers and footers a page draws by default; the page edits these in place. */
const PAGE_KEYS: (keyof HeadersFooters)[] = ['header', 'footer'];

/** The other headers and footers a section can have, edited in the panel. */
const VARIANT_KEYS: [keyof HeadersFooters, keyof DocumentEditorLabels][] = [
  ['firstHeader', 'firstHeader'],
  ['firstFooter', 'firstFooter'],
  ['evenHeader', 'evenHeader'],
  ['evenFooter', 'evenFooter'],
];

const ALL_KEYS: [keyof HeadersFooters, keyof DocumentEditorLabels][] = [
  ['header', 'header'],
  ['footer', 'footer'],
  ...VARIANT_KEYS,
];

/** The comments the panel lists: those the text refers to, their replies, and one just added. */
function shownComments(aside: DocumentAside, references: ContentReferences, focusComment: number | null) {
  const comments = aside.comments ?? [];
  return comments
    .map((comment, index) => ({ comment, index, root: threadRoot(comments, index) }))
    .filter(({ root, index }) => references.comments.has(root) || references.comments.has(index) || index === focusComment);
}

/**
 * How many comments, notes and other headers and footers a document holds beside its text: the
 * other headers are those the page does not edit in place, a first or even page's and an earlier
 * section's.
 */
export function documentAsideCounts(
  aside: DocumentAside,
  references: ContentReferences,
  focusComment: number | null,
): { comments: number; notes: number; headers: number } {
  const comments = shownComments(aside, references, focusComment).filter(({ comment }) => comment.parent === undefined).length;
  const notes = references.notes.filter((note) => aside.notes[note] !== undefined).length;
  const variants = (headers: HeadersFooters) => VARIANT_KEYS.filter(([key]) => headers[key] !== undefined).length;
  const sections = aside.sections ?? [];
  const headers =
    variants(aside.headersFooters) +
    sections.slice(0, -1).reduce((count, section) => count + PAGE_KEYS.length + variants(section.headersFooters), 0);
  return { comments, notes, headers };
}

/** True when the blocks hold nothing a reader would see. */
export function blocksAreEmpty(blocks: Block[]): boolean {
  return blocks.every((block) => block.type === 'paragraph' && block.content.length === 0);
}

function HeadersEditors({
  headers,
  keys,
  onChange,
  media,
  imageSource,
  editable,
  labels,
  prefix,
}: Readonly<{
  headers: HeadersFooters;
  keys: [keyof HeadersFooters, keyof DocumentEditorLabels][];
  onChange: (headers: HeadersFooters) => void;
  media: MediaItem[];
  imageSource?: (item: MediaItem) => string;
  editable: boolean;
  labels: DocumentEditorLabels;
  prefix: string;
}>): ReactElement {
  return (
    <>
      {keys
        .filter(([key]) => key === 'header' || key === 'footer' || headers[key] !== undefined)
        .map(([key, label]) => {
          const name = prefix ? `${prefix}: ${labels[label] as string}` : (labels[label] as string);
          return (
            <div key={key} className="rely-side-field">
              <span>{name}</span>
              <BlocksEditor
                blocks={headers[key] ?? []}
                media={media}
                imageSource={imageSource}
                editable={editable}
                label={name}
                onChange={(blocks) => onChange({ ...headers, [key]: blocks })}
              />
            </div>
          );
        })}
    </>
  );
}

/**
 * A header or a footer edited where it is drawn, at the top or the bottom of the page: muted
 * until it is pointed at or edited, with a hint when it is empty and a way to the other headers
 * of the document when it has some.
 */
export function PageBand({
  kind,
  blocks,
  media,
  imageSource,
  editable,
  labels,
  others,
  onOthers,
  onChange,
  children,
}: Readonly<{
  kind: 'header' | 'footer';
  blocks: Block[];
  media: MediaItem[];
  imageSource?: (item: MediaItem) => string;
  editable: boolean;
  labels: DocumentEditorLabels;
  /** How many other headers and footers the document holds, edited in the panel. */
  others: number;
  onOthers: () => void;
  onChange: (blocks: Block[]) => void;
  children?: ReactElement | null;
}>): ReactElement | null {
  const empty = blocksAreEmpty(blocks);
  if (!editable && empty && !children) return null;
  const label = kind === 'header' ? labels.header : labels.footer;
  const hint = kind === 'header' ? labels.addHeader : labels.addFooter;
  return (
    <div
      className={`rely-page-band rely-page-band-${kind}`}
      data-empty={empty ? 'true' : undefined}
      style={{ '--rely-band-hint': JSON.stringify(hint) } as CSSProperties}
    >
      <span className="rely-page-band-label" aria-hidden="true">
        {label}
      </span>
      <div className="rely-page-band-text">
        <BlocksEditor blocks={blocks} media={media} imageSource={imageSource} editable={editable} label={label} onChange={onChange} />
      </div>
      {children}
      {kind === 'header' && others > 0 ? (
        <button type="button" className="rely-page-band-more" onClick={onOthers}>
          {labels.otherHeaders(others)}
        </button>
      ) : null}
    </div>
  );
}

function CommentsList({
  aside,
  references,
  media,
  imageSource,
  editable,
  labels,
  author,
  focusComment,
  onAsideChange,
  onDeleteComments,
}: Readonly<{
  aside: DocumentAside;
  references: ContentReferences;
  media: MediaItem[];
  imageSource?: (item: MediaItem) => string;
  editable: boolean;
  labels: DocumentEditorLabels;
  author: { name: string; initials?: string };
  focusComment: number | null;
  onAsideChange: (aside: DocumentAside) => void;
  onDeleteComments: (comments: number[]) => void;
}>): ReactElement {
  const comments = aside.comments ?? [];
  const shown = shownComments(aside, references, focusComment);
  const roots = shown.filter(({ comment }) => comment.parent === undefined);
  const thread = (root: number) => shown.filter(({ root: of }) => of === root);
  const setComment = (index: number, change: Partial<Comment>) =>
    onAsideChange({ ...aside, comments: comments.map((comment, at) => (at === index ? { ...comment, ...change } : comment)) });
  const reply = (parent: number) =>
    onAsideChange({
      ...aside,
      comments: [
        ...comments,
        {
          author: author.name,
          ...(author.initials ? { initials: author.initials } : {}),
          date: new Date().toISOString(),
          blocks: [{ type: 'paragraph', content: [] }],
          resolved: false,
          parent,
        },
      ],
    });

  if (roots.length === 0) return <p className="rely-side-empty">{labels.noComments}</p>;
  return (
    <ol className="rely-side-comments" aria-label={labels.comments}>
      {roots.map(({ index: root }) => (
        <li key={root} data-comment={root} className={comments[root].resolved ? 'rely-resolved' : undefined}>
          {thread(root).map(({ comment, index }) => (
            <div key={index} className={index === root ? 'rely-side-comment' : 'rely-side-comment rely-side-reply'}>
              <div className="rely-side-meta">
                <strong>{comment.author}</strong>
                {comment.date ? <time dateTime={comment.date}>{comment.date.slice(0, 10)}</time> : null}
              </div>
              <BlocksEditor
                blocks={comment.blocks}
                media={media}
                imageSource={imageSource}
                editable={editable}
                label={`${labels.commentText} ${comment.author}`}
                autoFocus={index === focusComment}
                onChange={(blocks) => setComment(index, { blocks })}
              />
            </div>
          ))}
          {editable ? (
            <div className="rely-side-actions">
              <label>
                <input
                  type="checkbox"
                  checked={comments[root].resolved}
                  onChange={(event) => setComment(root, { resolved: event.target.checked })}
                />
                {labels.resolved}
              </label>
              <button type="button" onClick={() => reply(root)}>
                {labels.reply}
              </button>
              <button type="button" onClick={() => onDeleteComments(thread(root).map(({ index }) => index))}>
                {labels.deleteComment}
              </button>
            </div>
          ) : null}
        </li>
      ))}
    </ol>
  );
}

/**
 * What a document holds beside its text, one tab at a time: its comments with their replies, its
 * notes in the order the text refers to them, and the headers and footers the page does not edit
 * in place (a first or even page's, an earlier section's). The editor places it beside the page
 * when there is room for both, and over the canvas otherwise, so the page keeps its width.
 */
export function DocumentSidePanel({
  tab,
  onTab,
  onClose,
  aside,
  references,
  media,
  imageSource,
  editable,
  labels,
  author,
  focusComment,
  onAsideChange,
  onDeleteComments,
  onDeleteNote,
}: Readonly<{
  tab: DocumentPanelTab;
  onTab: (tab: DocumentPanelTab) => void;
  onClose: () => void;
  aside: DocumentAside;
  references: ContentReferences;
  media: MediaItem[];
  imageSource?: (item: MediaItem) => string;
  editable: boolean;
  labels: DocumentEditorLabels;
  author: { name: string; initials?: string };
  focusComment: number | null;
  onAsideChange: (aside: DocumentAside) => void;
  onDeleteComments: (comments: number[]) => void;
  onDeleteNote: (note: number) => void;
}>): ReactElement {
  const counts = documentAsideCounts(aside, references, focusComment);
  const sections = aside.sections ?? [];
  const tabs: [DocumentPanelTab, string][] = [
    ['comments', `${labels.comments} (${counts.comments})`],
    ['notes', `${labels.notes} (${counts.notes})`],
    ...(counts.headers > 0 || tab === 'headers' ? ([['headers', labels.headersFooters]] as [DocumentPanelTab, string][]) : []),
  ];
  // A stable id per panel, so each tab names the region it controls.
  const [id] = useState(() => `rely-side-${Math.random().toString(36).slice(2, 8)}`);

  return (
    <aside className="rely-document-side" aria-label={labels.sidePanel}>
      <div className="rely-side-head">
        <div className="rely-side-tabs" role="tablist" aria-label={labels.sidePanel}>
          {tabs.map(([key, name]) => (
            <button
              key={key}
              type="button"
              role="tab"
              id={`${id}-${key}`}
              aria-selected={tab === key}
              aria-controls={`${id}-panel`}
              className="rely-side-tab"
              onClick={() => onTab(key)}
            >
              {name}
            </button>
          ))}
        </div>
        <button type="button" className="rely-side-close" aria-label={labels.closePanel} title={labels.closePanel} onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>
      <div className="rely-side-body" role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${tab}`}>
        {tab === 'comments' ? (
          <CommentsList
            aside={aside}
            references={references}
            media={media}
            imageSource={imageSource}
            editable={editable}
            labels={labels}
            author={author}
            focusComment={focusComment}
            onAsideChange={onAsideChange}
            onDeleteComments={onDeleteComments}
          />
        ) : null}

        {tab === 'notes' ? (
          counts.notes === 0 ? (
            <p className="rely-side-empty">{labels.noNotes}</p>
          ) : (
            <ol className="rely-side-notes" aria-label={labels.notes}>
              {references.notes
                .filter((note) => aside.notes[note] !== undefined)
                .map((note, position) => (
                  <li key={note}>
                    <BlocksEditor
                      blocks={aside.notes[note].blocks}
                      media={media}
                      imageSource={imageSource}
                      editable={editable}
                      label={labels.noteText(position + 1)}
                      onChange={(blocks) =>
                        onAsideChange({ ...aside, notes: aside.notes.map((each, at) => (at === note ? { ...each, blocks } : each)) })
                      }
                    />
                    {editable ? (
                      <button type="button" onClick={() => onDeleteNote(note)}>
                        {labels.deleteNote}
                      </button>
                    ) : null}
                  </li>
                ))}
            </ol>
          )
        ) : null}

        {tab === 'headers' ? (
          <>
            <p className="rely-side-hint">{labels.headersOnPage}</p>
            {sections.slice(0, -1).map((section, index) => (
              <HeadersEditors
                key={index}
                headers={section.headersFooters}
                keys={ALL_KEYS}
                media={media}
                imageSource={imageSource}
                editable={editable}
                labels={labels}
                prefix={labels.section(index + 1)}
                onChange={(headersFooters) =>
                  onAsideChange({
                    ...aside,
                    sections: sections.map((each, at) => (at === index ? { ...each, headersFooters } : each)),
                  })
                }
              />
            ))}
            <HeadersEditors
              headers={aside.headersFooters}
              keys={VARIANT_KEYS}
              media={media}
              imageSource={imageSource}
              editable={editable}
              labels={labels}
              prefix={sections.length > 1 ? labels.section(sections.length) : ''}
              onChange={(headersFooters) => onAsideChange({ ...aside, headersFooters })}
            />
          </>
        ) : null}
      </div>
    </aside>
  );
}

const RAIL_ICONS: Record<DocumentPanelTab, ReactElement> = {
  comments: (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
      <path d="M4 5h16v11H9l-5 4z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
    </svg>
  ),
  notes: (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
      <path d="M5 4h14M5 9h14M5 14h8" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <text x="16" y="21" fontSize="9" fontWeight="700" fill="currentColor">1</text>
    </svg>
  ),
  headers: (
    <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
      <rect x="5" y="3" width="14" height="18" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <path d="M8 7h8M8 17h8" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  ),
};

/**
 * The column of buttons at the right edge of the editor that opens the panel on a tab, each with
 * how many items it holds. It is always there, toolbar or not, and takes no width from the page.
 */
export function DocumentPanelRail({
  tab,
  counts,
  labels,
  onTab,
}: Readonly<{
  tab: DocumentPanelTab | null;
  counts: { comments: number; notes: number; headers: number };
  labels: DocumentEditorLabels;
  onTab: (tab: DocumentPanelTab | null) => void;
}>): ReactElement {
  const items: [DocumentPanelTab, string, number | null][] = [
    ['comments', labels.comments, counts.comments],
    ['notes', labels.notes, counts.notes],
    ...(counts.headers > 0 ? ([['headers', labels.headersFooters, null]] as [DocumentPanelTab, string, number | null][]) : []),
  ];
  return (
    <div className="rely-side-rail" role="group" aria-label={labels.sidePanel}>
      {items.map(([key, name, count]) => (
        <button
          key={key}
          type="button"
          className="rely-side-rail-button"
          aria-label={count === null ? name : `${name} (${count})`}
          title={count === null ? name : `${name} (${count})`}
          aria-pressed={tab === key}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onTab(tab === key ? null : key)}
        >
          {RAIL_ICONS[key]}
          {count ? <span className="rely-side-rail-count">{count}</span> : null}
        </button>
      ))}
    </div>
  );
}
