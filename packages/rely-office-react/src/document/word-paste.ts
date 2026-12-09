// Copyright 2026 RelyBytes S.r.l. <https://relybytes.com>
// SPDX-License-Identifier: Apache-2.0 AND LicenseRef-RelyBytes-Attribution

import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';

/** `mso-list:l0 level2 lfo1`: the list, the level from 1 and the list instance. */
const MSO_LIST = /mso-list\s*:\s*l(\d+)\s+level(\d+)\s+lfo(\d+)/i;
/** A label that counts: `1.`, `a)`, `(iv)`, `IV.`; anything else is a bullet. */
const NUMBER_LABEL = /^\(?([0-9]{1,4}|[a-z]{1,3}|[ivxlcdm]{1,8})[.)]$/i;

interface WordListParagraph {
  paragraph: HTMLElement;
  list: string;
  level: number;
  ordered: boolean;
}

/** Whether a node is a comment Word's clipboard HTML marks a conditional with. */
function isCondition(node: Node, text: string): boolean {
  return node.nodeType === 8 && (node.textContent ?? '').replace(/\s+/g, '').toLowerCase().includes(text);
}

/**
 * Take the label Word writes before the text of a list paragraph out of it, and give its
 * text: the nodes between `<![if !supportLists]>` and `<![endif]>`, or a span marked
 * `mso-list:Ignore`.
 */
function takeLabel(paragraph: HTMLElement): string {
  const nodes = Array.from(paragraph.childNodes);
  const start = nodes.findIndex((node) => isCondition(node, '[if!supportlists]'));
  if (start >= 0) {
    const end = nodes.findIndex((node, index) => index > start && isCondition(node, '[endif]'));
    const taken = nodes.slice(start, end < 0 ? start + 2 : end + 1);
    const label = taken.map((node) => (node.nodeType === 8 ? '' : (node.textContent ?? ''))).join('');
    for (const node of taken) node.parentNode?.removeChild(node);
    return label;
  }
  const ignored = Array.from(paragraph.querySelectorAll('span')).find((span) =>
    /mso-list\s*:\s*ignore/i.test(span.getAttribute('style') ?? ''),
  );
  if (!ignored) return '';
  let outer: HTMLElement = ignored;
  while (outer.parentElement && outer.parentElement !== paragraph && outer.parentElement.childNodes.length === 1) {
    outer = outer.parentElement;
  }
  const label = outer.textContent ?? '';
  outer.remove();
  return label;
}

/** A Word list paragraph of pasted HTML, its label taken out; `null` for any other element. */
function wordListParagraph(element: Element): WordListParagraph | null {
  if (element.tagName !== 'P') return null;
  const match = MSO_LIST.exec(element.getAttribute('style') ?? '');
  if (!match) return null;
  const paragraph = element as HTMLElement;
  const label = takeLabel(paragraph).replace(/[\s ]+/g, '');
  return {
    paragraph,
    list: `${match[1]}:${match[3]}`,
    level: Math.max(1, Math.min(9, Number(match[2]))),
    ordered: NUMBER_LABEL.test(label),
  };
}

/**
 * Word's clipboard HTML as lists: Word copies a list as paragraphs styled `mso-list`, each with
 * its bullet or number written before the text in a conditional comment, which a browser keeps
 * as text. Runs of such paragraphs become nested `ul` and `ol` lists without the labels, as
 * pasting into Word gives back a list.
 */
export function transformWordLists(html: string): string {
  if (!/mso-list/i.test(html) || typeof DOMParser === 'undefined') return html;
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  const paragraphs = Array.from(parsed.body.querySelectorAll('p'));
  let changed = false;
  let index = 0;
  while (index < paragraphs.length) {
    const first = wordListParagraph(paragraphs[index]);
    if (!first) {
      index += 1;
      continue;
    }
    // The paragraphs of one list follow each other, whitespace between them aside.
    const run: WordListParagraph[] = [first];
    let next = index + 1;
    let previous: Element = first.paragraph;
    while (next < paragraphs.length) {
      let sibling = previous.nextSibling;
      while (sibling && sibling.nodeType !== 1 && (sibling.textContent ?? '').trim() === '') sibling = sibling.nextSibling;
      if (sibling !== paragraphs[next]) break;
      const item = wordListParagraph(paragraphs[next]);
      if (!item) break;
      run.push(item);
      previous = item.paragraph;
      next += 1;
    }
    const document = first.paragraph.ownerDocument;
    const newList = (ordered: boolean) => document.createElement(ordered ? 'ol' : 'ul');
    const root = newList(first.ordered);
    first.paragraph.before(root);
    const stack: { list: HTMLElement; level: number }[] = [{ list: root, level: first.level }];
    for (const item of run) {
      while (stack.length > 1 && item.level < stack[stack.length - 1].level) stack.pop();
      let top = stack[stack.length - 1];
      const lastItem = top.list.lastElementChild;
      if (item.level > top.level && lastItem) {
        const nested = newList(item.ordered);
        lastItem.append(nested);
        top = { list: nested, level: item.level };
        stack.push(top);
      }
      const entry = document.createElement('li');
      const body = document.createElement('p');
      body.append(...Array.from(item.paragraph.childNodes));
      entry.append(body);
      top.list.append(entry);
      item.paragraph.remove();
    }
    changed = true;
    index = next;
  }
  return changed ? parsed.body.innerHTML : html;
}

/** Lists pasted from Word come in as lists. */
export const RelyWordPaste = Extension.create({
  name: 'relyWordPaste',
  addProseMirrorPlugins() {
    return [new Plugin({ key: new PluginKey('relyWordPaste'), props: { transformPastedHTML: transformWordLists } })];
  },
});
