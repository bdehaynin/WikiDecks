import type { KeyboardEvent } from 'react';

const STEPS: Record<string, number> = {
  ArrowRight: 1,
  ArrowDown: 1,
  ArrowLeft: -1,
  ArrowUp: -1,
};

/**
 * Arrow keys, Home and End inside a group of tabs, radios or menu items, as
 * the group's role promises. Put it on the element that holds the role.
 * Moving picks the tab or radio it lands on, as in the browser's own radios;
 * `pick: false` only moves (a menu, or a list that closes on a choice).
 */
export function moveWithArrows(event: KeyboardEvent<HTMLElement>, { pick = true } = {}) {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
  const items = [
    ...event.currentTarget.querySelectorAll<HTMLElement>(
      '[role="tab"], [role="radio"], [role="menuitem"]',
    ),
  ].filter((item) => !(item as HTMLButtonElement).disabled);
  const index = items.indexOf(document.activeElement as HTMLElement);
  if (index < 0) return;
  let next: number;
  if (event.key === 'Home') next = 0;
  else if (event.key === 'End') next = items.length - 1;
  else if (STEPS[event.key]) next = (index + STEPS[event.key]! + items.length) % items.length;
  else return;
  event.preventDefault();
  const target = items[next]!;
  target.focus();
  if (pick && next !== index) target.click();
}

/** Escape closes the menu elsewhere; the focus goes back to the button that opened it. */
export function moveInMenu(event: KeyboardEvent<HTMLElement>) {
  if (event.key === 'Escape') {
    event.currentTarget.parentElement
      ?.querySelector<HTMLElement>('[aria-haspopup="menu"]')
      ?.focus({ preventScroll: true });
  }
  moveWithArrows(event, { pick: false });
}

/** A menu opened from the keyboard starts on its first item. Use it as the menu's `ref`. */
export function focusFirstItem(menu: HTMLElement | null) {
  menu
    ?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')
    ?.focus({ preventScroll: true });
}
