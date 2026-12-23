/**
 * lib/visible-text.ts
 * ---------------------------------------------------------------------------
 * Text players write, without the characters nobody can see: zero-width spaces,
 * direction marks, blank fillers. With them a guild could carry another guild's
 * exact name, or none at all, and a refused word could hide between two letters.
 * Emoji keep their joiners and variants, and so do the scripts that spell with
 * joiners; line breaks and tabs stay.
 */

const PICTURE = String.raw`\p{Extended_Pictographic}`;

/** Scripts whose words change shape or meaning with a joiner. */
const JOINED = [
  'Arabic',
  'Syriac',
  'Devanagari',
  'Bengali',
  'Gurmukhi',
  'Gujarati',
  'Oriya',
  'Tamil',
  'Telugu',
  'Kannada',
  'Malayalam',
  'Sinhala',
  'Khmer',
  'Myanmar',
  'Mongolian',
]
  .map((script) => String.raw`\p{Script=${script}}`)
  .join('');

/**
 * What stays is matched first, in the group, so what is left to match is hidden.
 * No lookbehind here: Safari before 16.4 refuses the whole script over one.
 */
const KEPT_OR_HIDDEN = new RegExp(
  [
    '(',
    // The flags of England, Scotland and Wales end in invisible letters.
    String.raw`\u{1F3F4}[\u{E0020}-\u{E007E}]+\u{E007F}|`,
    // An emoji with its variant, skin tone and the joiner to the next emoji.
    String.raw`[${PICTURE}\d#*][\uFE00-\uFE0F]?\p{Emoji_Modifier}?(?:\u200D(?=${PICTURE}))?|`,
    String.raw`[${JOINED}][\u200C\u200D](?=[${JOINED}])`,
    ')|',
    // Control and format characters, except tab and line breaks.
    String.raw`(?![\t\n\r])[\p{Cc}\p{Cf}]|`,
    // Letters that are drawn as nothing, and variant marks on their own.
    String.raw`[\u034F\u115F\u1160\u2800\u3164\uFFA0\uFE00-\uFE0F]`,
  ].join(''),
  'gu',
);

/** The text with its invisible characters removed and its ends trimmed. */
export function visibleText(text: string): string {
  return text.replace(KEPT_OR_HIDDEN, (_, kept?: string) => kept ?? '').trim();
}
