// @vitest-environment jsdom

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { KeepFocus } from './keep-focus';
import { focusFirstItem, moveInMenu, moveWithArrows } from './keyboard-groups';

describe('moveWithArrows', () => {
  it('picks the next tab, wraps around, and skips disabled ones', () => {
    const picked = vi.fn();
    render(
      <div role="tablist" onKeyDown={moveWithArrows}>
        <button role="tab" onClick={() => picked('a')}>
          A
        </button>
        <button role="tab" disabled>
          B
        </button>
        <button role="tab" onClick={() => picked('c')}>
          C
        </button>
      </div>,
    );
    const [a, , c] = screen.getAllByRole('tab') as [HTMLElement, HTMLElement, HTMLElement];
    a.focus();
    fireEvent.keyDown(a, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(c);
    fireEvent.keyDown(c, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(a);
    fireEvent.keyDown(a, { key: 'End' });
    expect(picked.mock.calls.flat()).toEqual(['c', 'a', 'c']);
  });

  it('starts a menu on its first item and only moves', () => {
    const picked = vi.fn();
    render(
      <div ref={focusFirstItem} role="menu" onKeyDown={moveInMenu}>
        <button role="menuitem" onClick={picked}>
          One
        </button>
        <button role="menuitem" onClick={picked}>
          Two
        </button>
      </div>,
    );
    const [one, two] = screen.getAllByRole('menuitem') as [HTMLElement, HTMLElement];
    expect(document.activeElement).toBe(one);
    fireEvent.keyDown(one, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(two);
    expect(picked).not.toHaveBeenCalled();
  });
});

describe('KeepFocus', () => {
  it('gives the focus back once a button that was saving works again', async () => {
    const view = (disabled: boolean) => (
      <>
        <KeepFocus />
        <button disabled={disabled}>Save</button>
      </>
    );
    const { rerender } = render(view(false));
    const save = screen.getByRole('button');
    save.focus();
    save.blur();
    rerender(view(true));
    expect(document.activeElement).toBe(document.body);
    rerender(view(false));
    await waitFor(() => expect(document.activeElement).toBe(save));
  });
});
