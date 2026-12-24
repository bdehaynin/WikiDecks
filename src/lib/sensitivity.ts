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
 * paragraphs), for the most explicit words only. Like every other source this runs at
 * seed/mint time and persists on the stored flag - never at render - so
 * the blur decision always precedes first paint and cards can never flash
 * unblurred.
 *
 * ## The deterministic standard
 *
 * The blur hides adult pictures and very graphic violence, never a topic that
 * is only mentioned. Owner's rule, narrowed on 2026-12-23: it used to hide
 * Joan of Arc ("execution") and the 2000 US election (Al "Gore").
 *
 * - `ADULT`: judged on the title, short description, article categories and
 *   the picture's own file categories.
 * - `GRAPHIC`: what the card is about (its title) or what its picture shows.
 *   A film, a novel or a person that merely deals with violence stays clear.
 * - `NUDE_PHOTO`, `ADULT_PICTURE`, `GRAPHIC_PICTURE`: what Commons calls an explicit or
 *   gruesome photo, for articles whose own words are clinical or neutral
 *   (Pre-ejaculate, Nanjing Massacre). File categories only.
 * - `GRAPHIC_CATEGORIES`: the few article categories that are the graphic
 *   subject itself.
 * - `LEAD`: the lead mentions far more than the card shows, so only the most
 *   explicit words count there.
 *
 * Matching starts at a word start. `Gore` and `Corpse` with a capital are
 * names (Al Gore, Cannibal Corpse) more often than not, so `GORE` only takes
 * the lowercase words.
 *
 * No I/O, no database - everything here is unit-testable in isolation.
 */

const ADULT =
  /\b(?:pornograph|erotic|nudity|nude art|sexual content|sexual acts?\b|sexual intercourse|genital|pedophil|bestiality|strip club|playboy playmate|hentai|snuff film)/i;

const GRAPHIC =
  /\b(?:rape\b|gang rape|mutilat|decapitat|corpses?\b|cadaver|autops|torture|cannibal|executions?\b)/i;

const GORE = /\b(?:gore|corpses?)\b/;

const GRAPHIC_CATEGORIES =
  /^(?:corpses|bog bodies|executions|execution methods|torture|cannibalism|.*\b(?:instruments of torture|torture devices|gore films|splatter films))$/i;

/** Photos of nude people. A painting or a statue of one stays clear (`ARTWORK`). */
const NUDE_PHOTO =
  /^(?:nude|partially nude (?!m[ae]n\b)|(?:[\w -]+ )?photographs of (?:\w+ )?nude|(?:[\w -]+ )?photographs of (?:female toplessness|topless (?:adolescent |pregnant )?(?:women|girls))|topless (?:pregnant )?(?:women|girls|actress))\b(?!.*\b(?:art|statues|sculptures?|paintings|drawings|reliefs|bab(?:y|ies)|beach(?:es)?|calendars|recreation|(?:white|transparent) background)\b)/i;

/** File categories of a painting, a statue or a drawing: the picture is a work of art. */
const ARTWORK = /\b(?:paintings?|sculptures?|statues?|frescos?|engravings)\b/i;

const ADULT_PICTURE =
  /\b(?:erect human|human penis(?:es)?$|human vagina|vulvas?\b|labia\b|scrotums|female human (?:anuses|nipples)|anogenital area|human (?:glans penis|foreskins?)|(?:buried|micro) ?penis|peyronie's disease|(?:bare|naked) (?:(?:fe)?male )?(?:human )?buttocks|vagina interiors|inside vaginas|vaginal (?:intercourse|sex)|anal sex|masturbat|cunnilingus|fellatio|ejaculat|orgy|orgies|dildos?\b|maithuna|(?:breast|rope) bondage|bdsm (?!pride|at |flag)|montages of nude)/i;

const GRAPHIC_PICTURE =
  /\b(?:lynchings|lynching (?:of|postcards)|mass graves?|killing in nanjing|victims of acid|wounded children|dead (?:people|bodies|children|soldiers)|post-?mortem photograph)/i;

/** The band, whose concert photos are not what its name says. */
const BAND = /cannibal corpse/gi;

const LEAD = /\b(?:pornograph|hentai|snuff film)/i;

/** "All non-pornographic films", "anti-pornography groups": the opposite of an adult card. */
const OPPOSED = /\b(?:non|anti)[- ]?pornograph/gi;

/** Known-benign technical phrases, checked before the title is judged. */
const BENIGN_PHRASES = [
  'execution unit',
  'out-of-order execution',
  'speculative execution',
  'execution (computing)',
] as const;

const UNDRESSED_MINOR =
  /^(?!.*\bpartially nude\b)(?=.*\b(?:nude|nudes|nudity|naked|erotic)\b)(?=.*\b(?:adolescents?|teenage(?:rs?)?|girls?|boys?|child|children|minors?|toddlers?)\b)|\btopless (?:adolescent |teenage )?girls\b/i;

/**
 * True for a photo filed under undressed minors: no card may show it, blurred or not. Paintings
 * and statues stay, and so do newborns ("Nude female babies")
 * and shirtless boys ("Topless boys").
 */
export function showsUndressedMinor(fileCategories: readonly string[] | null | undefined) {
  const categories = fileCategories ?? [];
  return (
    categories.some((category) => UNDRESSED_MINOR.test(category)) &&
    !categories.some((category) => ARTWORK.test(category))
  );
}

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
   * Article lead (opening paragraphs), judged for the most explicit words
   * only. Evaluated at seed/mint time with everything else - the stored flag
   * is what renders read.
   */
  extract?: string | null;
}

/** True when the card is adult or shows very graphic violence. */
export function isSensitiveArticle(input: SensitivityInput): boolean {
  const title = input.wikiTitle;
  const description = (input.description ?? '').replace(OPPOSED, '');
  const categories = input.categories ?? [];
  const fileCategories = input.fileCategories ?? [];
  if ([title, description, ...categories, ...fileCategories].some((text) => ADULT.test(text))) {
    return true;
  }
  const benignTitle = BENIGN_PHRASES.some((phrase) => title.toLowerCase().includes(phrase));
  return (
    (!benignTitle && GRAPHIC.test(title)) ||
    GORE.test(description) ||
    categories.some((category) => GRAPHIC_CATEGORIES.test(category)) ||
    (!fileCategories.some((category) => ARTWORK.test(category)) &&
      fileCategories.some((category) => NUDE_PHOTO.test(category))) ||
    fileCategories.some((category) =>
      [GRAPHIC, GORE, ADULT_PICTURE, GRAPHIC_PICTURE].some((signal) =>
        signal.test(category.replace(BAND, '')),
      ),
    ) ||
    LEAD.test((input.extract ?? '').replace(OPPOSED, ''))
  );
}
