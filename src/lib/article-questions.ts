/**
 * lib/article-questions.ts
 * ---------------------------------------------------------------------------
 * Real questions about an article, built without a network call or an AI
 * model: where is it, what was this person known for, what kind of creature
 * is it. A battle uses them only when the questions a model writes for it (see
 * `lib/server/trivia-on-demand.ts`) are late or cannot be written.
 *
 * Owner's rules: never a sentence with a word missing, and never an exact
 * date or figure. A question is only asked when the text states its answer
 * plainly, so a rule that is not sure returns nothing and another one asks.
 */

import type { BattleQuizQuestion } from '@/lib/battles';
import { withoutEmptyBrackets } from '@/lib/card-summary';
import { isPersonByCategories } from '@/lib/categories/person';
import { isTopicalCategory } from '@/lib/categories/popular';
import {
  ACTORS,
  CATEGORY_FACTS,
  CATEGORY_PLACES,
  CITY_GROUPS,
  COLLEGE_CONFERENCES,
  COUNTRIES,
  COUNTRY_ALIASES,
  DIRECTORS,
  FEATURES,
  FOODS,
  KINDRED,
  LABEL_TWINS,
  LIVING_THINGS,
  OCCUPATIONS,
  PAINTERS,
  SPORTS,
  SWAPPED_SPORTS,
  TEAM_SPORTS,
  US_COUNTIES,
  US_NETWORKS,
  US_STATES,
  WARS,
  WORKS,
  WRITERS,
  type Country,
} from '@/lib/article-question-banks';

/** What the questions are made from. `description` is Wikipedia's short one. */
export interface QuestionArticle {
  title: string;
  /** Opening paragraphs, or the short description when there are none. */
  snippet: string;
  description?: string;
  categories?: readonly string[];
  /** Short descriptions of articles that share a category, as wrong options. */
  related?: readonly string[];
}

type Random = () => number;

interface Draft {
  kind: string;
  prompt: string;
  answer: string;
  wrong: readonly string[];
  /** Words that would hand this answer over if another question showed them. */
  reveals: readonly string[];
}

interface Facts {
  article: QuestionArticle;
  /** The title without its bracketed hint: "Kranky" for "Kranky (record label)". */
  name: string;
  description: string;
  firstSentence: string;
  /** Everything the card knows, to keep a second right answer out of the options. */
  everything: string;
  isPerson: boolean;
  /** "is" or "was", "does" or "did". */
  be: 'is' | 'was';
  /** "Mandé peoples are ...": the questions need a plural verb. */
  plural: boolean;
  /** Last resort: a card needs a question, so one its title hints at will do. */
  lax: boolean;
  random: Random;
  others: readonly QuestionArticle[];
}

// ---------------------------------------------------------------------------
// Text helpers
// ---------------------------------------------------------------------------

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function mentions(text: string, term: string): boolean {
  const word = new RegExp(`(^|[^\\p{L}\\d])${escapeRegExp(term)}(?![\\p{L}\\d])`, 'iu');
  return word.test(text);
}

const SMALL_WORDS = new Set(
  'about after also based been both from into over part that their this type used were which with known form kind'.split(
    ' ',
  ),
);

function bigWords(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\d]+/gu) ?? []).filter(
    (word) => word.length >= 4 && !SMALL_WORDS.has(word),
  );
}

/** Whether two texts share a word, or the start of one ("Volcano" and "volcanic"). */
function sharesWord(a: string, b: string): boolean {
  const others = bigWords(b).map((word) => word.slice(0, 5));
  return bigWords(a).some((word) => others.includes(word.slice(0, 5)));
}

function shuffled<T>(items: readonly T[], random: Random): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy;
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const withArticle = (noun: string) => `${/^[aeiou]/i.test(noun) ? 'An' : 'A'} ${noun}`;

const ABBREVIATIONS = new Set(
  'mr mrs ms dr st jr sr vs no inc ltd co mt ft gen col lt sgt rev prof approx ca fl cf al'.split(
    ' ',
  ),
);

/** Splits on sentence ends, but not after initials ("U.S.", "W."), dates ("c. 800") or abbreviations. */
export function articleSentences(text: string): string[] {
  const sentences: string[] = [];
  let current = '';
  for (const piece of withoutEmptyBrackets(text)
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+/)) {
    current = current ? `${current} ${piece}` : piece;
    const last = /([\p{L}]+)[.!?]$/u.exec(piece)?.[1] ?? '';
    const abbreviation =
      piece.endsWith('.') &&
      (/^\p{L}$/u.test(last) || ABBREVIATIONS.has(last.toLowerCase()) || /\.\p{L}\.$/u.test(piece));
    if (!abbreviation) {
      sentences.push(current.trim());
      current = '';
    }
  }
  if (current.trim()) sentences.push(current.trim());
  return sentences;
}

const LONGEST_DESCRIPTION_WORDS = 11;

/** "X is a kind of thing that ..." gives "Kind of thing", or nothing when it is not that plain. */
function definition(sentence: string): string {
  const match = /^.{2,120}?\s(?:is|are|was|were)\s(?:an?|the|one of the)\s(.+)$/u.exec(sentence);
  const phrase = (match?.[1] ?? '')
    .split(
      /,|;|:|\(|\.$|\s(?:that|which|who|whose|where|when|located|situated|found|founded|formed|established|released|published|written|directed|produced|played|contested|held|used|known|born|built|consisting|containing)\s/u,
    )[0]!
    .trim();
  // A long list of what it is: its first part says enough.
  if (phrase.split(' ').length > LONGEST_DESCRIPTION_WORDS && phrase.includes(' and ')) {
    return definitionPart(phrase.split(' and ')[0]!);
  }
  return definitionPart(phrase);
}

/** "First oversize racquet to be [manufactured]": what is left hanging where the sentence was cut. */
const DANGLING =
  /(?:\s(?:to be|having been|having|being|be|to|first|originally|and|or|as|by|of|in|for|with|now|over|under|from|at|on|between|into))+$/i;

function definitionPart(cut: string): string {
  const phrase = cut.replace(DANGLING, '');
  const words = phrase.split(' ').length;
  return phrase && words >= 2 && words <= LONGEST_DESCRIPTION_WORDS ? capital(phrase) : '';
}

/** The short description without its bracketed dates; else what the first sentence says it is. */
function describe(article: QuestionArticle, firstSentence: string): string {
  const own = article.description?.trim() ?? '';
  // Some cards hold their opening text there instead. "Album by Dr. Dre" and "City in Ohio,
  // U.S." are short descriptions all the same.
  const sentence =
    articleSentences(own).length > 1 || (/\.$/.test(own) && !/\.\p{L}\.$/u.test(own));
  const usable = own && !sentence && own.split(' ').length <= 14;
  const text = usable ? own : definition(firstSentence);
  return text.replace(/\s*\([^)]*\)/g, '').trim();
}

/** The title as a sentence says it: "the Colosseum" when the article opens with "The Colosseum". */
function spokenName(title: string, firstSentence: string): string {
  // "A black hole is ...": a common noun, unlike a name.
  const noun = title.charAt(0).toLowerCase() + title.slice(1);
  const article = /^(An?) /.exec(firstSentence)?.[1];
  if (article && firstSentence.startsWith(`${article} ${noun} `)) {
    return `${article.toLowerCase()} ${noun}`;
  }
  // "Known as the Qizbech the Great": a name with its own "the" takes no second one.
  if (/\p{Lu}\S* the \p{Lu}[\p{L}]+$/u.test(title)) return title;
  // "The 1884 Melbourne Cup", also when the article's opening words are not at hand.
  if (
    /^(?:1[5-9]|20)\d\d .*\b(?:cup|championships?|elections?|season|open|games|final)$/i.test(title)
  )
    return `the ${title}`;
  if (/^(?:assassination|killing|kidnapping|murder|suicide|trial) of \p{Lu}/iu.test(title))
    return `the ${title.charAt(0).toLowerCase()}${title.slice(1)}`;
  // "Battle of San Juan Hill" and "Archdiocese of Cáceres" are spoken with "the".
  if (
    /^(?:(?:first|second|third) )?(?:battle|siege|treaty|university|(?:arch)?diocese|(?:london |metropolitan )?borough|republic|kingdom|duchy) of \p{Lu}/iu.test(
      title,
    )
  )
    return `the ${title}`;
  // "Alice Cooper, also known as the Alice Cooper Group": the opening words settle it.
  if (firstSentence.startsWith(title)) return title;
  const at = firstSentence.toLowerCase().indexOf(`the ${title.toLowerCase()} `);
  const starts = at === 0 || (at > 0 && firstSentence[at - 1] === ' ');
  // "On the Lake Baikal shore" is about something else: only the opening words count.
  // In the article's own capitals: "the black kite".
  return starts && at < 40 ? `the ${firstSentence.slice(at + 4, at + 4 + title.length)}` : title;
}

/** Whether the article speaks of its subject as "are": its opening words must be the title itself. */
function isPlural(title: string, firstSentence: string): boolean {
  const name = title.replace(/\s*\([^)]*\)\s*$/, '').toLowerCase();
  const rest = firstSentence.replace(/^The /, '').toLowerCase();
  const opening = [firstSentence.toLowerCase(), rest].find((text) => text.startsWith(name));
  if (!opening || !/^[\s,(]/.test(opening.slice(name.length))) return false;
  const after = opening.slice(name.length);
  // An aside ("Girl soldiers, also called ..., are") is only skipped for a name in the plural.
  const verb = /[^s]s$/.test(name)
    ? /\s(is|are|was|were)\s/.exec(after)
    : /^[^,(]*?\s(is|are|was|were)\s/.exec(after);
  return verb?.[1]?.endsWith('re') === true;
}

function readFacts(
  page: QuestionArticle,
  random: Random,
  others: readonly QuestionArticle[],
): Facts {
  const article = whoseWork(page);
  const firstSentence = articleSentences(article.snippet)[0] ?? '';
  const categories = article.categories ?? [];
  const dead = categories.some((name) => /\bdeaths$/.test(name));
  const living = categories.includes('Living people');
  const person = isPersonByCategories(categories);
  const description = describe(article, firstSentence);
  return {
    article,
    name: spokenName(article.title.replace(/\s*\([^)]*\)\s*$/, '') || article.title, firstSentence),
    description,
    firstSentence,
    everything: [article.description, article.snippet, ...categories].join(' '),
    // An article about a crime carries its victim's "1977 births".
    isPerson:
      !isEvent(article.title, description) &&
      !LISTING.test(article.title) &&
      (person || personLike(description)),
    be:
      dead ||
      (!living &&
        (/[–-]\s?\d{3,4}\)|\bdied\b/.test(article.description ?? '') ||
          // Someone retired "is a former ...".
          (person && /\bwas (?:an?|the) /.test(firstSentence))))
        ? 'was'
        : 'is',
    plural: !person && isPlural(article.title, firstSentence),
    lax: false,
    random,
    others,
  };
}

// ---------------------------------------------------------------------------
// Countries
// ---------------------------------------------------------------------------

/** The countries whose nationality words a text uses. */
function nationalities(text: string): Country[] {
  // "South African" is not a mention of "African", nor "Papua New Guinean" of "Guinean".
  return COUNTRIES.filter((country) =>
    country.demonyms.some((demonym) =>
      new RegExp(`(?:^|[^\\p{L}])${demonym}(?!\\p{L})`, 'u').test(text),
    ),
  ).filter(
    (country, _, found) =>
      !found.some(
        (other) =>
          other !== country &&
          other.demonyms.some((long) =>
            country.demonyms.some((short) => long.endsWith(` ${short}`)),
          ),
      ),
  );
}

/** Nobody picks these, so as wrong options they only thin out the choice. */
const TOO_SMALL = new Set([
  'Liechtenstein',
  'San Marino',
  'Monaco',
  'Andorra',
  'Luxembourg',
  'Malta',
]);
const ENGLISH_SPEAKING = new Set([
  'United States',
  'United Kingdom',
  'Canada',
  'Australia',
  'Ireland',
  'New Zealand',
]);

/** Three countries the article never mentions, neighbours first. */
function otherCountries(facts: Facts, answer: Country): string[] {
  const absent = (country: Country) =>
    country !== answer &&
    !TOO_SMALL.has(country.name) &&
    ![country.name, ...country.demonyms].some((term) => mentions(facts.everything, term)) &&
    !Object.entries(COUNTRY_ALIASES).some(
      ([alias, name]) =>
        name === country.name && alias.length > 2 && mentions(facts.everything, alias),
    );
  const pool = shuffled(COUNTRIES.filter(absent), facts.random);
  // An American singer among a Haitian and two Cubans is no contest; a Canadian one is.
  const near = (country: Country) =>
    ENGLISH_SPEAKING.has(answer.name)
      ? ENGLISH_SPEAKING.has(country.name)
      : country.region === answer.region;
  // Too few neighbours means no question: a far country fools nobody.
  const neighbours = pool.filter(near);
  // Were the United States there only now and then, they would nearly always be the answer.
  const american = ({ name }: Country) => Number(name === 'United States');
  return neighbours
    .sort((a, b) => american(b) - american(a))
    .slice(0, 3)
    .map((country) => country.name);
}

function countryTerms(country: Country): string[] {
  return [
    country.name,
    ...country.demonyms,
    ...Object.keys(COUNTRY_ALIASES).filter((alias) => COUNTRY_ALIASES[alias] === country.name),
  ];
}

/** Articles that are lists: asking what one is, or where it comes from, makes no sense. */
const LIST_TITLE = /^(?:Lists?|Bibliography|Index|Timeline|Outline|Glossary)\b/i;
const LISTING = new RegExp(
  `${LIST_TITLE.source}|\\b(?:filmography|discography|videography|bibliography)$`,
  'i',
);

/** A page about what someone made or won: the player or the band is its first group. */
const WORK_PAGES: readonly RegExp[] = [
  /^(.+?)(?: (?:albums?|singles))? (?:filmography|discography|videography|bibliography)$/i,
  /^(.+) on (?:screen and stage|stage and screen)$/i,
  /^List of (.+) performances$/i,
  /^List of (?:awards and nominations received|songs recorded|works) by (.+)$/i,
];

/**
 * "Rekha filmography" opens with "Rekha is an Indian actress": ask about Rekha, for a
 * filmography comes from no country and is best known as nothing.
 */
function whoseWork(article: QuestionArticle): QuestionArticle {
  const title = WORK_PAGES.map((page) => page.exec(article.title)?.[1]).find(Boolean);
  if (!title) return article;
  const about = new RegExp(`^${escapeRegExp(title)} (?:is|was|are|were) an? `);
  const description = (article.description ?? '').replace(/ (?:film|disc|vide|bibli)ography$/i, '');
  const own =
    about.test(description) ||
    (description !== '' &&
      !/\b(?:list|films?|collections?|albums?|recordings?)\b/i.test(description));
  return own ? { ...article, title, description } : article;
}

const FORMER_STATE =
  /\b(?:Soviet|Ottoman|Roman|Byzantine|Yugoslav|Czechoslovak|Austro-Hungarian|Prussian|Ancient|Medieval|empire|kingdom|colonial|born|emigrant|descent)\b|\p{L}-(?=\p{Lu})/iu;

const EVENT_TITLE =
  /\b(?:trial|case|murders?|killing|affair|scandal|controversy|shootings?|bombing|disappearance|kidnapping|death of|assassination|suicide of|execution of)\b/i;

/** Whether an article is about something that happened, not a person who happens to be in it. */
function isEvent(title: string, description: string): boolean {
  // "Steve Case" is a businessman.
  return EVENT_TITLE.test(title) && !personLike(description);
}
/** Words that start with a nationality and say nothing about where the subject is from. */
const NOT_AN_ORIGIN =
  /^(?:Australian rules|American football|Canadian football|(?:Greek|Russian|Eastern) Orthodox|Roman Catholic|French horn|English horn|Irish danc|Indian classical|English[- ]speaking|Chinese checkers)/i;
/** Something held in a year: an edition of a contest, an election, a match. */
const HELD =
  /\b(?:election|referendum|match|final|competition|tournament|championships?|cup|race|ceremony|festival)\b/i;
const ROYAL = '(?:Empress|Emperor|Queen|King|Consort|Princess|Prince|Grand Duchess|Duchess|Duke)';

/** Where a person, band, film or company comes from. */
function originQuestion(facts: Facts): Draft | null {
  const opening = `${facts.description} ${facts.firstSentence}`;
  if (FORMER_STATE.test(opening) || LISTING.test(facts.article.title)) return null;
  if (/\bseasons?$/i.test(facts.description)) return null;
  // A trial or an attack does not "come from" anywhere.
  if (isEvent(facts.article.title, facts.description)) return null;
  // An American football player may be Canadian, unless the article itself says "is an American".
  const sport = NOT_AN_ORIGIN.exec(facts.description)?.[0];
  if (
    sport &&
    !(
      facts.isPerson &&
      new RegExp(`\\b(?:is|was) an? ${sport.split(' ')[0]}\\s(?!football|rules)`).test(
        facts.firstSentence,
      )
    )
  )
    return null;
  const [country, second] = nationalities(opening);
  if (!country || second || !nationalities(facts.description || facts.firstSentence).length)
    return null;
  // Also the people of Dominica, and the friars.
  if (country.name === 'Dominican Republic' && !mentions(facts.everything, country.name)) {
    return null;
  }
  // "Norse mythology", "English-language": the word must describe the subject itself.
  const word = country.demonyms.find((demonym) => facts.description.startsWith(demonym));
  if (
    !word &&
    !(
      facts.isPerson &&
      new RegExp(`\\b(?:is|was) an? ${country.demonyms[0]}\\b`).test(facts.firstSentence)
    )
  )
    return null;
  if (
    /^\S+[- ](?:language|mythology|law|history|word|term|name|surname|cuisine|alphabet)/i.test(
      facts.description,
    )
  )
    return null;
  if (countryTerms(country).some((term) => sharesWord(facts.article.title, term))) return null;
  // "Anthony Bacon (British Army officer)", a general of Portugal.
  const aside = /\(([^)]*)\)$/.exec(facts.article.title)?.[1] ?? '';
  if (nationalities(aside).some((other) => other !== country)) return null;
  // "1940 Rhode Island gubernatorial election" answers itself.
  if (
    !facts.isPerson &&
    country.name === 'United States' &&
    US_STATES.some((state) => mentions(facts.article.title, state))
  )
    return null;
  // "German Empress" is a title somebody can marry into, not where they were from.
  if (country.demonyms.some((demonym) => new RegExp(`\\b${demonym} ${ROYAL}\\b`).test(opening)))
    return null;
  const place =
    descriptionKind(facts.description, facts.isPerson) === 'place' ||
    /\b(?:archipelago|territory|province|dependency|installation|spaceport|pipeline)\b/i.test(
      facts.description,
    );
  const held =
    !facts.isPerson && /\b(?:1[5-9]|20)\d\d\b/.test(facts.article.title) && HELD.test(opening);
  const did = facts.be === 'was' ? 'did' : facts.plural ? 'do' : 'does';
  // Most famous people and works are American: that answer is the first one anybody tries.
  return {
    kind: country.name === 'United States' ? 'origin-us' : 'origin',
    prompt: held
      ? `In which country did ${facts.name} take place?`
      : `Which country ${did} ${facts.name} ${place ? 'belong to' : 'come from'}?`,
    answer: country.name,
    wrong: otherCountries(facts, country),
    reveals: countryTerms(country),
  };
}

/** Parts of the world as short descriptions name them ("Country in West Africa"). */
const WORLD_REGIONS = [
  'West Africa',
  'East Africa',
  'Central Africa',
  'Southern Africa',
  'North Africa',
  'West Asia',
  'Central Asia',
  'East Asia',
  'South Asia',
  'Southeast Asia',
  'Eastern Europe',
  'Western Europe',
  'Northern Europe',
  'Central America',
  'North America',
  'South America',
  'the Caribbean',
  'Oceania',
];

/** Which part of the world a country is in. */
function regionQuestion(facts: Facts): Draft | null {
  const answer = /\bcountry in (.+)$/i.exec(facts.description)?.[1];
  if (!answer || !WORLD_REGIONS.includes(answer)) return null;
  const continent = answer.split(' ').at(-1)!;
  const pool = shuffled(
    WORLD_REGIONS.filter((region) => region !== answer && !mentions(facts.everything, region)),
    facts.random,
  );
  // One or two on the same continent keep it from being given away.
  const near = pool.filter((region) => region.endsWith(continent)).slice(0, 2);
  return {
    kind: 'region',
    prompt: `Which part of the world is ${facts.name} in?`,
    answer: capital(answer),
    wrong: [...near, ...pool.filter((region) => !near.includes(region))].slice(0, 3).map(capital),
    reveals: [answer],
  };
}

const SEAS = [
  'Atlantic Ocean',
  'Pacific Ocean',
  'Indian Ocean',
  'Arctic Ocean',
  'Mediterranean Sea',
  'Caribbean Sea',
];

/** "Island country in the central Pacific": better asked than "What is Kiribati? An island". */
function oceanQuestion(facts: Facts): Draft | null {
  const sea =
    /\b(?:island|islands|archipelago|atoll)\b.* in the (?:[a-z-]+ )*(Atlantic|Pacific|Indian|Arctic|Mediterranean|Caribbean)\b/i.exec(
      facts.description,
    )?.[1];
  const answer = SEAS.find((name) => sea && name.startsWith(sea));
  if (!answer) return null;
  const wrong = shuffled(SEAS, facts.random).filter(
    (name) =>
      name !== answer &&
      !mentions(facts.everything, name.split(' ')[0]!) &&
      // The Caribbean is a part of the Atlantic.
      !(name.startsWith('Caribbean') && answer.startsWith('Atlantic')) &&
      !(name.startsWith('Atlantic') && answer.startsWith('Caribbean')),
  );
  return {
    kind: 'ocean',
    prompt: `In which sea or ocean ${facts.plural ? 'are' : 'is'} ${facts.name}?`,
    answer: `The ${answer}`,
    wrong: wrong.slice(0, 3).map((name) => `The ${name}`),
    reveals: [answer.split(' ')[0]!],
  };
}

/** Things that happened somewhere, rather than stand there. */
const HAPPENING =
  /\b(?:accident|attacks?|battle|bombing|clash(?:es)?|collapse|(?:armed|military) conflicts?|crash|derailment|disaster|earthquake|elections?|explosion|festival|fire|flood|incident|massacre|protests?|raid|riots?|shooting|siege|strike|tornado|war)\b/i;
/** "World War I airfield" names a time, and "Fire Tower" or "War Memorial" a building. */
const NOT_HAPPENING =
  /\bWorld War I{1,2}\b|\b(?:fire|war|battle|flood|strike|festival) (?:tower|station|hall|house|department|brigade|lookout|memorial|museum|cemetery|monument|shrine|gate|control|theatre|park|abbey|creek)\b/gi;
/** With a year in the title: "1884 Melbourne Cup". */
const ONE_EDITION =
  /\b(?:cup|championships?|race|derby|grand prix|games|tournament|final|open|classic|marathon|tour|ceremony|referendum|census)\b/i;
/** A violent death is no place to ask about. */
const VIOLENT_DEATH = /^(?:Killing|Murder|Death|Shooting|Assassination|Disappearance|Lynching)s?\b/;

/** A post or the one who holds it stands nowhere on a map. */
const OFFICE =
  /^(?:\w+ )?(?:governor|chief|director|minister|secretary|president|speaker|head|commander|commissioner)\b/i;
const LAW = /\b(?:act of (?:the )?[\w ]*parliament|statute|legislation|law)\b/i;
const COURT_CASE = /\b(?:judge?ment|court case|legal case|lawsuit)\b/i;
/** One goes to a stadium, not to the club that plays in it. */
const NO_ADDRESS =
  /\b(?:club|team|party|alliance|league|company|organi[sz]ation|bank|newspaper|magazine|co-operative|folklore|creature)\b/i;
const CONTEST = /\b(?:race|tournament|competition)$/i;

/** How one asks for the country of something that is not a spot on the map, if it is not one. */
function countryPrompt({ name, plural, description }: Facts): string | null {
  // What it is stands before the place: "Historic bank building in Ghana" is a building.
  const kind = description.split(/\s(?:in|off|on|near)\s/)[0]!;
  const last = kind.split(/\sof\s/)[0]!;
  if (LAW.test(kind)) return `Which country passed ${name}?`;
  if (COURT_CASE.test(kind)) return `In which country ${plural ? 'were' : 'was'} ${name} decided?`;
  if (CONTEST.test(last)) return `In which country ${plural ? 'are' : 'is'} ${name} held?`;
  if (new RegExp(`${NO_ADDRESS.source}$`, 'i').test(last)) {
    return `Which country ${plural ? 'do' : 'does'} ${name} come from?`;
  }
  return null;
}

const LIST_OF = /^(?:Lists?|History|Timeline|Influence) of /;

/** "the list of octagon houses": nobody finds a list somewhere in the world. */
function listName({ name }: Facts): string {
  return LIST_OF.test(name) ? `the ${name.charAt(0).toLowerCase()}${name.slice(1)}` : name;
}

/** Where on the map it is, from a description that ends in a place. */
function placeQuestion(facts: Facts): Draft | null {
  if (facts.isPerson || VIOLENT_DEATH.test(facts.article.title)) return null;
  if (OFFICE.test(facts.description)) return null;
  const about = `${facts.article.title} ${facts.description}`.replace(NOT_HAPPENING, '');
  const happened =
    HAPPENING.test(about) ||
    (/\b(?:1[5-9]|20)\d\d\b/.test(facts.article.title) && ONE_EDITION.test(facts.article.title));
  // A flight does not take place somewhere; its crash does.
  const event = /\bFlight \d/i.test(facts.article.title)
    ? /\b(?:crash|accident)\b/i.exec(facts.description)?.[0].toLowerCase()
    : undefined;
  const took = event
    ? `did the ${facts.name.replace(/^the /i, '')} ${event} take place?`
    : `did ${facts.name} take place?`;
  const comesFrom =
    /\b(?:awards?|prizes?|medals?)\b/i.test(facts.article.title) ||
    /\b(?:wine|beer|cheese|bread|dish|sausage|liqueur|breed)\b/i.test(facts.description);
  const tail = /(?:^|\s)(?:in|of|on|off|near)\s(?:the\s)?([^,]+(?:,\s[^,]+)*)$/u.exec(
    facts.description,
  )?.[1];
  if (!tail) return null;
  const parts = tail.split(/,\s|\sin\s|\sof\s/).map((part) => part.replace(/^the\s/, '').trim());
  const last = parts.at(-1)!;
  const name = COUNTRY_ALIASES[last] ?? last;
  const state = parts.at(-2) ?? '';
  const { title } = facts.article;
  if (name === 'United States' && US_STATES.includes(state) && !sharesWord(title, state)) {
    const wrong = shuffled(US_STATES, facts.random).filter(
      (other) => other !== state && !mentions(facts.everything, other) && !state.includes(other),
    );
    return {
      kind: 'place',
      prompt: LIST_OF.test(title)
        ? `Which US state is ${listName(facts)} about?`
        : happened
          ? `In which US state ${took}`
          : `In which US state would you find ${facts.name}?`,
      answer: state,
      wrong: wrong.slice(0, 3),
      reveals: [state],
    };
  }
  // A state in the title makes the country a gift, yet less of one than a town beside three films.
  if (name === 'United States' || (!facts.lax && sharesWord(title, state))) return null;
  const country = COUNTRIES.find((entry) => entry.name === name);
  if (!country || countryTerms(country).some((term) => sharesWord(title, term))) return null;
  return {
    kind: 'place',
    prompt: LIST_OF.test(title)
      ? `Which country is ${listName(facts)} about?`
      : comesFrom
        ? `Which country does ${facts.name} come from?`
        : happened
          ? `In which country ${took}`
          : (countryPrompt(facts) ??
            `Where in the world ${facts.plural ? 'are' : 'is'} ${facts.name}${/\b(?:language|dialect)\b/i.test(facts.description) ? ' spoken' : ''}?`),
    answer: country.name,
    wrong: otherCountries(facts, country),
    reveals: countryTerms(country),
  };
}

// ---------------------------------------------------------------------------
// People
// ---------------------------------------------------------------------------

const JOBS = OCCUPATIONS.flatMap((field) =>
  field.flatMap((names) => names.map((name) => ({ name, names, field }))),
).sort((a, b) => b.name.length - a.name.length);

function jobIn(text: string) {
  return JOBS.find(({ name }) => new RegExp(`(?:^|[\\s-])${escapeRegExp(name)}$`, 'i').test(text));
}

/** The first job a description names: "Polish actress and singer" gives "actress". */
function firstJob(description: string) {
  const head = description
    .split(/,|\sand\s|\sby\s|\sfrom\s|\sof\s|\swho\s|\sat\s|\/|\sfor\s|\sin\s/)[0]!
    .trim();
  const job = jobIn(head);
  return job ? { job, head } : null;
}

function personLike(description: string): boolean {
  const job = firstJob(description);
  return job !== null && nationalities(job.head).length > 0;
}

/** Another job than the one its last word names: the one in `OCCUPATIONS` would be a wrong answer. */
const OTHER_JOB =
  /\b(?:(?:martial|make-?up|tattoo|con|escape|voice|recording|drag|trapeze|circus|scam|hip[- ]hop|rap|musical)[- ]artist|(?:secretary|attorney|solicitor|governor|director|inspector|surgeon|postmaster|consul|comptroller|auditor)[- ]general|(?:art|creative|casting|music|musical|artistic|managing|athletic|sporting|technical|funeral|executive|museum)[- ]director|ice[- ]dancer)$/i;

function jobQuestion(facts: Facts): Draft | null {
  if (!facts.isPerson) return null;
  const found = firstJob(facts.description);
  if (!found) return null;
  const { job } = found;
  // A martial artist is not the painter kind, nor a Secretary-General a soldier.
  if (OTHER_JOB.test(found.head)) return null;
  // "Director of the National Gallery" has made no film.
  if (job.name === 'director' && /\bdirector of (?!films?\b|photography)/i.test(facts.description))
    return null;
  if (sharesWord(facts.article.title, job.names.join(' '))) return null;
  // Someone can be a poet and a translator: nothing the article mentions may be a wrong answer.
  const wrong = shuffled(job.field, facts.random).filter(
    (names) => names !== job.names && !names.some((name) => sharesAnyWord(facts.everything, name)),
  );
  return {
    kind: 'job',
    prompt: `What ${facts.be} ${facts.name} best known as?`,
    // The person's own word for it: "Actress", not "Actor".
    answer: capital(job.name),
    wrong: wrong.slice(0, 3).map((names) => capital(names[0]!)),
    reveals: [...job.names],
  };
}

/** A job is mentioned when its telling word is: "bicycle racer" by "bicycle". */
function sharesAnyWord(text: string, name: string): boolean {
  const words = bigWords(name).filter((word) => !/^(?:player|officer|racer|driver)$/.test(word));
  const starts = new Set(bigWords(text).map((word) => word.slice(0, 6)));
  return words.length > 0 && words.every((word) => starts.has(word.slice(0, 6)));
}

const centuryLabel = (n: number) =>
  `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'} century`;

/**
 * Four decades in a row with the right one anywhere among them, none still to come. Most articles
 * are about recent things: with every place as likely, the latest decade was right 36% of the time. These
 * weights bring each place near 25% on 5,652 live cards.
 */
function decadeOptions(decade: number, random: Random): Pick<Draft, 'answer' | 'wrong'> {
  const newest = Math.floor(new Date().getFullYear() / 10) * 10;
  const start = shuffled(
    [0, 0, 0, 0, 1, 1, 1, 2, 2, 3]
      .map((back) => decade - back * 10)
      .filter((from) => from + 30 <= newest),
    random,
  )[0]!;
  const label = (from: number) => `The ${from}s`;
  return {
    answer: label(decade),
    wrong: [0, 10, 20, 30]
      .map((step) => start + step)
      .filter((from) => from !== decade)
      .map(label),
  };
}

const BEGINNINGS: ReadonlyArray<[RegExp, string]> = [
  [/^(?:.+ (?:established|founded|formed) in (\d{4})|(\d{4}) establishments\b.*)$/, 'established'],
  [/^.+ discovered in (\d{4})$/, 'discovered'],
  [/^(?:(\d{4}) introductions|.+ introduced in (\d{4}))$/, 'introduced'],
];

/**
 * Dates of something else about the subject: when its ruins became a park, when a company went
 * online, when a joke about it spread.
 */
const OTHER_BEGINNING =
  /\bmemes\b|^(?:Protected areas|National parks|World Heritage|Internet properties|Tourist|Museums) /i;

/** Far older than any date in its categories, or without a day it began. */
const OLDER =
  /\b(?:ancient|archaeolog\w+|prehistor\w+|medieval|cuisine|(?:1[0-7]|[1-9])(?:st|nd|rd|th)[- ]century|(?:1[0-7]\d\d|\d{3})s? (?:establishments|introductions)|(?:established|founded) in the (?:1[0-7]|\d{1,2}(?:st|nd|rd|th)))\b/i;

const OPENS =
  /\b(?:tower|museum|stadium|arena|airport|station|bridge|building|skyscraper|canal|park|school|cemetery|theat(?:re|er)|(?:opera|concert|city|town) (?:house|hall)|cent(?:re|er)|hotel|zoo|restaurant|railway|resort)\b/i;
const BANDS = /\b(?:band|duo|trio|quartet|girl group|boy band|supergroup|music group)\b/i;
const FOUNDED =
  /\b(?:company|corporation|airline|manufacturer|retailer|bank|brand|club|newspaper)\b/i;
const FICTION = /\b(?:character|superhero|franchise|media mix)\b/i;

/** "In which decade did the Eiffel Tower first open?": how one says that such a thing began. */
function beginningPrompt(facts: Facts, verb: string): string {
  const { description, name } = facts;
  const ask = (rest: string) => `In which decade ${rest}?`;
  const passive = (word: string) => ask(`${facts.plural ? 'were' : 'was'} ${name} ${word}`);
  if (verb === 'introduced' && FICTION.test(description)) return ask(`did ${name} first appear`);
  if (verb !== 'established') return passive(verb);
  if (BANDS.test(description)) return passive('formed');
  if (/\b(?:occupation|war|insurgency|conflict|era)\b/i.test(description)) {
    return ask(`did ${name} begin`);
  }
  if (/\b(?:charity|non-?profit|(?:railway|rail) company)\b/i.test(description)) {
    return passive('founded');
  }
  const looks = `${facts.article.title} ${description}`;
  if (/\bspace station\b/i.test(looks)) return passive('launched');
  if (/\b(?:statue|sculpture|monument|memorial)\b/i.test(looks)) return passive('completed');
  if (OPENS.test(looks)) return ask(`did ${name} first open`);
  return passive(FOUNDED.test(description) ? 'founded' : 'established');
}

/** The decade something began: one can reason about it, unlike the exact year. */
function beginningQuestion(facts: Facts): Draft | null {
  const { article, description } = facts;
  if (facts.isPerson || /\d/.test(article.title)) return null;
  // "Egypt was established in 1922" is one of its many beginnings, and "a laser" has no birthday.
  const commonNoun = /^an? /.test(facts.name) || /^\S+(?: \p{Ll}+)+$/u.test(article.title);
  if (commonNoun || LANDS.has(article.title)) return null;
  if (/\b(?:country|sovereign state|island nation|frontbench)\b/i.test(description)) return null;
  if (OLDER.test(facts.everything)) return null;
  for (const [category, verb] of BEGINNINGS) {
    const years = new Set(
      (article.categories ?? []).flatMap((name) => {
        const match = OTHER_BEGINNING.test(name) ? null : category.exec(name);
        return match ? [Number(match.slice(1).find(Boolean))] : [];
      }),
    );
    const [year] = years;
    // Two years are two events, such as a founding and a refounding.
    if (!year || years.size > 1 || year < 1800) continue;
    const decade = Math.floor(year / 10) * 10;
    // The text knows better: "Founded in 1932" beside "Companies established in 1949".
    const told = [...article.snippet.matchAll(TOLD_BEGINNING)].map((match) => Number(match[1]));
    if (told.some((other) => Math.floor(other / 10) * 10 !== decade)) return null;
    return {
      kind: 'beginning',
      prompt: beginningPrompt(facts, verb),
      ...decadeOptions(decade, facts.random),
      reveals: [String(year)],
    };
  }
  return null;
}

/** "founded on 10 August 1932 by": the year a text gives for a beginning. */
const TOLD_BEGINNING =
  /\b(?:founded|established|formed|created|introduced|launched|opened|invented|completed|began|debuted|started)\b[^.;]{0,40}?\b(1\d{3}|20\d{2})\b/gi;

const LANDS = new Set(COUNTRIES.map((country) => country.name));

/** Fair but plain, so only for a card with nothing better to ask. */
function bornQuestion(facts: Facts): Draft | null {
  const year = Number(
    facts.article.categories?.map((c) => /^(\d{4}) births$/.exec(c)?.[1]).find(Boolean),
  );
  if (!facts.isPerson || !year || year < 1800 || /\d/.test(facts.article.title)) return null;
  return {
    kind: 'born',
    prompt: `In which decade was ${facts.name} born?`,
    ...decadeOptions(Math.floor(year / 10) * 10, facts.random),
    reveals: [String(year)],
  };
}

function centuryQuestion(facts: Facts): Draft | null {
  if (!facts.isPerson) return null;
  const year = Number(
    facts.article.categories?.map((c) => /^(\d{3,4}) births$/.exec(c)?.[1]).find(Boolean),
  );
  // Everyone can tell a modern life from one three centuries back.
  if (!year || year >= 1800 || /\d/.test(facts.article.title)) return null;
  const century = Math.floor((year - 1) / 100) + 1;
  const nearby = [century - 3, century - 2, century - 1, century + 1, century + 2, century + 3];
  return {
    kind: 'century',
    prompt: `In which century was ${facts.name} born?`,
    answer: centuryLabel(century),
    wrong: shuffled(
      nearby.filter((n) => n >= 1 && n <= 20),
      facts.random,
    )
      .slice(0, 3)
      .map(centuryLabel),
    reveals: [centuryLabel(century), String(year)],
  };
}

// ---------------------------------------------------------------------------
// Nature, sport, works, places, wars
// ---------------------------------------------------------------------------

function natureQuestion(facts: Facts): Draft | null {
  const rank =
    /^(?:Extinct |Fossil )?(?:species|genus|subspecies|family|subfamily|superfamily|tribe|order) of (.+)$/i.exec(
      facts.description,
    )?.[1] ??
    // "Single-species fossil lichen genus".
    /^(?:[\p{L}-]+ )+(?=(?:genus|species|family)$)/iu.exec(facts.description)?.[0].trim();
  if (!rank) return null;
  // "Plant in the grass family", "flowering plant", "sea snail, a marine gastropod".
  const noun = rank.split(/\s(?:in|from|of|native|found|endemic|with|that)\s|,/)[0]!.trim();
  for (const list of [...LIVING_THINGS].reverse()) {
    const kind = list.find((names) =>
      names.some((name) => new RegExp(`(?:^|\\s)${escapeRegExp(name)}s?$`, 'i').test(noun)),
    );
    if (!kind || kind.some((name) => sharesWord(facts.article.title, name))) continue;
    const wrong = shuffled(list, facts.random).filter(
      (names) => names !== kind && !names.some((name) => mentions(facts.everything, name)),
    );
    return {
      kind: 'nature',
      prompt: `What kind of living thing is ${facts.name}?`,
      answer: withArticle(kind[0]!),
      wrong: wrong.slice(0, 3).map((names) => withArticle(names[0]!)),
      reveals: [...kind],
    };
  }
  return null;
}

function sportQuestion(facts: Facts): Draft | null {
  const text = `${facts.description} ${facts.firstSentence}`;
  const sport = SPORTS.find(([, pattern]) => pattern.test(text));
  if (!sport || facts.isPerson || LISTING.test(facts.article.title)) return null;
  if (sport[1].test(facts.article.title) || sharesWord(facts.article.title, sport[0])) return null;
  if (
    !/\b(?:team|club|season|league|tournament|championship|cup|competition|event|games?|match|division|round|stadium|results?|award|trophy)\b/i.test(
      text,
    )
  )
    return null;
  const wrong = shuffled(SPORTS, facts.random).filter(
    (other) =>
      other !== sport &&
      TEAM_SPORTS.has(other[0]) === TEAM_SPORTS.has(sport[0]) &&
      !other[1].test(facts.everything),
  );
  return {
    kind: 'sport',
    prompt: `Which sport is linked to ${facts.name}?`,
    answer: sport[0],
    wrong: wrong.slice(0, 3).map(([name]) => name),
    reveals: [sport[0]],
  };
}

/** "Soap opera", "symphonic poem" and an office in the "Church of England" are none of these. */
const NOT_THAT_KIND =
  /\b(?:soap|space|rock) opera\b|\b(?:symphonic|tone) poem\b|^church of\b|\b(?:economic|diplomatic|political) summit\b/i;

function kindQuestion(facts: Facts): Draft | null {
  if (facts.isPerson || LISTING.test(facts.article.title)) return null;
  if (NOT_THAT_KIND.test(facts.description)) return null;
  // Only the thing itself: "novel by X", not "character in a novel".
  const head = facts.description.split(/\s(?:in|by|of|on|for|from|at|about|based|near)\s/)[0]!;
  for (const list of [WORKS, FEATURES]) {
    const found = list.filter(([, pattern]) => pattern.test(head));
    // A "church and cemetery" has two right answers.
    if (found.length !== 1 || /\b(?:and|former|proposed)\b/i.test(head)) continue;
    const kind = found[0]!;
    // Descriptions file every place of worship under "church".
    if (kind[0] === 'A church' && /\b(?:synagogue|mosque|temple)\b/i.test(facts.everything))
      return null;
    if (kind[1].test(facts.article.title) || sharesWord(facts.article.title, kind[0])) return null;
    const wrong = shuffled(list, facts.random).filter(
      (other) =>
        other !== kind &&
        !other[1].test(facts.everything) &&
        !sharesAnyWord(facts.everything, other[0]),
    );
    return {
      kind: 'what',
      prompt: `What ${facts.plural ? 'are' : 'is'} ${facts.name}?`,
      answer: kind[0],
      wrong: wrong.slice(0, 3).map(([name]) => name),
      reveals: [kind[0].replace(/^An? /, '')],
    };
  }
  return null;
}

/** Wars that hold one another: the smaller one's battles belong to both. */
const PARTS_OF_ONE_WAR: ReadonlyArray<readonly string[]> = [
  ['Second Sino-Japanese War', 'World War II'],
  ['Peninsular War', 'Napoleonic Wars', 'French Revolutionary Wars', 'War of 1812'],
  ['World War I', 'Russian Civil War'],
];

/** Two wars this close may both be in one soldier's life. */
const SOLDIER_YEARS = 40;

function warQuestion(facts: Facts): Draft | null {
  if (
    !/\b(?:battle|siege|campaign|operation|raid|offensive|army|regiment|division|brigade)\b/i.test(
      `${facts.article.title} ${facts.description}`,
    )
  )
    return null;
  const text = facts.everything
    .replace(/First World War/g, 'World War I')
    .replace(/Second World War/g, 'World War II')
    .replace(/Second Persian/g, '');
  const named = WARS.filter(([name]) => mentions(text, name));
  const war = named[0];
  if (
    !war ||
    named.length > 1 ||
    sharesWord(facts.article.title, war[0].replace(/\b(?:War|Wars)\b/g, ''))
  )
    return null;
  if (
    !mentions(
      `${facts.firstSentence} ${facts.description}`
        .replace(/First World War/g, 'World War I')
        .replace(/Second World War/g, 'World War II'),
      war[0],
    )
  )
    return null;
  // "Delivery After Raid" is a photograph, and Operation Paperclip came after its war.
  if (
    /\b(?:photo\w*|painting|film|book|novel|memorial|assessment)\b/i.test(
      `${facts.article.title} ${facts.description}`,
    )
  )
    return null;
  if (
    /\b(?:after|following|aftermath|(?:end|ending) of)\b[^.]{0,40}\bWar\b/.test(facts.firstSentence)
  )
    return null;
  // The wars nearest in time, so the era alone does not answer it. A soldier may well have fought
  // in the next war too, and one war can be a part of another.
  const near = [...WARS]
    .filter(
      (other) =>
        other !== war &&
        !PARTS_OF_ONE_WAR.some((wars) => wars.includes(other[0]) && wars.includes(war[0])) &&
        !(facts.isPerson && Math.abs(other[1] - war[1]) < SOLDIER_YEARS),
    )
    .sort((a, b) => Math.abs(a[1] - war[1]) - Math.abs(b[1] - war[1]))
    .slice(0, 6);
  return {
    kind: 'war',
    prompt: facts.isPerson
      ? `Which war did ${facts.name} take part in?`
      : `Which war was ${facts.name} part of?`,
    answer: war[0],
    wrong: shuffled(near, facts.random)
      .slice(0, 3)
      .map(([name]) => name),
    reveals: [war[0]],
  };
}

// ---------------------------------------------------------------------------
// What the categories state
// ---------------------------------------------------------------------------

const COLLEGE_SEASON =
  /^(\d{4})(?:–\d+)? (.+?) (?:men's |women's )?(?:football|basketball|baseball|ice hockey|soccer|lacrosse|softball|volleyball) season$/;

const COUNTY =
  /(?:\b(?:in|of|within|from|through|to) (?:\p{Ll}+ )?|^)((?:St\. )?\p{Lu}[\p{L}'’-]+(?: \p{Lu}[\p{L}'’-]+){0,2}) County, (\p{Lu}[a-z]+(?: \p{Lu}[a-z]+)?)/u;

/**
 * "Jermyn, Texas" or "Oregon Route 260": a title that tells the state leaves the county to ask.
 * Only when the text names one county, and the title none.
 */
function countyQuestion(facts: Facts): Draft | null {
  const { article, name, firstSentence, description, everything, random } = facts;
  if (facts.isPerson || LISTING.test(article.title) || /\bCounty\b/.test(article.title))
    return null;
  const found = COUNTY.exec(description) ?? COUNTY.exec(firstSentence);
  const county = found?.[1];
  const state = found && Object.keys(US_COUNTIES).find((known) => found[2] === known);
  if (!county || !state) return null;
  const counties = new Set(
    [
      ...everything.matchAll(
        /((?:St\. )?\p{Lu}[\p{L}'’-]+) (?:County\b|(?:and|or) [^.]{0,40}\b[Cc]ounties\b)/gu,
      ),
    ].map((match) => match[1]),
  );
  if (counties.size !== 1 || /\bcounties\b/i.test(everything) || sharesWord(article.title, county))
    return null;
  const wrong = US_COUNTIES[state]!.filter(
    (other) => other !== county && !mentions(everything, other),
  );
  const plain = mentions(name, state) ? name : `${name} (${state})`;
  return {
    kind: 'county',
    prompt: `Which county is ${plain} in?`,
    answer: `${county} County`,
    wrong: shuffled(wrong, random)
      .slice(0, 3)
      .map((other) => `${other} County`),
    reveals: [county],
  };
}

/** "CBS" but not "CBS Studios", "FX" but not "FXX", and never the word "max". */
const networkName = (names: readonly string[]) =>
  `(?<name>${names.map(escapeRegExp).join('|')})(?![\\p{L}\\d+]| (?:All Access|Max|Family|Studios|Television|Productions|Entertainment|News|Signature))`;

/** "Friends season 4": its title tells all but who showed it. Asked when the text names only one. */
function seasonNetworkQuestion(facts: Facts): Draft | null {
  const { article, everything, random } = facts;
  if (!/ season \d+$/.test(article.title)) return null;
  const american = (article.categories ?? []).some((name) =>
    /^\d{4} American (?:\w+ )?television seasons$/.test(name),
  );
  // A Japanese series was first shown in Japan, whoever brought it to America.
  if (!american || mentions(everything, 'Japanese')) return null;
  const named = US_NETWORKS.filter((names) =>
    new RegExp(`(?:^|[^\\p{L}\\d])${networkName(names)}`, 'u').test(everything),
  );
  if (named.length !== 1) return null;
  const answer = named[0]![0];
  // In the sentence that says this season was shown, not in one about an older one.
  const shown = new RegExp(
    `\\b(?:aired|airs|airing|premiered|debuted|broadcast|began|commenced|shown)\\b[^.]{0,120}\\bon (?:the )?(?:[\\w-]+ ){0,3}${networkName(named[0]!)}`,
    'u',
  );
  if (!shown.test(everything) || mentions(article.title, answer)) return null;
  return {
    kind: 'network',
    prompt: `Which channel or service first showed ${article.title}?`,
    answer,
    wrong: shuffled(US_NETWORKS, random)
      .map(([name]) => name)
      .filter((name) => name !== answer)
      .slice(0, 3),
    reveals: [answer],
  };
}

/** "2012 TCU Horned Frogs football team": its title tells all but the conference it played in. */
function conferenceQuestion(facts: Facts): Draft | null {
  const { article, random } = facts;
  if (!/^\d{4}(?:–\d+)? (?!All-).+ team$/.test(article.title)) return null;
  const played = (article.categories ?? [])
    .map((name) => COLLEGE_SEASON.exec(name))
    .filter((match) => match !== null)
    .filter(([, , name]) => COLLEGE_CONFERENCES.some(([known]) => known === name));
  if (played.length !== 1) return null;
  const year = Number(played[0]![1]);
  const answer = played[0]![2]!;
  if (sharesWord(article.title, answer.replace(/ (?:Athletic )?(?:Conference|League)$/, '')))
    return null;
  const wrong = COLLEGE_CONFERENCES.filter(
    ([name, first, last]) =>
      name !== answer &&
      first <= year &&
      year <= last &&
      !mentions(facts.everything, name.replace(/ (?:Conference|League)$/, '')),
  ).map(([name]) => name);
  return {
    kind: 'conference',
    prompt: `Which conference did the ${article.title} play in?`,
    answer,
    wrong: shuffled(wrong, random).slice(0, 3),
    reveals: [answer],
  };
}

const withoutBrackets = (text: string) => text.replace(/\s*\([^)]*\)/g, '').trim();

/** Cards keep this many categories: past it, one that is missing may still be true. */
const MOST_CATEGORIES = 20;
const knowsAll = (facts: Facts) => (facts.article.categories ?? []).length < MOST_CATEGORIES;

/** The prompt about this article, with its verb in the right tense and number. */
function fill(prompt: string, facts: Facts): string {
  const text = prompt.replace('Where is {name} from', `Where ${facts.be} {name} from`);
  const plural = text.replace(' is {name}', ' are {name}').replace(' does {name}', ' do {name}');
  return (facts.plural ? plural : text).replace('{name}', facts.name);
}

const lastWord = (text: string) => text.split(' ').at(-1)!;

/** Whether the article names the school by its short name ("Oxford", "Berkeley"). */
function namesSchool(facts: Facts, school: string): boolean {
  const names = school
    .replace(/\b(?:University|College|of|at|New York|New|the)\b/g, ' ')
    .match(/[A-Z]\w{3,}/g);
  return (names ?? []).some((name) => mentions(facts.everything, name));
}

/**
 * Whether the article surely has no such category. Wikipedia gives them in alphabetical order, so
 * of a list cut short only what comes after its last name is unknown.
 */
function surelyWithout(facts: Facts, category: string): boolean {
  const kept = facts.article.categories ?? [];
  if (kept.length < MOST_CATEGORIES) return true;
  return category < kept.at(-1)! && kept.every((name, i) => i === 0 || kept[i - 1]! <= name);
}

/** What follows a byline in Wikipedia's short descriptions, as the category says it. */
const BYLINES: ReadonlyArray<readonly [RegExp, string, readonly string[]]> = [
  [/\bfilm(?: directed)? by (?=\p{Lu})/u, 'Films directed by', DIRECTORS.flat()],
  [/\b(?:painting|fresco|portrait|triptych) by (?=\p{Lu})/iu, 'Paintings by', PAINTERS.flat()],
  [
    /\b(?:novel|novella|short story|play|tragedy|comedy|poem|literary work|book) (?:by|attributed to) (?=\p{Lu})/iu,
    'Novels by',
    WRITERS.flat(),
  ],
];

/**
 * Categories the article's own words stand for. Famous films are in so many that the list is cut
 * before "Films directed by ...", but the first sentence says "directed by James Cameron".
 */
function toldCategories({ article, firstSentence }: Facts): string[] {
  const told = (text: string, byline: RegExp, category: string, names: readonly string[]) => {
    const match = byline.exec(text);
    const rest = match ? text.slice(match.index + match[0].length) : '';
    const name = names.find((known) => rest.startsWith(known));
    return name ? [`${category} ${name}`] : [];
  };
  const found = BYLINES.flatMap((rule) => told(article.description ?? '', ...rule));
  // "The sequel to the 1982 film directed by Ridley Scott" says nothing of this one.
  const own = firstSentence.split(/\b(?:sequel|prequel|remake|adaptation|based|inspired)\b/)[0]!;
  // The film's music or book names its director too.
  const other = /\b(?:score|soundtrack|album|song|novel|book|character)\b/i.test(
    article.description ?? '',
  );
  return !other && /\bfilm\b/.test(own)
    ? [
        ...found,
        ...told(
          own,
          /\bdirected(?: and [a-z-]+|, [a-z -]+)* by (?=\p{Lu})/u,
          'Films directed by',
          DIRECTORS.flat(),
        ),
      ]
    : found;
}

/** "Films directed by Christopher Nolan": who directed it, against other famous directors. */
function categoryQuestion(facts: Facts): Draft | null {
  const categories = [...(facts.article.categories ?? []), ...toldCategories(facts)];
  // "A song by R. Kelly featuring Jay-Z" is not Jay-Z's.
  const own = `${facts.article.description ?? ''}. ${facts.article.snippet}`.replace(
    /\b(?:featuring|feat\.|with guest)\b[^.]*/gi,
    '',
  );
  for (const fact of shuffled(CATEGORY_FACTS, facts.random)) {
    if ((fact.about === 'person') !== facts.isPerson) continue;
    const answers = categories.flatMap((category) => {
      const match = fact.category.exec(category);
      const answer = match && withoutBrackets(match.slice(1).find(Boolean) ?? '');
      return answer && !(fact.named && !mentions(own, answer)) ? [capital(answer)] : [];
    });
    // Beside Spielberg and Scorsese, a director few have heard of is the odd one out.
    const known = answers.filter((name) => fact.wrong.includes(name));
    const place = (name: string) => own.toLowerCase().indexOf(name.toLowerCase());
    // The performer comes before the guest: "a song by Kendrick Lamar featuring U2".
    const answer = fact.named
      ? known.sort((a, b) => place(a) - place(b))[0]
      : shuffled(known, facts.random)[0];
    if (!answer || sharesWord(facts.article.title, answer)) continue;
    const bank = fact.groups?.find((group) => group.includes(answer)) ?? fact.wrong;
    // "Chicago Bulls players": what the category would be called for another answer.
    const listed = (facts.article.categories ?? []).find(
      (category) => category.startsWith(answer) && fact.category.test(category),
    );
    if (fact.many && !listed && !knowsAll(facts)) continue;
    const mayBeTrue = (other: string) =>
      fact.many && listed && !surelyWithout(facts, listed.replace(answer, other));
    const wrong = shuffled(bank, facts.random)
      .filter((other) => other !== answer && !mentions(facts.everything, other))
      .filter((other) => !mayBeTrue(other))
      // Every school shares "University"; elsewhere a shared word gives two right-looking names.
      .filter((other) => fact.kind === 'study' || !sharesWord(other, answer))
      // "Balliol College, Oxford" and "Harvard Law School" are Oxford and Harvard too.
      .filter((other) => fact.kind !== 'study' || !namesSchool(facts, other))
      // A St. Louis Rams player has played for the Rams, wherever they are now.
      .filter((other) => fact.kind !== 'team' || !mentions(facts.everything, lastWord(other)))
      .slice(0, 3);
    if (wrong.length < 3) continue;
    return {
      kind: fact.kind,
      prompt: fill(fact.prompt, facts),
      answer,
      wrong,
      reveals: [answer],
    };
  }
  return null;
}

/** "The film stars Tom Hanks and Meg Ryan": one of them, against others of the same fame. */
function starQuestion(facts: Facts): Draft | null {
  const { article, firstSentence, random } = facts;
  if (facts.isPerson || LISTING.test(article.title)) return null;
  if (!/\b(?:film|series|sitcom|miniseries)\b/i.test(firstSentence)) return null;
  // Not the book, the character or the song that goes with a film.
  if (/\b(?:character|soundtrack|album|song|novel|franchise|game)\b/i.test(facts.description))
    return null;
  const cast = articleSentences(article.snippet).flatMap((sentence) => {
    const [before = '', after = ''] = sentence.split(/\b(?:starring|stars)\b/, 2);
    // "A remake of the 1974 film starring Robert Redford" says nothing of this one.
    return /\b(?:remake|original|earlier|previous|based on)\b[^,;]*$/i.test(before) ? [] : [after];
  });
  const named = cast.join(' ');
  const stars = ACTORS.flat().filter((actor) => mentions(named, actor));
  const answer = shuffled(stars, random)[0];
  if (!answer || sharesWord(article.title, answer)) return null;
  const wrong = shuffled(
    ACTORS.find((group) => group.includes(answer))!,
    random,
  )
    .filter((other) => !mentions(facts.everything, other) && !sharesWord(other, answer))
    .slice(0, 3);
  return {
    kind: 'star',
    prompt: fill('Who stars in {name}?', facts),
    answer,
    wrong,
    reveals: [answer],
  };
}

/** Three places of the same sort as `answer`, or null when it is none we know. */
function otherPlaces(facts: Facts, answer: string): string[] | null {
  const country = COUNTRIES.find((entry) => entry.name === answer);
  if (country) return otherCountries(facts, country);
  const absent = (place: string) => place !== answer && !mentions(facts.everything, place);
  for (const bank of [US_STATES, ...CITY_GROUPS]) {
    if (bank.includes(answer)) return shuffled(bank, facts.random).filter(absent).slice(0, 3);
  }
  return null;
}

/** "Films set in Paris", "Fauna of Kenya", "People from Texas". */
function categoryPlaceQuestion(facts: Facts): Draft | null {
  // A film can be set in two cities, a person come from three.
  if (!knowsAll(facts)) return null;
  for (const rule of shuffled(CATEGORY_PLACES, facts.random)) {
    if ((rule.about === 'person') !== facts.isPerson) continue;
    const places = (facts.article.categories ?? []).flatMap((name) => {
      const found = withoutBrackets(rule.category.exec(name)?.[1] ?? '');
      return found ? [COUNTRY_ALIASES[found] ?? found] : [];
    });
    const termsOf = (place: string) => {
      const country = COUNTRIES.find((entry) => entry.name === place);
      return country ? countryTerms(country) : [place];
    };
    // The title tells the place, and a second one is the lesser: "Toast of London" in Los Angeles.
    if (
      places.some((place) =>
        [place, ...termsOf(place)].some((term) => sharesWord(facts.article.title, term)),
      )
    )
      continue;
    // A story told all over the world takes place nowhere in particular.
    if (!facts.isPerson && places.length > 2) continue;
    for (const answer of shuffled(places, facts.random)) {
      const wrong = otherPlaces(facts, answer);
      if (!wrong || wrong.length < 3) continue;
      return {
        kind: rule.kind,
        prompt: fill(rule.prompt, facts),
        answer,
        wrong,
        reveals: termsOf(answer),
      };
    }
  }
  return null;
}

/** An invention in the middle of a sentence: "the telescope", "smokeless powder". */
function inventionName(facts: Facts): string {
  const noun = facts.name.charAt(0).toLowerCase() + facts.name.slice(1);
  const common = new RegExp(`\\p{L},? ${escapeRegExp(noun)}\\b`, 'u').test(facts.article.snippet);
  return (common ? noun : facts.name).replace(/^an? /, 'the ');
}

/** "Italian desserts", "Scottish inventions": one country only, or it is a quarrel. */
function madeInQuestion(facts: Facts): Draft | null {
  if (facts.isPerson) return null;
  const made = (facts.article.categories ?? []).filter((name) => FOODS.test(name));
  const countries = new Set(
    made.flatMap((name) => {
      const word = FOODS.exec(name)![1]!;
      return COUNTRIES.filter((entry) => entry.demonyms.includes(word));
    }),
  );
  const [country] = countries;
  if (!country || countries.size > 1) return null;
  const invented = made.some((name) => name.endsWith(' inventions'));
  // "Dutch inventions" also holds ideas nobody sat down to invent: the dividend, an effect.
  if (
    invented &&
    /\b(?:effect|law|principle|payment|company|group)\b/i.test(
      `${facts.article.title} ${facts.description}`,
    )
  )
    return null;
  // The Olympic Games and the podcast are "French" and "British inventions": only when the article
  // itself speaks of the country.
  const words = `${facts.article.description ?? ''} ${facts.article.snippet}`;
  if (invented && !countryTerms(country).some((term) => mentions(words, term))) return null;
  if (countryTerms(country).some((term) => sharesWord(facts.article.title, term))) return null;
  return {
    kind: 'origin',
    prompt: invented
      ? `In which country ${facts.plural ? 'were' : 'was'} ${inventionName(facts)} invented?`
      : `Which country ${facts.plural ? 'do' : 'does'} ${facts.name} come from?`,
    answer: country.name,
    wrong: otherCountries(facts, country),
    reveals: countryTerms(country),
  };
}

/** The decade a film, song or game came out: a guess anyone can reason about, unlike the year. */
function decadeQuestion(facts: Facts): Draft | null {
  if (facts.isPerson) return null;
  const years = (facts.article.categories ?? []).flatMap((name) => {
    const year =
      /^(\d{4}) (?:[\p{L}-]+ )*(?:films|songs|singles|albums|debut albums|novels|plays|video games|television series debuts|comics debuts|musicals)$/u.exec(
        name,
      )?.[1];
    return year ? [Number(year)] : [];
  });
  const year = Math.min(...years);
  if (!Number.isFinite(year) || year < 1900 || /\d{4}/.test(facts.article.title)) return null;
  // "1948 short story" listed under 1960s plays: the categories date an adaptation.
  const described = /\b(?:1[5-9]|20)\d\d\b/.exec(facts.description)?.[0];
  if (described && Math.floor(Number(described) / 10) !== Math.floor(year / 10)) return null;
  return {
    kind: 'decade',
    prompt: `In which decade did ${facts.name} first come out?`,
    ...decadeOptions(Math.floor(year / 10) * 10, facts.random),
    reveals: years.map(String),
  };
}

const TOP_OFFICE =
  /^((?:President|Prime Minister|Chancellor|Premier|King|Queen|Emperor|Empress|Tsar|Tsarina|Sultan|Shah|Khan|Pharaoh|Head) of .{3,50}?),? (?:from |since |\()(\d{1,4})(?:(?: to |[-–])(\d{1,4})\b)?(.*)$/i;

/** When a ruler or a head of government held office: a decade, or a century for the oldest. */
function officeQuestion(facts: Facts): Draft | null {
  const match = TOP_OFFICE.exec(facts.article.description ?? '');
  if (!match || !facts.isPerson) return null;
  const [, office, from, to, rest] = match;
  const start = Number(from);
  // "King of Spain (1886-1941)" is a life, not a reign: believed when the birth is another
  // year, or when there are several terms.
  const born = facts.article.categories?.map((c) => /^(\d+) births$/.exec(c)?.[1]).find(Boolean);
  const terms = rest!.includes(';');
  if (match[0].includes(`(${from}`) && !terms && (!born || born === from)) return null;
  const before = /\bBCE?\b/.test(rest!);
  const again = /\d/.test(rest!) ? 'first ' : '';
  if (!before && start >= 1500) {
    return {
      kind: 'office',
      prompt: `In which decade did ${facts.name} ${again}become ${office}?`,
      ...decadeOptions(Math.floor(start / 10) * 10, facts.random),
      reveals: [from!],
    };
  }
  const century = Math.ceil(start / 100);
  // A reign on both sides of a turn of the century has two right answers.
  if (!to || Math.ceil(Number(to) / 100) !== century) return null;
  const first = shuffled(
    [0, 1, 2, 3].map((back) => century - back).filter((n) => n >= 1),
    facts.random,
  )[0]!;
  const label = (n: number) => `${centuryLabel(n)}${before ? ' BC' : ''}`;
  return {
    kind: 'century',
    prompt: `In which century was ${facts.name} the ${office}?`,
    answer: label(century),
    wrong: [0, 1, 2, 3]
      .map((step) => first + step)
      .filter((n) => n !== century)
      .map(label),
    reveals: [from!, label(century)],
  };
}

// ---------------------------------------------------------------------------
// Questions whose wrong options come from other articles
// ---------------------------------------------------------------------------

/** Rough kind of a description, so a person sits among people and a place among places. */
function descriptionKind(description: string, isPerson: boolean): string {
  if (isPerson) return 'person';
  if (/\b(?:species|genus|family|subfamily|tribe) of\b/i.test(description)) return 'nature';
  if (
    /\b(?:village|town|city|tower|monument|temple|museum|stadium|airport|cemetery|municipality|district|community|county|region|river|mountain|lake|island|station|church|building|park|road|street|bridge|place|school|suburb|parish|castle|stream)\b/i.test(
      description,
    )
  )
    return 'place';
  if (
    /\b(?:film|album|EP|song|single|novel|book|manga|musical|soundtrack|series|painting|game|magazine|play|opera|episode)\b/i.test(
      description,
    )
  )
    return 'work';
  if (
    /\b(?:team|club|season|tournament|championship|league|competition|results|event)\b/i.test(
      description,
    )
  )
    return 'sport';
  if (/\b(?:country|continent|capital|province|empire|peninsula|desert)\b/i.test(description))
    return 'land';
  if (
    /\b(?:company|brand|organi[sz]ation|agency|party|university|bank|airline|band)\b/i.test(
      description,
    )
  )
    return 'organisation';
  if (
    /\b(?:war|battle|conflict|revolution|attack|disaster|crash|earthquake|election)\b/i.test(
      description,
    )
  )
    return 'happening';
  if (/\b(?:dish|food|drink|cheese|bread|sauce|soup|fruit|dessert|cuisine)\b/i.test(description))
    return 'food';
  return 'thing';
}

interface Outline {
  title: string;
  text: string;
  kind: string;
}
const outlines = new WeakMap<QuestionArticle, Outline>();

/** Another article as a possible wrong option; a deck's questions share the same few dozen. */
function outline(other: QuestionArticle): Outline {
  const known = outlines.get(other);
  if (known) return known;
  const text = describe(other, articleSentences(other.snippet)[0] ?? '');
  const person = isPersonByCategories(other.categories ?? []) || personLike(text);
  const made = { title: other.title, text, kind: descriptionKind(text, person) };
  outlines.set(other, made);
  return made;
}

/** "Guyot in the Pacific Ocean" names a place or a maker; "Legal entity incorporated ..." names nothing. */
function namesSomething(text: string): boolean {
  return text
    .split(' ')
    .slice(1)
    .some((word) => /^[\p{Lu}\d]/u.test(word));
}

/** A dictionary definition of a whole class of things, not the short label of one thing. */
const DEFINES =
  /\b(?:that|which|whose|through|process|any|type of|kind of|form of|class of|group of|refers? to)\b/i;

/**
 * How far a wrong option sits from the answer, lower is closer. A player spots
 * the answer when it is the only option that names a place or a maker, or the
 * only one that labels a single thing among general definitions.
 */
function distance(answer: string, other: string): number {
  const named = Number(namesSomething(answer) !== namesSomething(other));
  const defines = Number(DEFINES.test(other) && !DEFINES.test(answer));
  return named * 2 + defines * 2 + Math.abs(other.length - answer.length) / 40;
}

/** Never beside someone's name, right or wrong. */
const ADULT =
  /\b(?:porn\w*|softcore|hardcore film|erotic\w*|sex\w*|ejaculat\w*|adult (?:film|model))\b/i;

/** Three known subjects of the same field: "Particle of light" beside "Attraction of masses". */
function kindredOptions({ article, description, random }: Facts): string[] {
  const group = KINDRED.find(({ field }) => field.test(description));
  if (!group) return [];
  const fits = group.subjects.filter(
    (subject) =>
      !sharesWord(subject.name, article.title) &&
      !sharesWord(subject.description, article.title) &&
      !mentions(subject.description, article.title),
  );
  // What the whole field has in common does not make two descriptions alike.
  const own = description.replace(/\b(?:planet|organ|gland|music|musical|genre)\b/gi, '');
  const picked: string[] = [];
  for (const { description: text } of shuffled(fits, random)) {
    if (picked.length === 3) break;
    if (!sharesWord(text, own)) picked.push(text);
  }
  return picked.length === 3 ? picked : [];
}

/** The details that tell one thing of a sort from another: names, places, peoples and years. */
function details(text: string): string[] {
  const [first = '', ...rest] = text.split(/[^\p{L}\p{N}'’-]+/u).filter(Boolean);
  const demonym = COUNTRIES.some((country) => country.demonyms.includes(first));
  return [...(demonym ? [first] : []), ...rest.filter((word) => /^[\p{Lu}\p{N}]/u.test(word))];
}

const UNITED_STATES = /\b(?:United States|American|U\.?S\.?A?)(?![\p{L}])/u;

/**
 * Three descriptions of related articles, such as "Submarine volcano in Tonga" beside
 * "Seamount in the Pacific Ocean": telling them apart takes knowing the subject. Each must
 * name something this article never mentions, so that it cannot be a second right answer.
 */
function relatedOptions(
  { article, description, everything, isPerson }: Facts,
  random: Random,
): string[] {
  const named = details(description).length > 0;
  // An article about a town in Ohio need not say that Ohio is in the United States.
  const american = US_STATES.some((state) => mentions(everything, state));
  // "Opera by Benjamin Britten" may sit beside another opera: only a word the answer lacks
  // would give the title's subject away.
  const unsaid = article.title
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word && !mentions(description, word))
    .join(' ');
  const kind = descriptionKind(description, isPerson);
  const close: { text: string; rank: number }[] = [];
  for (const raw of shuffled(article.related ?? [], random)) {
    // The answer is shown without its dates: options that kept theirs gave it away.
    const text = withoutBrackets(raw);
    const words = text.split(' ').length;
    if (words < 2 || words > LONGEST_DESCRIPTION_WORDS || ADULT.test(text)) continue;
    if (NO_LABEL.test(text) || (words < 4 && BROAD.test(text))) continue;
    if (american && UNITED_STATES.test(text)) continue;
    if (sharesWord(text, unsaid)) continue;
    // A description that names nothing has only its words to differ by.
    if (!named && sharesWord(text, description)) continue;
    // "Australians" says nothing new beside "Australian".
    if (
      named &&
      !details(text).some(
        (detail) =>
          !mentions(everything, detail) &&
          !sharesWord(detail, description) &&
          // Years alone do not make "British battlecruiser, 1916-1939" another ship.
          (/\D/.test(detail) || /\d{4}/.test(description)) &&
          !(detail === 'British' && /\bRoyal (?:Navy|Air Force)\b/.test(everything)),
      )
    )
      continue;
    if (close.some((other) => other.text.toLowerCase() === text.toLowerCase())) continue;
    // A long definition beside a short label is dismissed sooner, yet it beats a random article.
    const unlike =
      DEFINES.test(text) !== DEFINES.test(description) ||
      Math.abs(text.length - description.length) > 45 ||
      (!named && namesSomething(text));
    const sameKind = descriptionKind(text, personLike(text)) === kind;
    // "Ice hockey team in Ontario" stands closer to a football team than a rock band does.
    const akin = named && sharesWord(text, description);
    close.push({ text, rank: 2 * Number(unlike) + Number(!sameKind) + Number(named && !akin) });
  }
  return close
    .sort((a, b) => a.rank - b.rank)
    .slice(0, 3)
    .map(({ text }) => text);
}

/** "This is a list of subcultures", "Films made in 1966 include:": the start of a list, no label. */
const NO_LABEL = /^(?:this|these|the following)\b|\blists? of\b|:$|[()]/i;

/** So wide that it is often true as well: "Motor vehicle" for a car, "Amino acid" for levodopa. */
const BROAD =
  /\b(?:acid|chemical|compound|concept|condition|device|disease|disorder|drug|instrument|material|medication|object|organism|product|structure|substance|system|technology|term|vehicle)$/i;

/** "Basketball league season" beside "Football league season": the same label of its siblings. */
function twinOptions({ article, description, everything, random }: Facts): string[] {
  const twins = LABEL_TWINS.find(([label]) => label.test(description))?.[1];
  // "Human hormone" is no wrong answer for a compound whose article calls it a hormone.
  let options = twins?.filter((text) => !mentions(everything, text.split(' ').at(-1)!));
  if (!options && /\b(?:season|competition|match|tournament)$/i.test(description)) {
    for (const [pattern, sports] of SWAPPED_SPORTS) {
      const sport = pattern.exec(description)?.[0];
      // "1961 Detroit Titans football team" tells its sport.
      if (!sport || mentions(article.title, sport)) continue;
      options = sports
        .filter((other) => !mentions(everything, other) && !sport.toLowerCase().includes(other))
        .map((other) => description.replace(pattern, other))
        .map((text) => text[0]!.toUpperCase() + text.slice(1));
      break;
    }
  }
  return options && options.length >= 3 ? shuffled(options, random).slice(0, 3) : [];
}

/** "What is it?" with three other articles' own descriptions as the wrong options. */
function descriptionQuestion(facts: Facts): Draft | null {
  const { description, article } = facts;
  const words = description.split(' ').length;
  if (words < 2 || words > LONGEST_DESCRIPTION_WORDS) return null;
  if (!facts.lax && sharesWord(article.title, description)) return null;
  // A discography keeps this one: a card without a question cannot be played at all.
  if (LIST_TITLE.test(article.title)) return null;
  // Wikidata's stopgaps say nothing about the thing.
  if (/^(?:(?:general|generic|technical) term|name list)$/i.test(description)) return null;
  // "Telephone numbers in Lesotho" and "From 1870 to World War II" say what nothing is.
  if (description.toLowerCase().startsWith(facts.name.toLowerCase())) return null;
  if (
    /^(from|since|between|during|until|before|after|c\.)\s|^\d{1,4}\s*(to|–|-)\s*\d/i.test(
      description,
    )
  )
    return null;
  const related = relatedOptions(facts, facts.random);
  // "Village in Poland" beside "Town in Spain" is the place question asked worse.
  const kind = descriptionKind(description, facts.isPerson);
  // A leftover kind holds anything from a sport to a sauce: no contest.
  const twins = related.length === 3 ? [] : twinOptions(facts);
  const kindred =
    related.length === 3
      ? related
      : twins.length
        ? twins
        : kind === 'thing' || /\b(?:water waves|corals)\b/i.test(description)
          ? kindredOptions(facts)
          : [];
  if (!facts.lax && kind === 'thing' && !kindred.length) return null;
  // One or two neighbours still beat three strangers.
  const picked = kindred.length ? [...kindred] : related;
  const pool = shuffled(facts.others, facts.random)
    .map(outline)
    .filter(
      (other) =>
        (facts.lax || other.kind === kind) &&
        other.title !== article.title &&
        !ADULT.test(other.text) &&
        !NO_LABEL.test(other.text) &&
        // Nobody takes a person for a film.
        (other.kind === 'person') === facts.isPerson &&
        other.text.split(' ').length >= 2 &&
        other.text.split(' ').length <= LONGEST_DESCRIPTION_WORDS &&
        // Its own name in an option, or a word in common with the answer, settles it.
        !sharesWord(other.text, article.title) &&
        !sharesWord(other.text, description),
    )
    // The strict pass leaves out what a player would dismiss at once; the lax one only ranks it last.
    .filter((other) => facts.lax || distance(description, other.text) < 2)
    .sort(
      (a, b) =>
        // A leftover kind says nothing: two "things" are no closer for it.
        (kind === 'thing' ? 0 : Number(b.kind === kind) - Number(a.kind === kind)) ||
        distance(description, a.text) - distance(description, b.text),
    );
  for (const other of pool) {
    if (picked.length === 3) break;
    if (!picked.some((text) => sharesWord(text, other.text))) picked.push(other.text);
  }
  const longest = Math.max(...picked.map((text) => text.length));
  if (picked.length < 3 || description.length > longest * 1.8) return null;
  return {
    kind: 'what',
    prompt: facts.isPerson
      ? `Who ${facts.be} ${facts.name}?`
      : // "What is Black hole?" is no English, and a title does not say how it is used.
        `Which of these best describes ${facts.name}?`,
    answer: description,
    wrong: picked,
    reveals: bigWords(description),
  };
}

/** Subjects of an article that its title does not already tell. */
function topics(title: string, categories: readonly string[]): string[] {
  return categories.filter(
    (name) =>
      isTopicalCategory(name) &&
      name.length <= 60 &&
      name.includes(' ') &&
      !/\d/.test(name) &&
      !ADULT.test(name) &&
      !sharesWord(name, title),
  );
}

/**
 * What the article is filed under, for a list or an event nothing else can be asked about: a
 * card without a question cannot be played at all.
 */
function topicQuestion(facts: Facts): Draft | null {
  const { article, random, others } = facts;
  const own = topics(article.title, article.categories ?? []);
  // "Cryptographic primitives" is a subject to belong to, "H. H. Asquith" is not.
  const subject = own.find((name) => /\s\p{Ll}{4,}/u.test(name));
  const answer = subject ?? own[0];
  if (!answer || facts.isPerson) return null;
  const pool = shuffled(
    others.flatMap((other) => topics(article.title, other.categories ?? []).slice(0, 2)),
    random,
  )
    .filter((name) => !own.some((mine) => sharesWord(mine, name)) && !LIVES.test(name))
    .sort((a, b) => strange(answer, a) - strange(answer, b));
  const wrong = listSubjects(facts, answer);
  for (const name of pool) {
    if (wrong.length === 3) break;
    if (!wrong.some((other) => sharesWord(other, name))) wrong.push(name);
  }
  if (wrong.length < 3) return null;
  return {
    kind: 'topic',
    prompt: subject
      ? `Which of these subjects does ${listName(facts)} belong to?`
      : `Which of these is linked to ${listName(facts)}?`,
    answer,
    wrong,
    reveals: bigWords(answer),
  };
}

const LIST_WORDS = /^Lists of |[- ]related lists$/;
/** What other lists are filed under, by the two shapes such a subject has. */
const LIST_SUBJECTS = [
  'Lists of animal species',
  'Lists of buildings and structures',
  'Lists of motorsport venues',
  'Lists of writers by religion',
  'Lists of plant diseases',
  'Lists of television episodes',
  'Lists of ships by country',
  'Lists of fictional characters',
  'Lists of astronomical objects',
  'Lists of political offices',
  'Canadian sports-related lists',
  'Japanese railway-related lists',
  'Texas history-related lists',
  'Australian music-related lists',
  'Florida politics-related lists',
  'Indian film-related lists',
  'Scottish geography-related lists',
  'New York City crime-related lists',
];

/** Beside "Lists of animal species" only other lists: a tennis player would give it away. */
function listSubjects({ article, everything, random }: Facts, answer: string): string[] {
  if (!LIST_WORDS.test(answer)) return [];
  const bare = (name: string) => name.replace(LIST_WORDS, '');
  const own = [article.title, everything, ...(article.categories ?? [])].join(' ');
  return shuffled(LIST_SUBJECTS, random)
    .filter(
      (name) =>
        name.startsWith('Lists of') === answer.startsWith('Lists of') &&
        !sharesAnyWord(own, bare(name)),
    )
    .slice(0, 3);
}

/** Nobody takes an election for a group of people. */
const LIVES = /\b(?:people|births|deaths|alumni|burials|emigrants|descent)\b/i;
/** "Moroccan male tennis players", "Academic staff of ...": people by what they do. */
const PROFESSION =
  /\p{Ll}(?:ers|ors|ists|ians|actresses)\b|\b(?:men|women|staff|personnel|academics)\b/u;

const NO_PROFESSION = /\b(?:predators|towers|rivers|flowers|papers|computers|numbers|letters)\b/i;
const ofPeople = (name: string) => PROFESSION.test(name) && !NO_PROFESSION.test(name);

/** `distance` for subjects: a list of houses is filed under no group of people. */
function strange(answer: string, other: string): number {
  return distance(answer, other) + 3 * Number(ofPeople(answer) !== ofPeople(other));
}

const RULES: ReadonlyArray<(facts: Facts) => Draft | null> = [
  warQuestion,
  conferenceQuestion,
  seasonNetworkQuestion,
  natureQuestion,
  originQuestion,
  regionQuestion,
  oceanQuestion,
  officeQuestion,
  placeQuestion,
  centuryQuestion,
  categoryQuestion,
  categoryPlaceQuestion,
  starQuestion,
  madeInQuestion,
  decadeQuestion,
  beginningQuestion,
];

/** What a star is famous for, or a club plays, is no challenge: asked after everything else. */
const EASY_RULES: typeof RULES = [jobQuestion, sportQuestion];
/** How late a kind comes when a card has several: the higher, the easier it is to guess. */
const EASE: Readonly<Record<string, number>> = { 'origin-us': 1, job: 2, sport: 2 };

function whole(draft: Draft | null): draft is Draft {
  return (
    draft !== null &&
    draft.wrong.length === 3 &&
    new Set([draft.answer, ...draft.wrong].map((option) => option.toLowerCase())).size === 4
  );
}

/** What a player would call the same sort of question: the key to count `used` by. */
export const questionKind = (id: string) =>
  id
    .replace(/-us$/, '')
    // "Where is X from?" and "Which country does X come from?" read as one.
    .replace(/-hometown$/, '-origin')
    .replace(/-(?:beginning|born|office)$/, '-decade');

/** Too easy to ask beside a written question; see the last resort in `articleQuestions`. */
export const LAST_RESORT_IDS: ReadonlySet<string> = new Set([
  'article-what',
  'article-kind',
  'article-born',
  'article-job',
  'article-sport',
  'article-topic',
]);

/** Longest explanation shown under an answered question. */
const EXPLANATION_CHARS = 320;

/**
 * Up to `limit` questions about the article, each on a different fact. Wrong
 * options come from fixed lists of the same kind of thing; `others`, a handful
 * of other articles, serve the last resort.
 */
export function articleQuestions(
  article: QuestionArticle,
  random: Random,
  limit = 3,
  others: readonly QuestionArticle[] = [],
  /** How often each question id was asked already, so that a long game is not one question. */
  used: ReadonlyMap<string, number> = new Map(),
): BattleQuizQuestion[] {
  if (!article.snippet.trim() && !article.description?.trim()) return [];
  const facts = readFacts(article, random, others);
  // A list comes from no country and opened in no decade: only its subject can be asked about.
  const usable = LISTING.test(facts.article.title)
    ? []
    : [...shuffled(RULES, random), ...shuffled(EASY_RULES, random)]
        .map((rule) => rule(facts))
        .filter(whole);
  // "What is it?" is too easy to ask by choice: only when there is nothing else, so that a
  // battle is never stuck while the model that writes the real questions is down.
  const lastResort = () =>
    bornQuestion(facts) ??
    countyQuestion(facts) ??
    kindQuestion(facts) ??
    descriptionQuestion(facts) ??
    placeQuestion({ ...facts, lax: true }) ??
    descriptionQuestion({ ...facts, lax: true }) ??
    topicQuestion(facts);
  const form = (draft: Draft) => questionKind(`article-${draft.kind}`);
  const rank = (draft: Draft) => (EASE[draft.kind] ?? 0) * 1000 + (used.get(form(draft)) ?? 0);
  const sameForm = (a: Draft, b: Draft) => form(a) === form(b);
  // Four American towns as options answer "Which country?", so only the town is asked.
  const town = usable.find((draft) => draft.kind === 'hometown');
  const drafts = (usable.length ? usable : [lastResort()])
    .filter(whole)
    .filter((draft) => !town || draft === town || !sameForm(draft, town))
    .sort((a, b) => rank(a) - rank(b));
  const chosen: Draft[] = [];
  for (const draft of drafts) {
    if (chosen.length >= limit) break;
    const shows = (from: Draft, about: Draft) =>
      about.reveals.some((term) => [from.answer, from.prompt].some((text) => mentions(text, term)));
    if (
      chosen.some((other) => sameForm(other, draft) || shows(other, draft) || shows(draft, other))
    )
      continue;
    chosen.push(draft);
  }
  return chosen.map((draft, index) => {
    const options = shuffled([draft.answer, ...draft.wrong], random) as [
      string,
      string,
      string,
      string,
    ];
    // Shown once answered, so it must not answer a question still to come.
    const later = chosen.slice(index + 1).flatMap((next) => next.reveals);
    const told =
      facts.firstSentence.length <= EXPLANATION_CHARS &&
      !later.some((term) => mentions(facts.firstSentence, term));
    return {
      id: `article-${draft.kind}`,
      prompt: draft.prompt,
      options,
      answerIndex: options.indexOf(draft.answer) as 0 | 1 | 2 | 3,
      ...(told && facts.firstSentence ? { explanation: facts.firstSentence } : {}),
    };
  });
}
