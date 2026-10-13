/** Plain, compact card-face copy. Article leads belong in the inspector. */
export function cardSummary(snippet: string | null | undefined, extract?: string | null): string {
  const decodeEntities = (value: string) =>
    value
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&apos;|&#0?39;/gi, "'")
      .replace(/&#(x[\da-f]+|\d+);/gi, (entity, code: string) => {
        const point =
          code[0]?.toLowerCase() === 'x' ? Number.parseInt(code.slice(1), 16) : Number(code);
        if (!Number.isInteger(point) || point < 0 || point > 0x10ffff) return entity;
        try {
          return String.fromCodePoint(point);
        } catch {
          return entity;
        }
      });
  const clean = (value: string) =>
    decodeEntities(value.replace(/<[^>]*>/g, ' '))
      .replace(/\[\d+(?:[,–-]\d+)*\]/g, '')
      .replace(/(?:^|\n)\s*(?:[-_*]{3,}|={2,}[^\n]*={2,})\s*(?=\n|$)/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  const text = clean(snippet ?? '') || clean(extract ?? '');
  const firstSentence = text.match(/^.{20,199}?[.!?](?=\s|$)/)?.[0];
  if (firstSentence) return firstSentence;
  if (text.length <= 200) return text;
  const cut = text
    .slice(0, 197)
    .replace(/\s+\S*$/, '')
    .trimEnd();
  return `${cut || text.slice(0, 197)}…`;
}
