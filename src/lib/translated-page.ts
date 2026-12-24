/**
 * lib/translated-page.ts
 * ---------------------------------------------------------------------------
 * Chrome and Edge offer to translate the site for a foreign visitor. They swap
 * every text node for a `<font>` holding the translation, behind React's back.
 * React keeps the old text nodes: the next time it puts something before one,
 * or takes one away, the browser throws and the whole page becomes the error
 * page. And a changed number never shows, because it is written to a node that
 * is no longer in the page.
 *
 * This remembers which `<font>` took the place of which text, sends React's
 * inserts and removals to it, and copies new text into it (the translator then
 * translates it again). Without a translator it only looks at the changes.
 */

const standIns = new WeakMap<Node, Element>();

const isTranslation = (node: Node | null | undefined): node is Element => node?.nodeName === 'FONT';

/** The `<font>` that took `text`'s place in this change, if a translator made it. */
function standInFor(record: MutationRecord): Element | null {
  for (const added of record.addedNodes) if (isTranslation(added)) return added;
  if (isTranslation(record.previousSibling)) return record.previousSibling;
  return isTranslation(record.nextSibling) ? record.nextSibling : null;
}

/** Starts once per page, before a translator can run. */
export function surviveTranslation(): void {
  const page = window as Window & { __translationReady?: boolean };
  if (page.__translationReady || typeof MutationObserver === 'undefined') return;
  page.__translationReady = true;

  let translated = false;
  const { insertBefore, removeChild } = Node.prototype;

  const rewritten = new MutationObserver((records) => {
    for (const { target } of records) {
      const font = target.parentNode ? undefined : standIns.get(target);
      if (font?.isConnected && font.textContent !== target.nodeValue)
        font.textContent = target.nodeValue;
    }
  });

  const remember = (records: MutationRecord[]) => {
    for (const record of records) {
      for (const removed of record.removedNodes) {
        if (removed.nodeType !== Node.TEXT_NODE || removed.parentNode) continue;
        const font = standInFor(record);
        if (!font) continue;
        translated = true;
        standIns.set(removed, font);
        rewritten.observe(removed, { characterData: true });
      }
    }
  };
  const swaps = new MutationObserver(remember);
  swaps.observe(document.documentElement, { childList: true, subtree: true });

  /** Where `node` stands in `parent` now: itself, or its translation. */
  const placeIn = (parent: Node, node: Node): Node | null => {
    if (node.parentNode === parent) return node;
    // A swap made just before this change has not been reported yet.
    remember(swaps.takeRecords());
    let place: Node | null = standIns.get(node) ?? node;
    // One sentence can be wrapped twice: go up to the wrapper that is in `parent`.
    while (place && place.parentNode !== parent) place = place.parentNode;
    return place;
  };

  Node.prototype.insertBefore = function <T extends Node>(this: Node, node: T, next: Node | null) {
    if (next && next.parentNode !== this) {
      const place = placeIn(this, next);
      if (place || translated) return insertBefore.call(this, node, place) as T;
    }
    return insertBefore.call(this, node, next) as T;
  };

  Node.prototype.removeChild = function <T extends Node>(this: Node, node: T) {
    if (node.parentNode !== this) {
      const place = placeIn(this, node);
      if (place) {
        removeChild.call(this, place);
        return node;
      }
      if (translated) return node;
    }
    return removeChild.call(this, node) as T;
  };
}
