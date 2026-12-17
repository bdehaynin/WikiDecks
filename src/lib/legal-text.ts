/**
 * lib/legal-text.ts
 * ---------------------------------------------------------------------------
 * Turns a /legal/* page's React tree into plain blocks (headings, paragraphs,
 * bullets) so the same words can go into an email.
 *
 * The emailed copy of the contract must carry the Terms of Sale the player
 * agreed to. Copying the text by hand would drift from the page, so this
 * walks the page's own elements instead. It never renders React (no
 * `react-dom/server`, which route handlers cannot import): it reads element
 * props and calls only the four plain helpers in `components/legal`, which
 * use no hooks. Anything else, such as `next/link`, is read through its
 * children.
 */

import { Fragment, isValidElement, type ReactElement, type ReactNode } from 'react';

import { Bullets, LegalPage, Mail, Section } from '@/components/legal/legal-page';
import { TO_BE_COMPLETED } from '@/lib/legal';

export interface LegalBlock {
  kind: 'title' | 'heading' | 'paragraph' | 'bullet';
  text: string;
}

type AnyElement = ReactElement<Record<string, unknown> & { children?: ReactNode }>;

const BLOCK_CONTAINERS = new Set(['article', 'section', 'div', 'ul', 'ol', 'main', 'header']);
/** Page chrome (links between legal pages, the "not open yet" banner). */
const SKIPPED = new Set(['nav', 'aside', 'script', 'style']);

function clean(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function inline(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(inline).join('');
  if (!isValidElement(node)) return '';
  const element = node as AnyElement;
  if (element.type === Mail) {
    const address = element.props.address;
    return typeof address === 'string' && address ? address : TO_BE_COMPLETED;
  }
  if (element.type === 'br') return ' ';
  return inline(element.props.children);
}

function push(blocks: LegalBlock[], kind: LegalBlock['kind'], text: string) {
  const value = clean(text);
  if (value) blocks.push({ kind, text: value });
}

function walk(node: ReactNode, blocks: LegalBlock[]) {
  if (node === null || node === undefined || typeof node === 'boolean') return;
  if (typeof node === 'string' || typeof node === 'number') {
    push(blocks, 'paragraph', String(node));
    return;
  }
  if (Array.isArray(node)) {
    for (const child of node) walk(child, blocks);
    return;
  }
  if (!isValidElement(node)) return;
  const element = node as AnyElement;
  const { type, props } = element;

  if (type === LegalPage) {
    push(blocks, 'title', String(props.title ?? ''));
    walk(props.children, blocks);
    return;
  }
  if (type === Section) {
    push(blocks, 'heading', String(props.title ?? ''));
    walk(props.children, blocks);
    return;
  }
  if (type === Bullets) {
    const items = Array.isArray(props.items) ? (props.items as ReactNode[]) : [];
    for (const item of items) push(blocks, 'bullet', inline(item));
    return;
  }
  if (type === Fragment) {
    walk(props.children, blocks);
    return;
  }
  if (typeof type === 'string') {
    if (SKIPPED.has(type)) return;
    if (type === 'h1') return push(blocks, 'title', inline(props.children));
    if (/^h[2-6]$/.test(type)) return push(blocks, 'heading', inline(props.children));
    if (type === 'li') return push(blocks, 'bullet', inline(props.children));
    if (BLOCK_CONTAINERS.has(type)) return walk(props.children, blocks);
    return push(blocks, 'paragraph', inline(props.children));
  }
  // Any other component (a link, a client component): read its children only.
  walk(props.children, blocks);
}

export function legalBlocks(node: ReactNode): LegalBlock[] {
  const blocks: LegalBlock[] = [];
  walk(node, blocks);
  return blocks;
}

export function legalBlocksToText(blocks: readonly LegalBlock[]): string {
  return blocks
    .map((block) => {
      if (block.kind === 'title') return block.text.toUpperCase();
      if (block.kind === 'heading') return `\n${block.text}`;
      if (block.kind === 'bullet') return `  - ${block.text}`;
      return block.text;
    })
    .join('\n');
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function legalBlocksToHtml(blocks: readonly LegalBlock[]): string {
  const out: string[] = [];
  let inList = false;
  for (const block of blocks) {
    if (block.kind === 'bullet' && !inList) {
      out.push('<ul>');
      inList = true;
    } else if (block.kind !== 'bullet' && inList) {
      out.push('</ul>');
      inList = false;
    }
    const text = escapeHtml(block.text);
    if (block.kind === 'title') out.push(`<h2>${text}</h2>`);
    else if (block.kind === 'heading') out.push(`<h3>${text}</h3>`);
    else if (block.kind === 'bullet') out.push(`<li>${text}</li>`);
    else out.push(`<p>${text}</p>`);
  }
  if (inList) out.push('</ul>');
  return out.join('\n');
}
