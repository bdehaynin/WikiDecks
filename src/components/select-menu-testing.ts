/**
 * Test helpers for `SelectMenu`, the styled dropdown that replaced native
 * `<select>` menus. Import them from component tests only.
 */
import { fireEvent, screen } from '@testing-library/react';

/** Opens the menu named `menu` and picks the option named `option`, as a tap would. */
export function pickMenuOption(menu: string | RegExp, option: string | RegExp) {
  fireEvent.click(screen.getByRole('combobox', { name: menu }));
  fireEvent.click(screen.getByRole('option', { name: option }));
}

/** The text a closed menu shows: its current choice. */
export function menuText(menu: string | RegExp) {
  return screen.getByRole('combobox', { name: menu }).textContent;
}
