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
 *   gruesome photo, for articles whose own words are clinical or neutral (Pre-ejaculate, Nanjing
 *   Massacre). File categories only, and never a painting, a diagram or a logo (`NOT_A_PHOTO`).
 * - `SEX_ACT`: the act itself, whether photographed or drawn.
 * - `NAMED_BODY`, `NAMED_NUDE`: the same, read from the picture's file name.
 * - `GRAPHIC_CATEGORIES`: the few article categories that are the graphic
 *   subject itself.
 * - `LEAD`: the lead mentions far more than the card shows, so only its first sentence and the
 *   most explicit words count.
 * - `ONLY_ABOUT`, `ONLY_NAMED`: categories that name the subject without showing it.
 *
 * Matching starts at a word start. `Gore` and `Corpse` with a capital are
 * names (Al Gore, Cannibal Corpse) more often than not, so `GORE` only takes
 * the lowercase words.
 *
 * No I/O, no database - everything here is unit-testable in isolation.
 */

import { isWithheldPicture } from './article-images';

const ADULT =
  /\b(?:pornograph|erotic|nudity|nude art|sexual content|sexual acts?\b|sexual intercourse|genital|pedophil|bestiality|strip club|playboy playmate|hentai\b|pink films?\b|snuff film)/i;

const GRAPHIC =
  /\b(?:rape\b|gang rape|mutilat|decapitat|corpses?\b|cadaver|autops|torture|cannibal|executions?\b)/i;

/** Gore, or a card whose subject is a corpse: a coffin or a shroud only names one. */
const GORE =
  /\bgore\b|^(?:(?!(?:for|of|in|to|which|a|by|from)\b)[\w-]+ ){0,3}corpses?\b|^Corpse\b|\b(?:containing (?:[\w-]+ ){0,4}|decaying |whose )corpses?\b/;

/**
 * Article categories that mention an adult subject without the card showing one: films about the
 * trade, people convicted of it, those who fight it, and the portraits of writers.
 */
const ONLY_ABOUT =
  /\babout (?:child )?(?:pornograph|pedophil|snuff|erotic)|\b(?:convicted of|anti|against|opposition to|victims of)\b|activis|genital mutilation|\bnudity in television\b|\berotic(?:a)? (?:fiction )?(?:writers|poets)\b|\b(?:laws?|legislation|case law|offen[cs]es|crimes?|scandals?|ethics|studies)\b/i;

/** A work or an institution with a graphic word in its name: a song, a band, a committee, a law. */
/** Covers that often are as gory as the title. */
const GORY_COVER = /cannibal corpse|^autopsy \(band\)|\b(?:goregrind|grindcore)\b/i;
const ONLY_NAMED =
  /\b(?:albums|songs|singles|ballads|musical (?:groups|duos|trios|quartets|quintets)|bands|episodes|organi[sz]ations|committees|conventions|treaties|legislation|case law|radio programs|instruction set|computing|philosophy of law)\b/i;

const GRAPHIC_CATEGORIES =
  /^(?:corpses|bog bodies|executions|execution methods|torture|cannibalism|.*\b(?:instruments of torture|torture devices|gore films|splatter films))$/i;

/** Photos of nude people. A painting or a statue of one stays clear (`ARTWORK`). */
const NUDE_PHOTO =
  /^(?:nude|partially nude (?!m[ae]n\b)|(?:[\w -]+ )?photographs of (?:\w+ )?nude|(?:[\w -]+ )?photographs of (?:female toplessness|topless (?:adolescent |pregnant )?(?:women|girls))|topless (?:pregnant )?(?:women|girls|actress))\b(?!.*\b(?:art|statues|sculptures?|paintings|drawings|reliefs|bab(?:y|ies)|beach(?:es)?|calendars|recreation|(?:white|transparent) background)\b)/i;

/** File categories of a painting, a statue or a drawing: the picture is a work of art. */
const ARTWORK = /\b(?:paintings?|sculptures?|statues?|frescos?|engravings)\b/i;

/** Art, diagrams, logos, printed pages and medical scenes: they name the body without showing it. */
const NOT_A_PHOTO =
  /\b(?:paintings?|sculptures?|statues?|frescos?|engravings|woodcuts|drawings|pottery|diagrams|pictograms|symbols|logos|textlogo|valid svg|svg|gray's anatomy|anatomy of the|standard anatomical position|microscopic images|histopathology|title pages|hathitrust|sex machines museum|mammography|breast pumps|dog)\b/i;

/** Old pictures of an execution: a miniature, a print, a history painting. */
const GRAPHIC_ART = /\b(?:in art|miniatures?|mosaics|illustrations)\b/i;

/** The act itself, blurred as a drawing too. */
const SEX_ACT =
  /\b(?:vaginal (?:intercourse|sex)|anal sex|cunnilingus|fellatio|ejaculat|orgy\b|oral intake of semen|masturbating|(?:fe)?male masturbation(?! toys))/i;

const ADULT_PICTURE =
  /\b(?:erect human|human penis(?:es)?$|human vaginas?|vulvas?\b|labia\b|scrotums|female human (?:anuses|nipples)|anogenital area|human (?:glans penis|foreskins?)|(?:buried|micro) ?penis|peyronie's disease|(?:bare|naked) (?:(?:fe)?male )?(?:human )?buttocks|vagina interiors|inside vaginas|dildos?\b|maithuna|(?:breast|rope) bondage|bdsm (?!pride|at |flag|aftercare|furniture|cages)|montages of nude|photographs of nude adult|orientalist nude photographs|femdom|topless porn|clothed (?:fe)?male people with nude)/i;

const GRAPHIC_PICTURE =
  /\b(?:lynchings|lynching (?:of|postcards|victims)|death by hanging|deceased bab(?:y|ies)|gunshot wounds|mass graves?|killing in nanjing|victims of acid|wounded children|dead (?:people|bodies|children|soldiers)|post-?mortem photograph)/i;

/**
 * What the picture's own file name says, for pictures Commons files under nothing telling and for
 * those only Wikipedia hosts. Whole phrases only: "naked" and "nude" alone are mostly film posters
 * and album covers.
 */
const NAMED_BODY =
  /\b(?:(?:erect|glans|webbed|micro)[ -](?:human )?penis|(?:human|female|male|biological) (?:penis|vulva|vagina|scrotum|buttocks|nipples?)|weibliche brust|erotic (?:scenes?|sculptures?)|(?:close-?up|photo) of (?:a )?(?:female )?(?:breasts?|nipples?|penis|vulva))\b/i;
const NAMED_NUDE =
  /\b(?:nude|naked|topless) (?:school)?(?:wom[ae]n|girls?|boys?|children|people)\b|\b(?:wom[ae]n|girls?|boys?|children|people) (?:\w+ ){0,2}(?:nude|naked)\b/i;
const NAMED_OTHERWISE =
  /\.svg\b|\b(?:poster|cover|film|movie|album|dvd|vhs|logo|titles?|single|band|diagram|drawing|scheme|anatomy|micrograph|gram stain|museum|statue|sculptur\w*|figurines?|painting|oil on|art project|cafe)\b/i;

/** Article categories that say the subject is a book of nude photographs. */
const NUDE_BOOK = /^(?:books of nude photography|nude photography showing)/i;

function namedAsAdult(fileName: string, wikiTitle: string): boolean {
  const name = fileName.replace(/_/g, ' ');
  if (NAMED_OTHERWISE.test(name)) return false;
  if (NAMED_BODY.test(name)) return true;
  const nude = NAMED_NUDE.exec(name)?.[0].toLowerCase();
  // "Live Nude Girls": the file is named after a work, not after what it shows.
  return Boolean(nude && !wikiTitle.toLowerCase().includes(nude));
}

/**
 * File categories with a graphic word that say nothing of what the picture shows: bands, a myth,
 * a boot protocol, and the portraits of people who were executed.
 */
const GRAPHIC_IN_NAME =
  /cannibal corpse|fine young cannibals|corpse paint|preboot execution|rape of (?:europa|the )|\bcentury executions|victims of torture|autopsy instruments/gi;

/** File categories with an adult word on a picture that is not one. */
const ADULT_IN_NAME = /graffiti|\blogos\b|\blaws?\b|\banti[- ]|early christian/i;

/** Photos Commons may file under nothing telling: "Corpse of George Hughes, Sherman, Texas.jpg". */
const NAMED_GRAPHIC =
  /^(?!.*\b(?:memorial|monument|plaque|cemetery|museum|map|bribe)\b).*\b(?:corpses? of|dead bodies|dead infant|execution video|lynching(?: of|\d*\.)|body at the)/i;

const LEAD = /\b(?:pornograph|hentai\b|snuff film)/i;

/** What the subject is. Further on, the lead also names a band, a law or an old job. */
const FIRST_SENTENCE = /^[\s\S]*?[\p{L}\d)"”']{2}\.(?=\s|$)/u;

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
  /** Name of the picture's file ("Closeup of female breast.jpg"), judged by whole phrases. */
  fileName?: string | null;
  /**
   * Article lead (opening paragraphs), judged for the most explicit words
   * only. Evaluated at seed/mint time with everything else - the stored flag
   * is what renders read.
   */
  extract?: string | null;
}

/** True when the card is adult or shows very graphic violence. */
export function isSensitiveArticle(input: SensitivityInput): boolean {
  // A card imported before these were refused may still hold one: never clear its blur.
  if (input.fileName && isWithheldPicture(input.fileName)) return true;
  const title = input.wikiTitle;
  const description = (input.description ?? '').replace(OPPOSED, '');
  const categories = input.categories ?? [];
  const fileCategories = input.fileCategories ?? [];
  const subjects = categories
    .filter((category) => !ONLY_ABOUT.test(category))
    .map((category) => category.replace(OPPOSED, ''));
  const shown = fileCategories.filter((category) => !ADULT_IN_NAME.test(category));
  if ([title, description, ...subjects, ...shown].some((text) => ADULT.test(text))) return true;
  const covers = categories.filter((category) => /\balbums$/i.test(category));
  if (
    /\balbum by (?:Cannibal Corpse|Autopsy)\b/.test(description) ||
    covers.some((c) => GORY_COVER.test(c))
  ) {
    return true;
  }
  if (categories.some((category) => NUDE_BOOK.test(category))) return true;
  const photo =
    !fileCategories.some((category) => NOT_A_PHOTO.test(category)) &&
    // A scanned work of art, unless Commons says it is an old photograph.
    (!fileCategories.includes('Artworks digital representation of 2D work') ||
      fileCategories.some((category) => /photograph/i.test(category)));
  if (photo && input.fileName) {
    if (namedAsAdult(input.fileName, title)) return true;
    if (NAMED_GRAPHIC.test(input.fileName) && !NAMED_OTHERWISE.test(input.fileName)) return true;
  }
  if (photo && showsUndressedMinor(fileCategories)) return true;
  const benignTitle =
    BENIGN_PHRASES.some((phrase) => title.toLowerCase().includes(phrase)) ||
    (categories.some((category) => ONLY_NAMED.test(category)) &&
      !categories.some((category) => GORY_COVER.test(category)));
  const lead = (input.extract ?? '').replace(OPPOSED, '');
  return (
    (!benignTitle && GRAPHIC.test(title)) ||
    GORE.test(description) ||
    categories.some((category) => GRAPHIC_CATEGORIES.test(category)) ||
    (photo &&
      fileCategories.some(
        (category) =>
          NUDE_PHOTO.test(category) ||
          ADULT_PICTURE.test(category) ||
          GRAPHIC_PICTURE.test(category),
      )) ||
    fileCategories.some((category) => SEX_ACT.test(category)) ||
    (photo &&
      !fileCategories.some((category) => GRAPHIC_ART.test(category)) &&
      fileCategories
        .map((category) => category.replace(GRAPHIC_IN_NAME, ''))
        .some((category) => GRAPHIC.test(category) || GORE.test(category))) ||
    LEAD.test(FIRST_SENTENCE.exec(lead)?.[0] ?? lead)
  );
}
