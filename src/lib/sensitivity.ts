/**
 * lib/sensitivity.ts
 * ---------------------------------------------------------------------------
 * Sensitive-topic detection for moderation blur.
 *
 * Wikipedia exposes no content-rating API, so the seed flags articles with
 * a conservative keyword heuristic over the article's own metadata: its
 * canonical title, short description and category names. A hit on any
 * adult or graphic signal marks the card `isSensitive`, and only flagged
 * cards ever blur under the blur switch.
 *
 * Conservative by design: matching is substring-based over a tight signal
 * list (explicit adult/graphic terms, not merely clinical ones — `Heart`
 * and `Brain` stay unflagged), so mainstream catalogue articles never
 * blur. Recomputed on every re-seed from live metadata.
 *
 * No I/O, no database — everything here is unit-testable in isolation.
 */

/** Adult-content signals (explicit sexual content, never clinical anatomy). */
const ADULT_SIGNALS = [
  'pornograph',
  'erotic',
  'nudity',
  'nude ',
  'nude art',
  'sexual content',
  'sexual act',
  'sexual intercourse',
  'genital',
  'rape',
  'incest',
  'pedophil',
  'bestiality',
  'prostitut',
  'strip club',
  'playboy',
  'hentai',
] as const;

/** Graphic-content signals (gore, corpses, executions). */
const GRAPHIC_SIGNALS = [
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

const SENSITIVE_SIGNALS: readonly string[] = [...ADULT_SIGNALS, ...GRAPHIC_SIGNALS];

export interface SensitivityInput {
  wikiTitle: string;
  description?: string | null;
  categories?: readonly string[] | null;
}

/**
 * True when the article's own metadata carries an adult or graphic signal.
 * Case-insensitive substring matching over title, description and category
 * names — the same fields the seed already persists per card.
 */
export function isSensitiveArticle(input: SensitivityInput): boolean {
  const haystacks = [input.wikiTitle, input.description ?? '', ...(input.categories ?? [])].map(
    (entry) => entry.toLowerCase(),
  );
  return SENSITIVE_SIGNALS.some((signal) => haystacks.some((text) => text.includes(signal)));
}
