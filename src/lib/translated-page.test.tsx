// @vitest-environment jsdom
import { act, render, screen } from '@testing-library/react';
import { beforeAll, expect, it } from 'vitest';
import { surviveTranslation } from './translated-page';

/** What Chrome does: every text becomes a `<font>` in a `<font>`. */
function translate(root: Element, how: 'replace' | 'insert') {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  while (walker.nextNode()) texts.push(walker.currentNode as Text);
  for (const text of texts) {
    const outer = document.createElement('font');
    outer.appendChild(document.createElement('font')).textContent = text.data.toUpperCase();
    if (how === 'replace') text.parentNode!.replaceChild(outer, text);
    else {
      text.parentNode!.insertBefore(outer, text);
      text.parentNode!.removeChild(text);
    }
  }
}

function Counter({ count, badge }: { count: number | null; badge: boolean }) {
  return (
    <p data-testid="line">
      {badge ? <b>new </b> : null}
      Cards: {count === null ? null : count}
      {badge ? <i> owned</i> : ' none'}
    </p>
  );
}

beforeAll(() => surviveTranslation());

it.each(['replace', 'insert'] as const)(
  'keeps React working after a translation (%s)',
  async (how) => {
    const { rerender, unmount } = render(<Counter count={1} badge={false} />);
    const line = screen.getByTestId('line');
    translate(line, how);
    expect(line.textContent).toBe('CARDS: 1 NONE');

    // A changed number reaches the page, and new elements land in their place.
    await act(async () => rerender(<Counter count={2} badge />));
    expect(line.textContent).toBe('new CARDS: 2 owned');

    await act(async () => rerender(<Counter count={null} badge={false} />));
    expect(line.textContent).toBe('CARDS:  none');
    unmount();
    expect(document.querySelector('font')).toBeNull();
  },
);
