export const MAX_BLOCKED_WORDS = 200;
export const MAX_BLOCKED_WORD_LENGTH = 40;

export function normalizeWord(value: string): string {
  return value.normalize('NFKD').replace(/\p{M}/gu, '').toLocaleLowerCase('en').trim();
}

export function parseBlockedWords(value: unknown): string[] {
  if (!Array.isArray(value) || !value.every((word) => typeof word === 'string')) {
    throw new Error('Blocked words must be a list of words.');
  }
  const words: string[] = [];
  for (const entry of value as string[]) {
    for (const token of entry
      .normalize('NFKC')
      .split(/[^\p{L}\p{N}]+/u)
      .filter(Boolean)) {
      if ([...token].length > MAX_BLOCKED_WORD_LENGTH)
        throw new Error('A blocked word cannot exceed 40 characters.');
      const word = normalizeWord(token);
      if (!words.includes(word)) words.push(word);
      if (words.length > MAX_BLOCKED_WORDS) throw new Error('Maximum 200 blocked words.');
    }
  }
  return words;
}

export function matchesBlockedWords(
  words: readonly string[],
  ...texts: (string | null | undefined)[]
): boolean {
  if (!words.length) return false;
  const wanted = new Set(words.map(normalizeWord));
  return texts.some((text) =>
    normalizeWord(text ?? '')
      .split(/[^\p{L}\p{N}]+/u)
      .some((word) => wanted.has(word)),
  );
}
