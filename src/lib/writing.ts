/** True while the player has a text field or a menu of choices open: no window may cover it. */
export function playerIsWriting(): boolean {
  return Boolean(document.activeElement?.matches('input, textarea, select'));
}
