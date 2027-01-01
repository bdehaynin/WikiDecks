/**
 * Words that end with a period without ending the sentence. Wikipedia short
 * descriptions are full of them: "compiled c. 1340", "(b. 1973)", "St. Hildegard".
 * "etc." is left out on purpose: it usually does end the sentence.
 */
const ABBREVIATIONS = new Set(
  (
    'c ca cf b d r fl approx est mr mrs ms dr st ste mt ft jr sr vs no nos inc ltd co bros ' +
    'gen col lt sgt capt cmdr adm gov sen rep rev prof hon ave blvd rd vol ed eds pp op pt ' +
    'jan feb mar apr jun jul aug sep sept oct nov dec'
  ).split(' '),
);

/** True when the period that ends `before` belongs to an abbreviation or an initial. */
function endsWithAbbreviation(before: string): boolean {
  const word = /([\p{L}.]+)\.$/u.exec(before)?.[1] ?? '';
  if (!word) return false;
  // Initials and dotted abbreviations: "J.", "U.S.", "e.g.", "A.T.O.M.".
  if (/^\p{L}$/u.test(word) || /^(?:\p{L}\.)+\p{L}$/u.test(word)) return true;
  return ABBREVIATIONS.has(word.toLowerCase());
}

/**
 * The first sentence of `text`, between 20 and 200 characters, or null. A period
 * after an abbreviation or an initial, or one followed by a lowercase word, does
 * not end the sentence.
 */
function firstSentenceOf(text: string): string | null {
  const ends = /[.!?](?=\s|$)/g;
  let match: RegExpExecArray | null;
  while ((match = ends.exec(text))) {
    const end = match.index + 1;
    if (end > 200) return null;
    if (end < 21) continue;
    const sentence = text.slice(0, end);
    const next = text.slice(end).trimStart();
    if (match[0] === '.' && (endsWithAbbreviation(sentence) || /^\p{Ll}/u.test(next))) continue;
    return sentence;
  }
  return null;
}

const GLUED_SENTENCE =
  /(\p{L}{4}\.)(?=(?:The|In|On|At|As|It|He|She|They|His|Her|Its|Their|This|These|There|After|During|From|For|By|With|When|While|An?) \S)/gu;

/**
 * Wikipedia's plain text drops pronunciations and leaves their brackets behind:
 * "id Software LLC () is an American video game developer". Also what is left of
 * a bracket that lost only its start, "(; born 1950)", the gap before a comma
 * where something was dropped, the comma left behind twice ("Parma, , Ohio"), and
 * the odd "[[link]]" or ''italics''. A line break it lost gets its space back ("include:Ayumu",
 * "Japan.As of 2024"), but only where no name is written that way ("Nier:Automata").
 */
export function withoutEmptyBrackets(text: string): string {
  return (
    text
      .replace(/\s+\([\s;,]*\)/g, '')
      .replace(/\(\s*[;,]\s*/g, '(')
      .replace(/([\p{L}\d)"”]) +([,.])(?=\s(?!\s*\.)|$)/gu, '$1$2')
      // "Kufr Khall,, is a town": nothing is left of what stood between the commas.
      .replace(/^([^,\n]{1,80}),\s*,\s+(?=(?:is|was|are|were)\s)/, '$1 ')
      .replace(/,(?:\s*,)+/g, ',')
      .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1')
      .replace(/(^|[^\p{L}\d'])('{2,3})(?=[^\s'])(.*?\S)\2/gu, '$1$3')
      .replace(/(^|[^\p{L}])(\p{Ll}{2,}:)(?=\p{Lu})/gu, '$1$2 ')
      .replace(GLUED_SENTENCE, '$1 ')
  );
}

/**
 * Where a description-style summary may end: the clause that follows only adds detail.
 * Only a cut that leaves at least 12 characters is taken.
 */
const DESCRIPTOR_ENDS = /,\s|;\s|\s(?:that|which|who|whose|where)\s/g;

/**
 * Wikipedia's short descriptions read "Mountain in Namibia", and most cards show one. An
 * article without one falls back to its first sentence, "El Escondido is a volcano of the
 * Central Ranges…", which reads as a different kind of text beside them. When that sentence
 * defines its subject ("… is a / was an / are the …"), keep only what follows, in the short
 * description's style: "Volcano of the Central Ranges of the Colombian Andes in the department
 * of Caldas". Anything else ("On 26 December 2004, …") stays as it is.
 */
export function descriptorOf(sentence: string): string | null {
  const match = /^(\S.{0,99}?)\s(?:is|was|are|were)\s(?:an?|the)\s+(\S.*?)\.?$/u.exec(sentence);
  // "The film, which is a sequel, …": the copula belongs to an aside, not to the subject.
  if (!match || /[,;(]|\b(?:which|who|that|where)\b/i.test(match[1]!)) return null;
  let rest = match[2]!;
  for (const end of rest.matchAll(DESCRIPTOR_ENDS)) {
    if (end.index >= 12) {
      rest = rest.slice(0, end.index);
      break;
    }
  }
  rest = rest.replace(/[\s,;:]+$/, '');
  if (rest.length < 3) return null;
  return rest[0]!.toLocaleUpperCase('en') + rest.slice(1);
}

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
    withoutEmptyBrackets(decodeEntities(value.replace(/<[^>]*>/g, ' ')))
      .replace(/\[\d+(?:[,–-]\d+)*\]/g, '')
      .replace(/(?:^|\n)\s*(?:[-_*]{3,}|={2,}[^\n]*={2,})\s*(?=\n|$)/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  const found = clean(snippet ?? '') || clean(extract ?? '');
  // "Indian politician (1949-2009": some descriptions were written without the last bracket.
  const text = /\([^()…]{1,60}$/.test(found) ? `${found})` : found;
  const firstSentence = firstSentenceOf(text);
  if (firstSentence) return descriptorOf(firstSentence) ?? firstSentence;
  if (text.length <= 200) return text;
  const cut = text
    .slice(0, 197)
    .replace(/\s+\S*$/, '')
    .trimEnd();
  return `${cut || text.slice(0, 197)}…`;
}
