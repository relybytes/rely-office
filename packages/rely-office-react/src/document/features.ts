// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

// What the document editor offers. `full` is everything a docx holds; `markdown` is what Markdown
// (and a Drive "Documento" body) can hold, enforced by the schema: what it leaves out has no node
// or mark, so it can neither be typed nor pasted.

import type { JSONContent } from '@tiptap/core';
import type { Schema } from '@tiptap/pm/model';

/**
 * The features of the document editor:
 * - `full` (the default): everything a docx holds, with fonts, colours, alignment, named styles,
 *   comments, notes, tracked changes, equations, the page view and the side panel.
 * - `markdown`: what Markdown can hold. Paragraphs, headings 1 to 6, bold, italic, underline,
 *   strike, inline code, links, bulleted, numbered and task lists, quotes, code blocks, rules,
 *   tables, images in the line and line breaks; nothing else is in the schema.
 */
export type DocumentFeatures = 'full' | 'markdown';

/**
 * Editor content with what `schema` has no type for left out, so it loads instead of TipTap
 * replacing invalid content with an empty document: a mark the schema lacks is dropped, a node
 * it lacks is replaced by what it holds, an equation by its LaTeX, and an empty node it lacks
 * (a note reference, a comment anchor, a section break) is dropped. Attributes the schema does
 * not declare are ignored by ProseMirror when the content loads.
 */
export function fitContentToSchema(content: JSONContent, schema: Schema): JSONContent {
  const [fitted] = fitNode(content, schema);
  return fitted ?? { type: 'doc', content: [{ type: 'paragraph' }] };
}

function fitMarks(marks: JSONContent['marks'], schema: Schema): JSONContent['marks'] {
  return marks?.filter((mark) => schema.marks[mark.type] !== undefined);
}

function fitNode(node: JSONContent, schema: Schema): JSONContent[] {
  if (node.type === 'text') {
    if (!node.text) return [];
    const marks = fitMarks(node.marks, schema);
    const { marks: _dropped, ...rest } = node;
    return [marks && marks.length > 0 ? { ...rest, marks } : rest];
  }
  const children = node.content?.flatMap((child) => fitNode(child, schema));
  if (node.type !== undefined && schema.nodes[node.type] !== undefined) {
    const marks = fitMarks(node.marks, schema);
    const { marks: _dropped, content: _content, ...rest } = node;
    return [
      {
        ...rest,
        ...(children === undefined ? {} : { content: children }),
        ...(marks && marks.length > 0 ? { marks } : {}),
      },
    ];
  }
  if (node.type === 'math') {
    const latex = typeof node.attrs?.latex === 'string' ? node.attrs.latex : '';
    return latex.length > 0 ? [{ type: 'text', text: latex }] : [];
  }
  return children ?? [];
}
