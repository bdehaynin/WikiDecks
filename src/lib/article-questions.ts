/**
 * lib/article-questions.ts
 * ---------------------------------------------------------------------------
 * Real questions about an article, built without a network call or an AI
 * model: where is it, what was this person known for, what kind of creature
 * is it. A battle uses them for a card whose written trivia does not exist yet
 * (see `lib/server/trivia.ts`), which is most of the millions of cards.
 *
 * Owner's rules: never a sentence with a word missing, and never an exact
 * date or figure. A question is only asked when the text states its answer
 * plainly, so a rule that is not sure returns nothing and another one asks.
 */

import type { BattleQuizQuestion } from '@/lib/battles';
import { withoutEmptyBrackets } from '@/lib/card-summary';
import { isTopicalCategory } from '@/lib/categories/popular';
import {
  COUNTRIES,
  COUNTRY_ALIASES,
  FEATURES,
  LIVING_THINGS,
  OCCUPATIONS,
  SPORTS,
  US_STATES,
  WARS,
  WORKS,
  type Country,
} from '@/lib/article-question-banks';

/** What the questions are made from. `description` is Wikipedia's short one. */
export interface QuestionArticle {
  title: string;
  /** Opening paragraphs, or the short description when there are none. */
  snippet: string;
  description?: string;
  categories?: readonly string[];
}

type Random = () => number;

interface Draft {
  kind: string;
  prompt: string;
  answer: string;
  wrong: readonly string[];
  /** Words that would hand this answer over if another question showed them. */
  reveals: readonly string[];
  /** Asked only when the lower ones run out: the higher, the plainer. */
  tier?: 1 | 2 | 3;
}

interface Facts {
  article: QuestionArticle;
  /** The title without its bracketed hint: "Kranky" for "Kranky (record label)". */
  name: string;
  description: string;
  firstSentence: string;
  /** Everything the card knows, to keep a second right answer out of the options. */
  everything: string;
  categories: readonly string[];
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

function definitionPart(phrase: string): string {
  const words = phrase.split(' ').length;
  return phrase && words >= 2 && words <= LONGEST_DESCRIPTION_WORDS ? capital(phrase) : '';
}

/** The short description without its bracketed dates; else what the first sentence says it is. */
function describe(article: QuestionArticle, firstSentence: string): string {
  const own = article.description?.trim() ?? '';
  // Some cards hold their opening text there instead.
  const usable = own && !/[.!?]\s|\.$/.test(own) && own.split(' ').length <= 14;
  const text = usable ? own : definition(firstSentence);
  return text.replace(/\s*\([^)]*\)/g, '').trim();
}

/** Housekeeping that `isTopicalCategory` lets through, and topics that are only a date. */
const NOT_A_TOPIC =
  /articles|wikipedia|tracking|^cite |wikidata|webarchive|templates?\b|infobox|living people|dynamic lists|with(?:out)? (?:an? )?(?:image|errors|missing)|errors|errata|locally defined|link is|missing|harv|sfn|\d/i;
/** Nobody's faith, origins, health, private life or crimes make a quiz answer, nor anything lewd. */
const PRIVATE_OR_LEWD =
  /porn|erotic|sex|nud(?:e|ity)|lgbt|gay|lesbian|bisexual|trans(?:gender|phobi)|jew|muslim|islam|sunni|shia|christians|catholics|atheis|semiti|descent|african-american|convict|criminal|murder|rape|suicide|killed|abuse|diseases?\b|people with|disorder|addict|nazi|genocide|slave/i;
const isTopic = (name: string) =>
  isTopicalCategory(name) && !NOT_A_TOPIC.test(name) && !PRIVATE_OR_LEWD.test(name);

/** The title as a sentence says it: "the Colosseum" when the article opens with "The Colosseum". */
function spokenName(title: string, firstSentence: string): string {
  const at = firstSentence.toLowerCase().indexOf(`the ${title.toLowerCase()} `);
  const starts = at === 0 || (at > 0 && firstSentence[at - 1] === ' ');
  // "On the Lake Baikal shore" is about something else: only the opening words count.
  return starts && at < 40 ? `the ${title}` : title;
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
  article: QuestionArticle,
  random: Random,
  others: readonly QuestionArticle[],
): Facts {
  const firstSentence = articleSentences(article.snippet)[0] ?? '';
  const categories = article.categories ?? [];
  const born = categories.some((name) => /\bbirths$/.test(name));
  const dead = categories.some((name) => /\bdeaths$/.test(name));
  const living = categories.includes('Living people');
  const description = describe(article, firstSentence);
  return {
    article,
    name: spokenName(article.title.replace(/\s*\([^)]*\)\s*$/, '') || article.title, firstSentence),
    description,
    firstSentence,
    everything: [article.description, article.snippet, ...categories].join(' '),
    categories: categories.filter(isTopic),
    isPerson: born || dead || living || personLike(description),
    be:
      dead || (!living && /[–-]\s?\d{3,4}\)|\bdied\b/.test(article.description ?? ''))
        ? 'was'
        : 'is',
    plural: !(born || dead || living) && isPlural(article.title, firstSentence),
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
  return [...pool.filter(near), ...pool.filter((country) => !near(country))]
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
const LISTING = /^(?:Lists?|Bibliography|Index|Timeline|Outline|Glossary)\b/i;

const FORMER_STATE =
  /\b(?:Soviet|Ottoman|Roman|Byzantine|Yugoslav|Czechoslovak|Austro-Hungarian|Prussian|Ancient|Medieval|empire|kingdom|colonial|born|emigrant|descent)\b|\p{L}-(?=\p{Lu})/iu;

/** Where a person, band, film or company comes from. */
function originQuestion(facts: Facts): Draft | null {
  const opening = `${facts.description} ${facts.firstSentence}`;
  if (FORMER_STATE.test(opening) || LISTING.test(facts.article.title)) return null;
  const [country, second] = nationalities(opening);
  if (!country || second || !nationalities(facts.description || facts.firstSentence).length)
    return null;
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
  const place =
    descriptionKind(facts.description, facts.isPerson) === 'place' ||
    /\b(?:archipelago|territory|province|dependency)\b/i.test(facts.description);
  const did = facts.be === 'was' ? 'did' : facts.plural ? 'do' : 'does';
  return {
    kind: 'origin',
    prompt: `Which country ${did} ${facts.name} ${place ? 'belong to' : 'come from'}?`,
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

/** Things that happened somewhere, rather than stand there. */
const HAPPENING =
  /\b(?:attacks?|battle|bombing|crash|disaster|earthquake|election|explosion|festival|fire|flood|massacre|riots?|shooting|siege|strike|tornado|war)\b/i;
/** A violent death is no place to ask about. */
const VIOLENT_DEATH = /^(?:Killing|Murder|Death|Shooting|Assassination|Disappearance|Lynching)s?\b/;

/** Where on the map it is, from a description that ends in a place. */
function placeQuestion(facts: Facts): Draft | null {
  if (facts.isPerson || VIOLENT_DEATH.test(facts.article.title)) return null;
  const happened = HAPPENING.test(`${facts.article.title} ${facts.description}`);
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
      prompt: happened
        ? `In which US state did ${facts.name} take place?`
        : `In which US state would you find ${facts.name}?`,
      answer: state,
      wrong: wrong.slice(0, 3),
      reveals: [state],
    };
  }
  // A state in the title makes the country a gift.
  if (name === 'United States' || sharesWord(title, state)) return null;
  const country = COUNTRIES.find((entry) => entry.name === name);
  if (!country || countryTerms(country).some((term) => sharesWord(title, term))) return null;
  return {
    kind: 'place',
    prompt: happened
      ? `In which country did ${facts.name} take place?`
      : `Where in the world ${facts.plural ? 'are' : 'is'} ${facts.name}${/\b(?:language|dialect)\b/i.test(facts.description) ? ' spoken' : ''}?`,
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
    .split(/,|\sand\s|\sfrom\s|\sof\s|\swho\s|\sat\s|\/|\sfor\s|\sin\s/)[0]!
    .trim();
  const job = jobIn(head);
  return job ? { job, head } : null;
}

function personLike(description: string): boolean {
  const job = firstJob(description);
  return job !== null && nationalities(job.head).length > 0;
}

function jobQuestion(facts: Facts): Draft | null {
  if (!facts.isPerson) return null;
  const found = firstJob(facts.description);
  if (!found) return null;
  const { job } = found;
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

function centuryQuestion(facts: Facts): Draft | null {
  const year = Number(
    facts.article.categories?.map((c) => /^(\d{3,4}) births$/.exec(c)?.[1]).find(Boolean),
  );
  // Everyone guesses the 20th century.
  if (!year || year >= 1890 || /\d/.test(facts.article.title)) return null;
  const century = Math.floor((year - 1) / 100) + 1;
  const label = (n: number) =>
    `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'} century`;
  const nearby = [century - 3, century - 2, century - 1, century + 1, century + 2, century + 3];
  return {
    kind: 'century',
    prompt: `In which century was ${facts.name} born?`,
    answer: label(century),
    wrong: shuffled(
      nearby.filter((n) => n >= 1 && n <= 20),
      facts.random,
    )
      .slice(0, 3)
      .map(label),
    reveals: [label(century), String(year)],
  };
}

// ---------------------------------------------------------------------------
// Nature, sport, works, places, wars
// ---------------------------------------------------------------------------

function natureQuestion(facts: Facts): Draft | null {
  const rank =
    /^(?:Extinct |Fossil )?(?:species|genus|subspecies|family|subfamily|superfamily|tribe|order) of (.+)$/i.exec(
      facts.description,
    )?.[1];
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
  if (!sport || facts.isPerson) return null;
  if (sport[1].test(facts.article.title) || sharesWord(facts.article.title, sport[0])) return null;
  if (
    !/\b(?:team|club|season|league|tournament|championship|cup|competition|event|games?|match|division|round|stadium|results?|award|trophy)\b/i.test(
      text,
    )
  )
    return null;
  const wrong = shuffled(SPORTS, facts.random).filter(
    (other) => other !== sport && !other[1].test(facts.everything),
  );
  return {
    kind: 'sport',
    prompt: `Which sport is linked to ${facts.name}?`,
    answer: sport[0],
    wrong: wrong.slice(0, 3).map(([name]) => name),
    reveals: [sport[0]],
  };
}

function kindQuestion(facts: Facts): Draft | null {
  if (facts.isPerson) return null;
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

function warQuestion(facts: Facts): Draft | null {
  if (
    !/\b(?:battle|siege|campaign|operation|raid|offensive|treaty|army|regiment|division|brigade)\b/i.test(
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
      facts.firstSentence
        .replace(/First World War/g, 'World War I')
        .replace(/Second World War/g, 'World War II'),
      war[0],
    )
  )
    return null;
  // The eight wars nearest in time, so the era alone does not answer it.
  const near = [...WARS]
    .filter((other) => other !== war)
    .sort((a, b) => Math.abs(a[1] - war[1]) - Math.abs(b[1] - war[1]))
    .slice(0, 6);
  return {
    kind: 'war',
    prompt: `Which war was ${facts.name} part of?`,
    answer: war[0],
    wrong: shuffled(near, facts.random)
      .slice(0, 3)
      .map(([name]) => name),
    reveals: [war[0]],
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
    /\b(?:film|album|song|single|novel|book|series|painting|game|magazine|play|opera|episode)\b/i.test(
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
  const person =
    (other.categories ?? []).some((name) => /\b(?:births|deaths)$|^Living people$/.test(name)) ||
    personLike(text);
  const made = { title: other.title, text, kind: descriptionKind(text, person) };
  outlines.set(other, made);
  return made;
}

/** "What is it?" with three other articles' own descriptions as the wrong options. */
function descriptionQuestion(facts: Facts): Draft | null {
  const { description, article } = facts;
  const words = description.split(' ').length;
  if (words < 2 || words > LONGEST_DESCRIPTION_WORDS) return null;
  if (!facts.lax && sharesWord(article.title, description)) return null;
  if (LISTING.test(article.title)) return null;
  // "Village in Poland" beside "Town in Spain" is the place question asked worse.
  const kind = descriptionKind(description, facts.isPerson);
  const picked: string[] = [];
  const pool = shuffled(facts.others, facts.random)
    .map(outline)
    .filter(
      (other) =>
        (facts.lax || other.kind === kind) &&
        other.title !== article.title &&
        other.text.split(' ').length >= 2 &&
        other.text.split(' ').length <= LONGEST_DESCRIPTION_WORDS &&
        // Its own name in an option, or a word in common with the answer, settles it.
        !sharesWord(other.text, article.title) &&
        !sharesWord(other.text, description),
    )
    .sort(
      (a, b) =>
        Number(b.kind === kind) - Number(a.kind === kind) ||
        Math.abs(a.text.length - description.length) - Math.abs(b.text.length - description.length),
    );
  for (const other of pool) {
    if (picked.length === 3) break;
    if (!picked.some((text) => sharesWord(text, other.text))) picked.push(other.text);
  }
  const longest = Math.max(...picked.map((text) => text.length));
  if (picked.length < 3 || description.length > longest * 1.8) return null;
  return {
    kind: 'what',
    prompt: `${facts.isPerson ? 'Who' : 'What'} ${facts.plural ? 'are' : facts.be} ${facts.name}?`,
    answer: description,
    wrong: picked,
    reveals: bigWords(description),
    tier: facts.lax ? 3 : 1,
  };
}

/** The most telling category, against categories of other articles. Nearly every card has one. */
function topicQuestion(facts: Facts): Draft | null {
  const usable = (name: string, title: string) =>
    name.length <= 48 && name.includes(' ') && (facts.lax || !sharesWord(name, title));
  const answer = shuffled(facts.categories, facts.random).find((name) =>
    usable(name, facts.article.title),
  );
  if (!answer) return null;
  const wrong: string[] = [];
  // Topics of the same kind of article first: "Almond confectionery" fools nobody about a singer.
  const kind = descriptionKind(facts.description, facts.isPerson);
  const near = shuffled(facts.others, facts.random).sort(
    (a, b) => Number(outline(b).kind === kind) - Number(outline(a).kind === kind),
  );
  for (const other of near) {
    const name = (other.categories ?? []).find(
      (entry) =>
        isTopic(entry) &&
        usable(entry, facts.article.title) &&
        !sharesWord(entry, facts.everything) &&
        !wrong.some((taken) => sharesWord(taken, entry)),
    );
    if (name) wrong.push(name);
    if (wrong.length === 3) break;
  }
  return {
    kind: 'topic',
    prompt: `Which of these lists ${facts.plural ? 'do' : 'does'} ${facts.name} belong on?`,
    answer,
    wrong,
    reveals: bigWords(answer),
    tier: facts.lax ? 3 : 2,
  };
}

const RULES: ReadonlyArray<(facts: Facts) => Draft | null> = [
  warQuestion,
  natureQuestion,
  jobQuestion,
  sportQuestion,
  originQuestion,
  regionQuestion,
  placeQuestion,
  centuryQuestion,
  kindQuestion,
  descriptionQuestion,
  topicQuestion,
];

function whole(draft: Draft | null): draft is Draft {
  return (
    draft !== null &&
    draft.wrong.length === 3 &&
    new Set([draft.answer, ...draft.wrong].map((option) => option.toLowerCase())).size === 4
  );
}

/** Longest explanation shown under an answered question. */
const EXPLANATION_CHARS = 320;

/**
 * Up to `limit` questions about the article, each on a different fact. Wrong
 * options come from fixed lists of the same kind of thing; `others`, a handful
 * of other articles, allow two more kinds of question.
 */
export function articleQuestions(
  article: QuestionArticle,
  random: Random,
  limit = 3,
  others: readonly QuestionArticle[] = [],
): BattleQuizQuestion[] {
  if (!article.snippet.trim() && !article.description?.trim()) return [];
  const facts = readFacts(article, random, others);
  const usable = shuffled(RULES, random)
    .map((rule) => rule(facts))
    .filter(whole);
  const lax = { ...facts, lax: true };
  const drafts = (usable.length ? usable : [descriptionQuestion(lax), topicQuestion(lax)])
    .filter(whole)
    .sort((a, b) => (a.tier ?? 0) - (b.tier ?? 0));
  const chosen: Draft[] = [];
  for (const draft of drafts) {
    if (chosen.length >= limit) break;
    const shows = (from: Draft, about: Draft) =>
      about.reveals.some((term) => [from.answer, from.prompt].some((text) => mentions(text, term)));
    if (
      chosen.some(
        (other) => other.kind === draft.kind || shows(other, draft) || shows(draft, other),
      )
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
