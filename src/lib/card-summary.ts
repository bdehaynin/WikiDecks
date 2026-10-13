/** Plain, compact card-face copy. Article leads belong in the inspector. */
export function cardSummary(snippet: string | null | undefined, extract?: string | null): string {
  const clean = (value: string) =>
    value
      .replace(/<[^>]*>/g, ' ')
      .replace(/\[\d+(?:[,–-]\d+)*\]/g, '')
      .replace(/(?:^|\n)\s*(?:[-_*]{3,}|={2,}[^\n]*={2,})\s*(?=\n|$)/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  const text = clean(snippet ?? '') || clean(extract ?? '');
  if (text.length <= 200) return text;
  const firstSentence = text.match(/^.{20,199}?[.!?](?=\s|$)/)?.[0];
  if (firstSentence) return firstSentence;
  const cut = text
    .slice(0, 197)
    .replace(/\s+\S*$/, '')
    .trimEnd();
  return `${cut || text.slice(0, 197)}…`;
}
