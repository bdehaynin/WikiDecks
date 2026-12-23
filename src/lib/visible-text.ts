/**
 * lib/visible-text.ts
 * ---------------------------------------------------------------------------
 * Text players write, without the characters nobody can see: zero-width spaces,
 * direction marks, blank fillers. With them a guild could carry another guild's
 * exact name, or none at all, and a refused word could hide between two letters.
 * Emoji keep their joiners and variants; line breaks and tabs stay.
 */

const PICTURE = String.raw`\p{Extended_Pictographic}`;

const HIDDEN = new RegExp(
  [
    // Control and format characters, except tab, line breaks and the emoji joiner.
    String.raw`(?![\t\n\r\u200D])[\p{Cc}\p{Cf}]`,
    // Letters that are drawn as nothing.
    String.raw`[\u034F\u115F\u1160\u2800\u3164\uFFA0]`,
    // The joiner anywhere but between two emoji.
    String.raw`(?<![${PICTURE}\p{Emoji_Modifier}\uFE0F])\u200D`,
    String.raw`\u200D(?!${PICTURE})`,
    // A variant mark after anything but an emoji, a digit, # or *.
    String.raw`(?<![${PICTURE}\d#*])[\uFE00-\uFE0F]`,
  ].join('|'),
  'gu',
);

/** The text with its invisible characters removed and its ends trimmed. */
export function visibleText(text: string): string {
  return text.replace(HIDDEN, '').trim();
}
