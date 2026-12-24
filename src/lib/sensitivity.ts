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
 * actually shown, article metadata judges the topic. An adult or gory picture
 * always flags the card. Words alone only make a card suspect: a picture that
 * is plainly harmless (a map, a logo, a portrait) clears it, unless the title
 * or the person is the adult subject itself (`pictureSaysHarmless`).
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

import { isKnownExplicitPicture, isWithheldPicture } from './article-images';

const ADULT =
  /\b(?:pornograph|erotic|nudity|nude art|sexual content|sexual acts?\b|sexual intercourse|genital|pedophil|bestiality|zoophilia|strip club|playboy playmate|hentai\b|pink films?\b|snuff film)/i;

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
  /\babout (?:[\w-]+ )?(?:child )?(?:pornograph|pedophil|snuff|erotic)|\b(?:convicted of|anti|against|opposition to|victims of)\b|activis|genital mutilation|\bnudity in television\b|\berotic(?:a)? (?:fiction )?(?:writers|poets)\b|\b(?:laws?|legislation|case law|offen[cs]es|crimes?|scandals?|ethics|studies)\b/i;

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
  /\b(?:paintings?|sculptures?|statues?|frescos?|engravings|woodcuts|drawings|pottery|diagrams|pictograms|symbols|logos|textlogo|valid svg|svg|gray's anatomy|anatomy of the|standard anatomical position|microscopic images|histopathology|title pages|hathitrust|sex machines museum|mammography|breast pumps|dog|nude mice|works by)\b/i;

/** Old pictures of an execution: a miniature, a print, a history painting. */
const GRAPHIC_ART = /\b(?:in art|miniatures?|mosaics|illustrations)\b/i;

/** The act itself, blurred as a drawing too. */
const SEX_ACT =
  /\b(?:vaginal (?:intercourse|sex)|anal sex|cunnilingus|(?:auto)?fellatio|ejaculat|orgy\b|oral intake of semen|masturbating|(?:fe)?male masturbation(?! toys))/i;

const ADULT_PICTURE =
  /\b(?:erect human|human penis(?:es)?$|human vaginas?|vulvas?\b|labia\b|scrotums|female human (?:anuses|nipples)|anogenital area|human (?:glans penis|foreskins?)|(?:buried|micro) ?penis|peyronie's disease|(?:bare|naked) (?:(?:fe)?male )?(?:human )?buttocks|vagina interiors|inside vaginas|dildos?\b|maithuna|(?:breast|rope) bondage|bdsm (?!pride|at |flag|aftercare|furniture|cages)|montages of nude|photographs of nude adult|orientalist nude photographs|femdom|topless porn|clothed (?:fe)?male people with nude|women with breast implants|before-and-after photographs of breast|breast reconstruction|paget's disease of the breast|nipple piercings|nudes by|nudist events|topless female people|penile fracture|vaginal evisceration|female toplessness in|surface anatomy of female breasts|before-and-after photographs of mammaplasty|breast after mastectomy|accessory breasts|areolar glands?$|neovagina|autocunnilingus|crotchless|vaginal discharge|vulvodynia|lumpectomy|ptosis \(breasts\)|capsular contracture|world naked (?:bike ride|gardening)|(?:fournier|gas) gangrene|topless (?:fe)?male humans|naked yoga)/i;

const GRAPHIC_PICTURE =
  /\b(?:lynchings|lynching (?:of|postcards|victims?\b)|death by hanging|deceased bab(?:y|ies)|gunshot wounds|mass graves?|killing in nanjing|exhumations of|war wounds|wound dehiscence|self harm wounds|murders of children|victims of acid|dead (?:people|bodies|children|soldiers)|post-?mortem photograph|beheading of (?!.*\b(?:st\.?|saints?|john|paul|in art|by)\b)|mass shooting$)/i;

/** The map, the headline or the memorial of a lynching or a mass grave, which shows no body. */
const ONLY_RECALLS =
  /\b(?:maps?|headlines?|cartoons?|memorials?|monuments?|markers?|headstones?|tombstones?|sites?|funeral|cemeter(?:y|ies)|plaques?|baby home)\b/i;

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
  /exit gore|\bgore signs|cannibal corpse|fine young cannibals|corpse paint|preboot execution|rape of (?:europa|the )|\bcentury executions|victims of torture|autopsy instruments|rape of belgium|rape statistics|survivors of rape|cadaver monuments|execution (?:sites?|memorial)|rapporteurs? on torture|^(?:cadaver|autopsy) (?:\(|[-–]).*|^monuments to .*/gi;

/** File categories with an adult word on a picture that is not one. */
const ADULT_IN_NAME =
  /graffiti|\btrips in erotica|\b(?:lepidoptera|insect|spider|beetle|bird|animal|mollus[ck]) genital|\blogos\b|\blaws?\b|\bflags\b|\banti[- ]|early christian/i;

/** Photos Commons may file under nothing telling: "Corpse of George Hughes, Sherman, Texas.jpg". */
const NAMED_GRAPHIC =
  /^(?!.*\b(?:memorial|monument|plaque|cemetery|headstone|museum|map|bribe|buys)\b).*\b(?:corpses? of|dead bodies|mutilating bodies|massacre victims|bodies (?:of the deceased|piled)|charred \w+ victims|uprising corpses|corpses (?:in|found)|corpse at|dead (?:\w+ )?soldiers|execution of .*\b(?:19|20)\d\d\b|execution in|dead infant|execution video|lynching(?: of|\d*\.)|body at the)/i;

/** A relative, a banner or a tomb, filed with the killing it recalls. */
const SHOWS_THE_LIVING = /\b(?:family of|flag|necropolis|was lynched yesterday)\b/i;

/**
 * The portrait, the tomb or the notice that goes with an execution. A picture filed under a corpse
 * stays blurred all the same.
 */
const RECALLS_A_DEATH =
  /\b(?:mug ?shots?|portraits?|headshots?|memorials?|monuments?|(?:historical )?markers?|plaques|graves? of|headstones?|logos?|posters|banners|maps?|documents|newspapers|buildings|politicians|demonstrations|protests)\b/i;
const SHOWS_A_BODY = /\b(?:corpses?|cadaver|mutilat|decapitat|autops)/i;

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

/** Someone's birth or death year: the card is a person, and its picture nearly always a portrait. */
const PERSON = /^(?:(?:possibly )?living people|\d{1,4}s? (?:bc )?(?:births|deaths))$/i;

/** People who are themselves the adult subject. */
const ADULT_PERFORMER =
  /\bporn(?:ographic)? (?:film |movie )?(?:act|perform|model|star)|\b(?:erotic|adult|glamou?r) (?:film )?(?:act|model|danc|perform)|\bav idol|\bstripper/i;

const FILM = /\bfilms?\b/i;
/** "American erotic thriller films": a genre. The film's poster is as tame as any other. */
const EROTIC_GENRE = /\berotic\b.*\b(?:films?|film stubs|novels?|novel stubs|television series)\b/i;
/** Films whose posters do show nudity. */
const EXPLICIT_FILM =
  /porno|softcore|exploitation|\bpink film|hentai|\berotica\b|\bbdsm|bondage|\bunrated\b/i;
/** Countries whose film posters are checked before they hang in the street. */
const TAME_POSTERS =
  /\b(?:american|british|canadian|australian|irish|indian|south korean|hong kong|malayalam-language|hindi-language|tamil-language|english-language)\b/i;
const MAJOR_STUDIO =
  /^(?:warner bros\.?|paramount(?: pictures| vantage)?|columbia pictures|tristar(?: pictures)?|20th century (?:fox|studios)|universal pictures|metro-goldwyn-mayer|united artists|miramax|new line cinema|orion pictures|touchstone pictures|walt disney.*|lionsgate|dimension films|dreamworks.*|focus features|fox searchlight.*|netflix.*) .*films$/i;
/** Works: a title with a graphic word is a name, unless the genre is gory. */
const WORK =
  /\b(?:films?|novels?|plays|operas?|poems?|poetry|paintings|video games|manga|anime|comics|short stories|books|episodes|television series|musicals|albums|songs|ballets|cantatas|sculptures)\b/i;
const GORY_WORK =
  /horror|splatter|gore|slasher|exploitation|mondo|cannibal|snuff|porno|death metal|grindcore/i;
/** The words that name a body: without a word from Commons, such a card keeps its blur. */
const NAMES_A_BODY =
  /\b(?:corpses?|cadaver|autops|mutilat|decapitat|cannibal|executions? (?:by|of prisoners))/i;

/** A law, a court case, an award, a police operation: its picture is a map, a seal, a building. */
const DRY_SUBJECT =
  /\b(?:laws?|legislation|rights in|censorship|awards?|court case|supreme court|act of (?:the )?parliament|act (?:of )?\d{4}|investigation|police operation|convention|committee|department|non-?profit|charity|software|website filter|education in|prostitution in)\b/i;

/** What Commons calls a picture that cannot be adult or gory. */
const HARMLESS_PICTURE =
  /\b(?:portraits?|headshots?|mug ?shots?|maps?|flags?|logos?|textlogo|wordmarks|icons|coats? of arms|seals of|emblems|buildings?|courthouses|parliaments?|streets?|squares|churches|castles|palaces|houses|hotels|theatres?|theaters?|museums?|cemeteries|monuments?|memorials?|plaques|graves of|signs?|banners|title pages|books|newspapers|documents|manuscripts|letters|charts|graphs|statistics|pie charts|timelines|microscopic images|micrographs|histopathology|histology|electron microscop\w+|gram stain\w*|x-rays?|ct images|mri|ultrasound images|chemical structures|structural formulas|molecul\w+|proteins?|pills|tablets|syringes|packag\w+|surgical instruments|medical equipment|demonstrations|protests|rall(?:y|ies)|marches|press conferences|politicians|writers|actors|actresses|singers|directors|conventions|expos?|people with microphones|vehicles|aircraft|ships|animals|birds|mammals|insects|plants|flora|fungi|landscapes|views of|exterior|interiors? of|skylines|coins|stamps|gray's anatomy|anatomical charts|anatomy images|openstax|blausen medical|calligraphy|electroencephalogram|paintings|valid svg|svg \w+)\b/i;
/** Beside one of those, words that say the picture may still be adult. */
const DOUBTFUL_PICTURE =
  /\b(?:nud(?:e|es|ity|ism|ists?)|naked|erotic\w*|sex(?:ual\w*)?|bdsm|fetish\w*|bondage|porn\w*|lingerie|topless\w*|bottomless\w*|penis\w*|vulva\w*|vagina\w*|breasts?|nipples?|buttocks|genital\w*|genitalia|clitor\w*|scrot\w*|test(?:is|icles?)|masturbat\w*|zoophil\w*|condoms? on|corpses?|dead|execut\w+|tortur\w+|lynch\w*|wounds?|mutilat\w*|cannibal\w*|decapitat\w*|skulls?|autops\w*)\b/i;

/** Subjects whose photo may show them: only a plainly harmless picture clears these. */
const INTIMATE_SUBJECT =
  /\b(?:genital\w*|penis|penile|vulv\w*|vagin\w*|clitor\w*|scrot\w*|testic\w*|foreskin|nud(?:e|es|ity|ism|ists?)|naked\w*|topless\w*|erotic\w*|sexual (?:acts?|intercourse|practice\w*|fetish\w*|arousal)|sex (?:toys?|positions?|acts?)|fetish\w*|bdsm|bondage|masturbat\w*|piercings?|strip(?:tease|pers?)|corpses?|cadavers?|mutilat\w*|decapitat\w*|autops\w*|torture (?:methods|instruments|devices))\b/i;

/** A drawn file: a logo, a map or a diagram, never a photo. Only the drawing of an act stays blurred. */
const DRAWN_FILE = /\.svg(?:\.png)?$/i;
const NAMES_AN_ACT =
  /\b(?:sex(?:ual)? (?:acts?|positions?|practices?)|(?:oral|anal) sex|erotic|masturbat\w*|autofellatio|bondage|infibulation|genital mutilation)\b/i;

/** A cover only Wikipedia hosts is filed under its genre, never under what it shows. */
function knownToCommons(fileCategories: readonly string[]): boolean {
  return fileCategories.length > 0 && !fileCategories.some((c) => /non-free/i.test(c));
}

/**
 * The words make a card suspect; the picture decides. A map of rape laws or the portrait of a
 * painter of nudes has nothing to hide. The titles that name pornography itself stay blurred, and so
 * do the people who perform in it: they are adult cards whatever the picture.
 */
function pictureSaysHarmless(input: SensitivityInput): boolean {
  const { fileName } = input;
  const fileCategories = input.fileCategories ?? [];
  if (
    DRAWN_FILE.test(fileName ?? '') &&
    ![input.wikiTitle, input.description ?? '', fileName ?? ''].some((text) =>
      NAMES_AN_ACT.test(text),
    )
  ) {
    return true;
  }
  if (fileCategories.some((category) => DOUBTFUL_PICTURE.test(category))) return false;
  if (fileCategories.some((category) => HARMLESS_PICTURE.test(category))) return true;
  // Commons knows the picture and names nothing adult or gory: enough, unless the subject is a body.
  if (
    knownToCommons(fileCategories) &&
    ![input.wikiTitle, input.description ?? '', ...(input.categories ?? [])].some((text) =>
      INTIMATE_SUBJECT.test(text),
    )
  ) {
    return true;
  }
  return /\b(?:logo|map|flag|wordmark|seal of|coat of arms)\b/i.test(
    (fileName ?? '').replace(/_/g, ' '),
  );
}

/** What the picture itself shows, from its Commons categories and its file name. */
function pictureIsSensitive(input: SensitivityInput): boolean {
  const { fileName, wikiTitle } = input;
  const fileCategories = input.fileCategories ?? [];
  // A card imported before these were refused may still hold one: never clear its blur.
  if (fileName && (isWithheldPicture(fileName) || isKnownExplicitPicture(fileName))) return true;
  if (fileCategories.some((c) => !ADULT_IN_NAME.test(c) && ADULT.test(c))) return true;
  if ([fileName ?? '', ...fileCategories].some((text) => SEX_ACT.test(text))) return true;
  // "Pompeii - Lupanar - Erotic Scenes.jpg", unless the article is a work of that name.
  if (fileName && /\berotic\b/i.test(fileName.replace(/_/g, ' ')) && !/\berotic/i.test(wikiTitle)) {
    if (!/\b(?:poster|cover|logo|album|dvd|museum|slide)\b/i.test(fileName.replace(/_/g, ' ')))
      return true;
  }
  const photo =
    !fileCategories.some((category) => NOT_A_PHOTO.test(category)) &&
    // A scanned work of art, unless Commons says it is an old photograph.
    (!fileCategories.includes('Artworks digital representation of 2D work') ||
      fileCategories.some((category) => /photograph/i.test(category)));
  if (!photo) return false;
  if (fileName) {
    if (namedAsAdult(fileName, wikiTitle)) return true;
    if (
      NAMED_GRAPHIC.test(fileName) &&
      !NAMED_OTHERWISE.test(fileName) &&
      !fileCategories.some((category) => GRAPHIC_ART.test(category))
    ) {
      return true;
    }
  }
  if (showsUndressedMinor(fileCategories)) return true;
  if (
    !SHOWS_THE_LIVING.test((fileName ?? '').replace(/_/g, ' ')) &&
    fileCategories.some(
      (category) =>
        NUDE_PHOTO.test(category) ||
        (ADULT_PICTURE.test(category) && !ADULT_IN_NAME.test(category)) ||
        (GRAPHIC_PICTURE.test(category) &&
          ![fileName?.replace(/_/g, ' ') ?? '', ...fileCategories].some((text) =>
            ONLY_RECALLS.test(text),
          )),
    )
  ) {
    return true;
  }
  if (fileCategories.some((category) => GRAPHIC_ART.test(category))) return false;
  const recalled = [fileName?.replace(/_/g, ' ') ?? '', ...fileCategories].some((text) =>
    RECALLS_A_DEATH.test(text),
  );
  return fileCategories
    .map((category) => category.replace(GRAPHIC_IN_NAME, ''))
    .some((category) =>
      recalled ? SHOWS_A_BODY.test(category) : GRAPHIC.test(category) || GORE.test(category),
    );
}

/** Adult by its words: title, description, article categories or first sentence. */
function adultByWords(input: SensitivityInput, harmless: boolean): boolean {
  const { wikiTitle: title } = input;
  const description = (input.description ?? '').replace(OPPOSED, '');
  const categories = input.categories ?? [];
  if (categories.some((category) => NUDE_BOOK.test(category))) return true;
  const song = categories.some((category) => /\b(?:albums|songs|singles)\b/i.test(category));
  if (!song && /\b(?:pornograph|hentai\b|erotic|sexual (?:acts?|intercourse)\b)/i.test(title)) {
    return true;
  }
  const person = categories.some((category) => PERSON.test(category));
  if (person && ADULT_PERFORMER.test(description)) return true;
  if (harmless) return false;
  if (DRY_SUBJECT.test(`${title} ${description}`)) return false;
  // A long list only mentions the genre: "List of British films of 2019".
  if (/^lists? of .*\b(?:films|albums|series|chapters|episodes)\b/i.test(title)) return false;
  if (!song && ADULT.test(title)) return true;

  const film = [description, ...categories].some((text) => FILM.test(text));
  const explicit = categories.some((category) => EXPLICIT_FILM.test(category));
  const year = Number(
    /\b(?:19|20)\d\d(?=s?\b)/.exec(`${categories.join(' ')} ${description}`)?.[0] ?? 0,
  );
  const tame =
    !explicit &&
    (!film ||
      categories.some((category) => MAJOR_STUDIO.test(category)) ||
      (year >= 1980 && [description, ...categories].some((text) => TAME_POSTERS.test(text))) ||
      year >= 2000);
  const genreOnly = (text: string) => tame && EROTIC_GENRE.test(text);

  if (ADULT.test(description) && !genreOnly(description)) return true;
  // The categories of a person say what they did, never what their portrait shows.
  if (person) return false;
  const subjects = categories
    .filter((category) => !ONLY_ABOUT.test(category) && !genreOnly(category))
    .map((category) => category.replace(OPPOSED, ''));
  if (subjects.some((category) => ADULT.test(category))) return true;
  const lead = (input.extract ?? '').replace(OPPOSED, '');
  return LEAD.test(FIRST_SENTENCE.exec(lead)?.[0] ?? lead);
}

/** Very graphic by its words. */
function graphicByWords(input: SensitivityInput, harmless: boolean): boolean {
  const { wikiTitle: title } = input;
  const description = input.description ?? '';
  const categories = input.categories ?? [];
  if (
    /\balbum by (?:Cannibal Corpse|Autopsy)\b/.test(description) ||
    categories.some((c) => /\balbums$/i.test(c) && GORY_COVER.test(c))
  ) {
    return true;
  }
  // A studio film's poster is as tame as its rating allows.
  if (harmless || categories.some((category) => MAJOR_STUDIO.test(category))) return false;
  if (GORE.test(description)) return true;
  const known = knownToCommons(input.fileCategories ?? []);
  if (
    categories.some(
      (category) => GRAPHIC_CATEGORIES.test(category) && (!known || /films$/i.test(category)),
    )
  ) {
    return true;
  }
  if (!GRAPHIC.test(title)) return false;
  if (BENIGN_PHRASES.some((phrase) => title.toLowerCase().includes(phrase))) return false;
  if (categories.some((category) => GORY_COVER.test(category))) return true;
  if (categories.some((category) => ONLY_NAMED.test(category))) return false;
  if (categories.some((category) => PERSON.test(category))) return false;
  if (categories.some((category) => WORK.test(category))) {
    return categories.some((category) => GORY_WORK.test(category));
  }
  if (known) return NAMES_A_BODY.test(title);
  return !/\brap(?:e|es|ist)\b/i.test(title) || NAMES_A_BODY.test(title);
}

/** True when the card is adult or shows very graphic violence. */
export function isSensitiveArticle(input: SensitivityInput): boolean {
  if (pictureIsSensitive(input)) return true;
  const harmless = pictureSaysHarmless(input);
  return adultByWords(input, harmless) || graphicByWords(input, harmless);
}
