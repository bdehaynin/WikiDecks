/**
 * lib/typing.ts
 * ---------------------------------------------------------------------------
 * Japanese, Chinese and Korean keyboards build each word in a small window of
 * their own, where Enter, Escape and the arrows pick or drop a spelling. Those
 * key presses reach the page too, and must not send, open or close anything.
 */

/** Whether this key press belongs to a word still being put together. */
export function isComposing(event: { nativeEvent: KeyboardEvent }): boolean {
  // Safari ends the word just before the Enter that confirmed it, and only
  // marks that key press with the old code 229.
  return event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229;
}
