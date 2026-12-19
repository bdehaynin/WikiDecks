/**
 * lib/card-monogram.ts
 * ---------------------------------------------------------------------------
 * The letter an imageless card shows as its artwork. Kept apart from the
 * card component so small views (trade thumbnails) can use it alone.
 */

/**
 * The first letter or digit of the title, skipping a leading "The", "A" or
 * "An".
 */
export function artworkMonogram(label: string): string {
  const words = label.trim().split(/\s+/);
  const lead = words.length > 1 && /^(the|a|an)$/i.test(words[0] ?? '') ? words.slice(1) : words;
  const letter = lead.join(' ').match(/[\p{L}\p{N}]/u)?.[0];
  return letter ? letter.toLocaleUpperCase('en') : '';
}
