/**
 * lib/sensitivity.ts
 * ---------------------------------------------------------------------------
 * Sensitive-topic detection for moderation blur.
 *
 * Wikipedia exposes no content-rating API, so the seed flags articles with
 * a conservative keyword heuristic over the article's own metadata: its
 * canonical title, short description and category names. A hit marks the
 * card `isSensitive`, and only flagged cards ever blur under the blur
 * switch.
 *
 * A fourth source feeds the same matcher: the image file-page categories
 * (`getFilePageCategories` in `lib/wikipedia.ts` reads `prop=categories`
 * on the `File:` page, Commons-first). File categories judge the picture
 * actually shown, article metadata judges the topic; a hit on any source
 * flags the card (logical OR).
 *
 * A fifth source is the article lead itself (`Card.extract`, the opening
 * paragraphs): a clean title can sit above a graphic body, so the lead is
 * judged with the same signals. Like every other source this runs at
 * seed/mint time and persists on the stored flag - never at render - so
 * the blur decision always precedes first paint and cards can never flash
 * unblurred.
 *
 * ## The deterministic standard
 *
 * Matching is case-insensitive with word-start anchoring (a leading `\b`),
 * in two classes:
 *
 * - Prefix stems (`PREFIX_SIGNALS`): explicit adult/graphic stems such as
 *   `pornograph` or `corpse`. These match word forms (`pornography`,
 *   `corpses`) but never mid-word accidents.
 * - Whole words (`WORD_SIGNALS`): short signals that also occur inside
 *   innocent words (`rape` in `rapeseed`). These require both boundaries.
 *
 * A per-field exclusion list (`BENIGN_PHRASES`) carves out known-benign
 * technical phrases (`execution unit`) before matching, so mainstream
 * computing articles never blur. Exclusions apply per metadata field: a
 * flagged category still counts even when the title is excluded.
 *
 * Conservative by design: clinical anatomy (`Heart`, `Brain`) carries no
 * signal, so mainstream catalogue articles never blur. Recomputed on every
 * re-seed and every on-demand mint from live metadata.
 *
 * No I/O, no database - everything here is unit-testable in isolation.
 */

/** Explicit adult/graphic stems: match from a word start, any ending. */
const PREFIX_SIGNALS = [
  'pornograph',
  'erotic',
  'nudity',
  'nude art',
  'sexual content',
  'sexual act',
  'sexual intercourse',
  'genital',
  'incest',
  'pedophil',
  'bestiality',
  'prostitut',
  'strip club',
  'playboy',
  'hentai',
  'gore',
  'mutilat',
  'decapitat',
  'corpse',
  'cadaver',
  'autopsy',
  'execution',
  'torture',
  'snuff film',
  'cannibal',
] as const;

/** Short signals that also live inside innocent words: match whole only. */
const WORD_SIGNALS = ['rape'] as const;

/**
 * Known-benign phrases that would otherwise trip a stem. Checked per
 * metadata field before matching, so a flagged category on the same card
 * still counts.
 */
const BENIGN_PHRASES = [
  'execution unit',
  'out-of-order execution',
  'speculative execution',
  'execution (computing)',
] as const;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const PREFIX_PATTERN = new RegExp(`\\b(?:${PREFIX_SIGNALS.map(escapeRegExp).join('|')})`, 'i');
const WORD_PATTERN = new RegExp(`\\b(?:${WORD_SIGNALS.map(escapeRegExp).join('|')})\\b`, 'i');

export interface SensitivityInput {
  wikiTitle: string;
  description?: string | null;
  categories?: readonly string[] | null;
  /**
   * Image file-page categories (no `Category:` prefix), when the card has
   * Wikipedia-sourced art. Judged with the same signals: a sensitive file
   * category flags the card even when the article metadata is clean.
   */
  fileCategories?: readonly string[] | null;
  /**
   * Article lead (opening paragraphs). A clean title can sit above a
   * graphic body, so the lead is judged too. Evaluated at seed/mint time
   * with everything else - the stored flag is what renders read.
   */
  extract?: string | null;
}

/**
 * True when the article's own metadata carries an adult or graphic signal.
 * Case-insensitive word-anchored matching over title, description and
 * category names - the same fields the seed already persists per card.
 */
export function isSensitiveArticle(input: SensitivityInput): boolean {
  const haystacks = [
    input.wikiTitle,
    input.description ?? '',
    ...(input.categories ?? []),
    ...(input.fileCategories ?? []),
    input.extract ?? '',
  ];
  return haystacks.some((text) => {
    const lower = text.toLowerCase();
    if (BENIGN_PHRASES.some((phrase) => lower.includes(phrase))) return false;
    return PREFIX_PATTERN.test(text) || WORD_PATTERN.test(text);
  });
}
