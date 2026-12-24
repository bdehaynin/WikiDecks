import { evaluateTacticalEnd, tacticalDamage, type BattleQuizQuestion } from '@/lib/battles';
import { withoutEmptyBrackets } from '@/lib/card-summary';
import type { RarityTier } from '@/lib/scoring';
import type { BattleRatingResult } from './battle-rating';
import { battleAttack } from './linked-cards';
import { trendingBonus } from './trending';

export const PARTY_MIN = 3;
export const PARTY_MAX = 300;
export const PARTY_QUESTIONS = 15;
export const QUESTION_MS = 15_000;
/** Long enough to read the answer's explanation before the next question. */
export const REVEAL_MS = 6_000;
/** An answer tapped on the last second still arrives: the clock shows 0 meanwhile. */
export const PARTY_GRACE_MS = 1_500;
export const BATTLE_EXPIRY_MS = 24 * 60 * 60 * 1000;
/**
 * Time a player has for each move in a 1v1 battle: accepting, locking a
 * deck, attacking, or starting to defend. The clock restarts whenever the
 * move passes to the other player. The player who lets it run out loses
 * (see `settleTurnTimeout`).
 */
export const TURN_MS = 24 * 60 * 60 * 1000;
/**
 * Time a defender has for each question once it is on screen. Questions are
 * sent one at a time and only when the defender opens them, so the answer
 * can't be looked up on Wikipedia first.
 */
export const DEFENSE_QUESTION_MS = 20_000;
/** Network slack the server allows past the visible clock. */
export const DEFENSE_GRACE_MS = 2_000;
/** Stored as the answer when the clock runs out; never a real option. */
export const TIMED_OUT = -1;
/** A deck is three cards about three different articles. */
export const BATTLE_DECK_CARDS = 3;
/** Shown when a player tries to start a battle without a playable deck. */
export const NEED_CARDS_MESSAGE =
  'You need three free cards about three different articles to battle. Open a pack to get more.';
/** Locks that keep a copy out of a new battle deck (a pending trade does not). */
export const BATTLE_UNAVAILABLE_LOCKS: readonly string[] = [
  'Auction',
  'Active battle',
  'Battle room',
  'Group battle',
];
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';

export interface BattleCard {
  isSensitive?: boolean;
  categories?: string[];
  copyId: string;
  id: string;
  title: string;
  /** Canonical Wikipedia title for links; battles stored before it fall back to `title`. */
  wikiTitle?: string;
  image: string | null;
  rarity: RarityTier;
  atk: number;
  def: number;
  snippet: string;
  /** The article was among Wikipedia's most read when the deck locked. */
  trending?: boolean;
  /** Linked on Wikipedia to another card in the same deck: +10% attack. */
  linked?: boolean;
}

export interface Fighter {
  id: string;
  username: string;
  /** True for a player run by the game; refreshed from the account on each view. */
  isBot?: boolean;
  deck: BattleCard[];
  hp: number;
  maxHp: number;
  used: string[];
}

export interface DefenseAnswer {
  questionId: string;
  submitted: number;
  correctOption: number;
}

/** One answered defense question, kept after the turn for the battle recap. */
export interface QuestionReview {
  prompt: string;
  answer: string;
  /** The option the defender chose; null when the clock ran out. */
  chosen: string | null;
  correct: boolean;
  explanation?: string;
}

export interface BattleTurn {
  attackerId: string;
  defenderId: string;
  card: BattleCard;
  correct: number;
  total: number;
  damage: number;
  hpBefore: number;
  hpAfter: number;
  /** Battles stored before recaps existed have none. */
  review?: QuestionReview[];
}

/**
 * Link to the card's Wikipedia article that scrolls to and highlights the
 * answer (a text fragment). Browsers without text-fragment support, or an
 * answer worded differently in the article, simply open the article.
 */
export function articleFactUrl(card: Pick<BattleCard, 'title' | 'wikiTitle'>, answer: string) {
  const page = `https://en.wikipedia.org/wiki/${encodeURIComponent((card.wikiTitle ?? card.title).replace(/ /g, '_'))}`;
  const fragment = answer.trim();
  if (!fragment) return page;
  // `-`, `,` and `&` have meaning inside a text directive.
  return `${page}#:~:text=${encodeURIComponent(fragment).replace(/-/g, '%2D')}`;
}

export interface BattleState {
  players: [Fighter, Fighter];
  turnUserId: string | null;
  quizzes: Record<string, BattleQuizQuestion[]>;
  pending: {
    cardId: string;
    attackerId: string;
    answers: DefenseAnswer[];
    /** When the current question was opened; null until the defender opens it. */
    openedAt?: number | null;
  } | null;
  history: BattleTurn[];
  winnerId: string | null;
  /**
   * `timeout`: a player let their 24-hour turn clock run out. With a winner,
   * the idle player lost; without one, nobody had attacked yet (a draw).
   */
  reason: 'ko' | 'hp' | 'forfeit' | 'timeout' | null;
  /**
   * Players paid nothing for this battle because it was a practice match: a
   * battle against a player run by the game past their daily rewarded ones
   * (`TIER_LIMITS.dailyDuels`). Set when the battle is settled.
   */
  practice?: string[];
}

export interface PartyPlayer {
  id: string;
  username: string;
  card: BattleCard | null;
  score: number;
}

export interface PartyQuestion {
  card: BattleCard;
  proposedBy: string | null;
  quiz: BattleQuizQuestion;
}

export interface PartyState {
  /** When the host last looked at the waiting room (see `partyHostAway`). */
  hostSeenAt?: number;
  players: PartyPlayer[];
  questions: PartyQuestion[];
  index: number;
  phase: 'lobby' | 'question' | 'reveal' | 'finished' | 'cancelled';
  endsAt: number | null;
  answers: Record<string, number>;
  /** Its host deleted their account: it does not count as a group its new owner created. */
  inherited?: boolean;
  reveal: {
    correctOption: number;
    counts: number[];
    answeredTotal: number;
    points: number;
  } | null;
}

export function partyPoints(correctCount: number, total: number): number {
  if (total <= 0 || correctCount <= 0) return 0;
  return 10 * correctCount < total ? 30 : 2 * correctCount <= total ? 20 : 10;
}

export function partyEligible(rarity: RarityTier): boolean {
  return ['RARE', 'SUPER_RARE', 'ULTRA_RARE', 'LEGENDARY'].includes(rarity);
}

export function partyCode(random: () => number): string {
  return Array.from(
    { length: 6 },
    () => CODE_ALPHABET[Math.floor(random() * CODE_ALPHABET.length)],
  ).join('');
}

const CLOZE_STOPWORDS = new Set(
  (
    'about after before their there these those which where while would during through known ' +
    'between because however although another against within without around including ' +
    'several various become became should could others itself whose upon among'
  ).split(' '),
);
const NAME_STOPWORDS = new Set(
  (
    'The A An In On At It Its He She His Her They Their This That These Those After Before ' +
    'During From With When While Although However Since Following As By For Of To And But Or ' +
    'January February March April May June July August September October November December ' +
    'Monday Tuesday Wednesday Thursday Friday Saturday Sunday'
  ).split(' '),
);
const YEAR_PATTERN = /\b(1[0-9]{3}|20[0-2][0-9])\b/g;
const NAME_PATTERN = /\p{Lu}[\p{L}'’-]+(?:\s+\p{Lu}[\p{L}'’-]+)*/gu;
const WORD_PATTERN = /\b[a-z][a-z-]{5,}\b/g;
const YEAR_OFFSETS = [1, -1, 2, -2, 3, -3, 5, -5, 7, -7, 10, -10, 12, -15, 20, -20];

type ClozeKind = 'year' | 'name' | 'word';

/**
 * Backup wrong options for short articles that name too few other terms.
 * Article terms always come first; these are matched to the answer by word
 * ending and length so they read as the same kind of word.
 */
const FALLBACK_DEMONYMS = (
  'American British French German Italian Spanish Russian Chinese Japanese Indian Canadian ' +
  'Australian Mexican Brazilian Dutch Swedish Norwegian Polish Irish Scottish Greek Turkish ' +
  'Egyptian Korean Persian Austrian Belgian Danish Finnish Hungarian Portuguese Argentine ' +
  'Welsh English Roman Byzantine Ottoman Celtic Gaelic Nordic Baltic Arabic Hellenic Slavic ' +
  'Frankish Prussian Venetian Flemish Catalan Basque Bavarian Mongolian Iranian Nigerian ' +
  'Kenyan Chilean Peruvian Colombian Cuban Filipino Thai Vietnamese Indonesian Malaysian'
).split(' ');
/** Nationality-style names ("American", "Frankish"): the only names a generic list can match. */
const DEMONYM_SHAPE = /^\p{Lu}\p{L}+(an|ish|ese|ch|ic|i)$/u;
/** One-word countries, so a missing country sits among countries, not nationalities. */
const COUNTRIES = (
  'Albania Algeria Angola Argentina Armenia Australia Austria Azerbaijan Bangladesh Belarus ' +
  'Belgium Bolivia Botswana Brazil Bulgaria Cambodia Cameroon Canada Chad Chile China Colombia ' +
  'Croatia Cuba Cyprus Denmark Ecuador Egypt Eritrea Estonia Ethiopia Finland France Gabon ' +
  'Georgia Germany Ghana Greece Guatemala Haiti Honduras Hungary Iceland India Indonesia Iran ' +
  'Iraq Ireland Israel Italy Jamaica Japan Jordan Kazakhstan Kenya Kosovo Kuwait Laos Latvia ' +
  'Lebanon Liberia Libya Lithuania Luxembourg Madagascar Malawi Malaysia Mali Malta Mexico ' +
  'Moldova Mongolia Montenegro Morocco Mozambique Myanmar Namibia Nepal Netherlands Nicaragua ' +
  'Niger Nigeria Norway Oman Pakistan Panama Paraguay Peru Philippines Poland Portugal Qatar ' +
  'Romania Russia Rwanda Senegal Serbia Slovakia Slovenia Somalia Spain Sudan Sweden ' +
  'Switzerland Syria Taiwan Tajikistan Tanzania Thailand Togo Tunisia Turkey Turkmenistan ' +
  'Uganda Ukraine Uruguay Uzbekistan Venezuela Vietnam Yemen Zambia Zimbabwe'
).split(' ');
const COUNTRY_NAMES: ReadonlySet<string> = new Set(COUNTRIES);
const isDemonym = (name: string) => DEMONYM_SHAPE.test(name) && !COUNTRY_NAMES.has(name);
/**
 * Generic wrong words, one group per kind of thing, so that every option fits
 * the blank: a building among buildings, a job among jobs.
 */
const WORD_GROUPS: Readonly<Record<string, readonly string[]>> = Object.fromEntries(
  Object.entries({
    past:
      'established founded designed published recorded elected appointed located discovered ' +
      'described composed directed organized abandoned translated performed defeated destroyed ' +
      'purchased inspired restored introduced demolished sponsored converted expanded inherited',
    ing:
      'building painting writing teaching training fighting farming mining racing singing ' +
      'fishing sailing trading hunting climbing dancing swimming printing',
    adjective:
      'national regional political cultural historical industrial medical musical natural ' +
      'classical tropical coastal official original personal federal provincial agricultural ' +
      'scientific economic academic athletic romantic dramatic electronic volcanic ' +
      'literary military primary secondary monetary planetary famous religious dangerous ' +
      'mountainous ambitious active creative executive defensive progressive collective',
    adverb: 'mostly rarely officially originally previously formerly briefly partly initially',
    person:
      'journalist novelist scientist chemist physicist economist botanist guitarist ' +
      'composer producer engineer teacher painter minister soldier geographer astronomer ' +
      'governor senator inventor sculptor professor ambassador explorer architect merchant ' +
      'politician musician mathematician historian lawyer singer actress footballer swimmer',
    place: 'village island region peninsula mountain valley district province suburb desert forest',
    places: 'families villages islands rivers mountains forests churches temples castles valleys',
    building:
      'fortress cathedral museum hospital library theatre castle palace temple monastery ' +
      'stadium lighthouse observatory prison bridge factory',
    group:
      'university institute foundation committee ministry federation company orchestra ' +
      'parliament laboratory newspaper airline',
    work: 'novel magazine documentary musical symphony painting textbook poem sculpture ballad',
    event:
      'battle campaign treaty election tournament festival expedition ceremony revolution ' +
      'earthquake rebellion exhibition',
    time: 'century decade season month',
    taxon: 'species family genus order class tribe',
    concept:
      'development movement instrument department tradition collection position territory ' +
      'monument settlement invention currency language religion',
  }).map(([kind, words]) => [kind, words.split(' ')]),
);
const WORD_KIND = new Map(
  Object.entries(WORD_GROUPS).flatMap(([kind, words]) =>
    words.map((word) => [word, kind] as [string, string]),
  ),
);
/** Nouns whose ending reads like an adjective, a verb or a plural. */
const ENDING_EXCEPTIONS = new Set(
  (
    'hospital journal festival capital animal arrival signal material memorial terminal admiral ' +
    'general mineral manual funeral approval proposal removal interval carnival individual ' +
    'archive native detective initiative perspective alternative music public republic critic ' +
    'clinic fabric traffic comic mosaic hundred sacred butterfly assembly supply morning evening ' +
    'spring string species series headquarters politics physics mathematics athletics economics'
  ).split(' '),
);

/** What kind of word it is, from the lists above or its ending. Null when unsure. */
function wordKind(word: string): string | null {
  const listed = WORD_KIND.get(word);
  if (listed) return listed;
  if (word.includes('-') || ENDING_EXCEPTIONS.has(word)) return null;
  if (/[^e]ed$/.test(word)) return 'past';
  if (/ing$/.test(word)) return 'ing';
  if (/ly$/.test(word)) return 'adverb';
  if (/(?:ical|ial|onal|ous|ive|ic)$/.test(word)) return 'adjective';
  if (/(?:ologist|graphist|graphers?|ician|wright)$/.test(word)) return 'person';
  return null;
}

/** "village" and "villages", "family" and "families": one word for a player. */
function wordStem(word: string): string {
  return word
    .toLowerCase()
    .replace(/ies$/, 'y')
    .replace(/(ch|sh|x|ss)es$/, '$1')
    .replace(/([^s])s$/, '$1');
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsTerm(text: string, term: string): boolean {
  return new RegExp(`(?<![\\p{L}\\d])${escapeRegExp(term)}(?![\\p{L}\\d])`, 'iu').test(text);
}

/** Capitalised phrases, minus sentence openers, stopwords and the title's own words. */
function clozeNames(sentence: string, titleWords: ReadonlySet<string>): string[] {
  const names: string[] = [];
  const quoted = [...sentence.matchAll(/["“][^"”]*["”]/g)].map((m) => [
    m.index ?? 0,
    (m.index ?? 0) + m[0].length,
  ]);
  for (const match of sentence.matchAll(NAME_PATTERN)) {
    const at = match.index ?? 0;
    // Skip sentence openers and words inside quoted titles.
    if (at === 0 || quoted.some(([from, to]) => at > from! && at < to!)) continue;
    const words = match[0].split(/\s+/).filter((word) => !NAME_STOPWORDS.has(word));
    const name = words.join(' ');
    if (
      name.length < 4 ||
      name.endsWith('-') ||
      words.some((word) => titleWords.has(word.toLowerCase()))
    )
      continue;
    if (!names.includes(name)) names.push(name);
  }
  return names;
}

function clozeWords(sentence: string, titleWords: ReadonlySet<string>): string[] {
  return [...new Set(sentence.match(WORD_PATTERN) ?? [])].filter(
    (word) => !CLOZE_STOPWORDS.has(word) && !titleWords.has(word),
  );
}

/** Whether at most `limit` letters separate two words. */
function withinEdits(a: string, b: string, limit: number): boolean {
  if (Math.abs(a.length - b.length) > limit) return false;
  let row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) {
      next.push(
        Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)),
      );
    }
    row = next;
  }
  return row[b.length]! <= limit;
}

/**
 * Whether the title, shown above the question, gives the answer away: a plural
 * ("Volcanoes" for "Volcano") or another spelling of one of its words.
 */
function hintedByTitle(answer: string, titleWords: ReadonlySet<string>): boolean {
  return answer
    .toLowerCase()
    .split(/\s+/)
    .some(
      (word) =>
        word.length >= 5 &&
        [...titleWords].some(
          (title) => title.length >= 5 && withinEdits(word, title, title.length >= 7 ? 2 : 1),
        ),
    );
}

/** Words for the same people: offered together, two answers could be right. */
const SAME_PEOPLE = [
  ['British', 'English', 'Scottish', 'Welsh'],
  ['Iranian', 'Persian'],
  ['German', 'Prussian'],
  ['Ottoman', 'Turkish'],
  ['Greek', 'Hellenic'],
];
/** Words that can both be true of the same thing. */
const SAME_MEANING = [
  'located situated',
  'established founded created formed organized',
  'released recorded published issued introduced launched',
  'directed produced written composed recorded performed',
  'designed developed built constructed invented',
  'elected appointed',
  'numerous various several multiple',
  'municipality community village commune township settlement',
  'district province county region territory',
  'castle fortress palace',
  'company corporation business',
  'university institute college',
  'famous notable popular',
  'formerly previously originally initially',
  'mostly mainly largely primarily partly',
  'national federal',
  'battle campaign',
  'composer musician guitarist singer pianist',
  'scientist chemist physicist botanist mathematician astronomer',
  'writer author novelist journalist',
  'politician minister senator governor lawyer',
  'historic historical',
  'economic monetary financial',
].map((words) => words.split(' '));

function sameMeaning(a: string, b: string): boolean {
  return (
    wordStem(a) === wordStem(b) ||
    [...SAME_PEOPLE, ...SAME_MEANING].some((group) => group.includes(a) && group.includes(b))
  );
}

/** Names the text puts after "in", "near" or "at": places, as opposed to people and works. */
function placeNames(text: string): (name: string) => boolean {
  const known = new Map<string, boolean>();
  return (name) => {
    let place = known.get(name);
    if (place === undefined) {
      place =
        COUNTRY_NAMES.has(name) ||
        /^(?:United|Soviet|New|North|South|East|West) /.test(name) ||
        new RegExp(
          `(?:^|\\s)(?:in|near|at|to|from)\\s+(?:the\\s+)?${escapeRegExp(name)}(?![\\p{L}\\d])`,
          'iu',
        ).test(text);
      known.set(name, place);
    }
    return place;
  };
}

/**
 * Years a player can be asked for. "As of 2023" and census years could be any
 * year, and "1000 m" is not a year.
 */
function clozeYears(sentence: string): string[] {
  const years = [...sentence.matchAll(YEAR_PATTERN)]
    .filter((match) => {
      const before = sentence.slice(0, match.index);
      const after = sentence.slice(match.index + match[0].length);
      return !(
        /\bas (?:of|at)(?: the)?(?: \p{L}+)?(?: \d{1,2},?)?\s*$/iu.test(before) ||
        /[$€£¥]\s?$/.test(before) ||
        /^(?:\s+\p{L}+)?\s+census/iu.test(after) ||
        /^[\s-]*(?:m|km|mi|ft|kg|metres?|meters?|miles?|feet|yards?|people|inhabitants)(?!\p{L})/iu.test(
          after,
        )
      );
    })
    .map((match) => match[0]);
  return [...new Set(years)];
}

/** Two texts run together ("may refer to:USS Cardinal"): asked only when nothing else is left. */
const GLUED = /\p{Ll}{2}[.:]\p{Lu}/u;

/** A hyphen, "-ly", "-est" or a possessive shows: alone among other words it is the answer. */
function wordShape(word: string): string {
  return word.includes('-') ? '-' : (/(?:ly|est|['’]s)$/.exec(word)?.[0].slice(-2) ?? '');
}

/** The years a blank can hold when the sentence gives the other end of a range, or null for none. */
function yearBounds(sentence: string, answer: string): { from: number; to: number } | null {
  const at = sentence.indexOf(answer);
  const after = sentence.slice(at + answer.length);
  // "_____-16 season": only one year fits.
  if (new RegExp(`${answer}[–-]\\d{2}(?!\\d)`).test(sentence)) return null;
  const day = String.raw`(?:(?:h(?:is|er) death )?in |\d{1,2} \p{L}+ |\p{L}+ \d{1,2}, )?`;
  const link = String.raw`\s*(?:[–-]|to|until|till|and)\s*${day}`;
  const end = new RegExp(`^${link}(\\d{4})(?!\\d)`, 'u').exec(after)?.[1];
  const start = new RegExp(`(\\d{4})${link}$`, 'u').exec(sentence.slice(0, at))?.[1];
  return { from: start ? Number(start) : 0, to: end ? Number(end) : new Date().getUTCFullYear() };
}

/** Picks the three wrong options that look most like the answer. */
function clozeDistractors(
  kind: ClozeKind,
  answer: string,
  sentence: string,
  pool: readonly string[],
  random: () => number,
  strict: boolean,
  isPlace: (name: string) => boolean,
): string[] | null {
  // "an _____" only fits a vowel sound: every option must match the article.
  const before = new RegExp(
    `(?<![\\p{L}\\d])(a|an)\\s+(?=${escapeRegExp(answer)}(?![\\p{L}\\d]))`,
    'iu',
  ).exec(sentence)?.[1];
  const vowel = (option: string) => /^[aeiou]/i.test(option);
  const usable = (option: string) =>
    option.toLowerCase() !== answer.toLowerCase() &&
    !containsTerm(sentence, option) &&
    !containsTerm(option, answer) &&
    !containsTerm(answer, option) &&
    // A country among nationalities, or the reverse, answers itself.
    !(COUNTRY_NAMES.has(answer) && isDemonym(option)) &&
    !(isDemonym(answer) && COUNTRY_NAMES.has(option)) &&
    !sameMeaning(answer, option) &&
    (!before || vowel(option) === vowel(answer));
  if (kind === 'year') {
    // Years named elsewhere in the article are the strongest wrong answers.
    const year = Number(answer);
    const bounds = yearBounds(sentence, answer);
    if (!bounds) return null;
    const nearby = shuffled(YEAR_OFFSETS, random).map((offset) => String(year + offset));
    const options = [...shuffled(pool, random), ...nearby].filter(
      (option) => Number(option) >= bounds.from && Number(option) <= bounds.to && usable(option),
    );
    return [...new Set(options)].slice(0, 3);
  }
  const kindOfWord = kind === 'word' ? wordKind(answer) : null;
  if (strict && kind === 'word' && !kindOfWord) return null;
  // Every option must fit the sentence: the same kind of word, or a place among places.
  const fits = (option: string) =>
    !strict ||
    (kind === 'word' ? wordKind(option) === kindOfWord : isPlace(option) === isPlace(answer));
  const words = answer.split(/\s+/).length;
  const suffix = answer.slice(-2).toLowerCase();
  const score = (option: string) =>
    // Any country is a fair match: the closest spellings would always be the same three.
    COUNTRY_NAMES.has(answer) && COUNTRY_NAMES.has(option)
      ? 0
      : kind === 'name'
        ? Math.abs(option.split(/\s+/).length - words) * 10 +
          (option.toLowerCase().endsWith(suffix) ? 0 : 4) +
          Math.abs(option.length - answer.length) / 4
        : (option.toLowerCase().endsWith(suffix) ? 0 : 10) +
          Math.abs(option.length - answer.length);
  // Article terms get a head start: a real but wrong name from the same
  // article beats a generic one of the same shape.
  const ranked = [
    ...shuffled(pool, random)
      .filter(fits)
      .map((option) => ({ option, rank: score(option) - 3 })),
    ...shuffled(
      kind === 'word'
        ? strict
          ? WORD_GROUPS[kindOfWord!]!
          : Object.entries(WORD_GROUPS).flatMap(([group, words]) =>
              group === 'adverb' ? [] : words,
            )
        : COUNTRY_NAMES.has(answer)
          ? COUNTRIES
          : isDemonym(answer)
            ? FALLBACK_DEMONYMS
            : [],
      random,
    )
      .map((option) => ({ option, rank: score(option) }))
      .filter(({ rank }) => (strict && kind === 'word') || rank < 10),
  ]
    .filter(({ option }) => usable(option))
    // A two-word name among one-word options stands out.
    .filter(({ option }) => kind !== 'name' || score(option) < 10)
    .sort((a, b) => a.rank - b.rank)
    .map(({ option }) => option);
  const options = [...new Set(ranked)].slice(0, 3);
  if (options.length < 3) return null;
  const shape = wordShape(answer);
  if (strict && shape && !options.some((option) => wordShape(option) === shape)) return null;
  return options;
}

const ABBREVIATIONS = new Set(
  'mr mrs ms dr st jr sr vs no inc ltd co mt ft gen col lt sgt rev prof approx ca fl cf al'.split(
    ' ',
  ),
);

/** Splits on sentence ends, but not after initials ("U.S.", "W."), dates ("c. 800") or abbreviations. */
export function clozeSentences(text: string): string[] {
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

function shuffled<T>(items: readonly T[], random: () => number): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy;
}

/**
 * Fill-in-the-blank questions built from the card's article text, used when
 * a card has no pre-generated trivia. Blanks prefer years, then names, then
 * longer words; wrong options are the same kind of term taken from elsewhere
 * in the article (other years it mentions, other people and places it names,
 * words with the same ending), never generic filler, and never a term the
 * question sentence itself shows.
 *
 * A one-line article has too few terms of its own for three wrong options.
 * Only then are they borrowed from `elsewhere`, the texts of other cards.
 */
export function articleQuiz(
  card: BattleCard,
  random: () => number,
  limit = 3,
  elsewhere: readonly string[] = [],
): BattleQuizQuestion[] {
  const own = clozeQuestions(card, random, limit, []);
  return own.length || !elsewhere.length ? own : clozeQuestions(card, random, limit, elsewhere);
}

function clozeQuestions(
  card: BattleCard,
  random: () => number,
  limit: number,
  elsewhere: readonly string[],
): BattleQuizQuestion[] {
  const sentences = clozeSentences(card.snippet).filter(
    (sentence) => sentence.length > 30 && sentence.length < 500,
  );
  const titleWords = new Set(
    card.title
      .toLowerCase()
      .split(/[^\p{L}\d]+/u)
      .filter(Boolean),
  );
  const sources = [...sentences, ...elsewhere.flatMap(clozeSentences)];
  const text = sources.join(' ');
  const pools: Record<ClozeKind, string[]> = {
    year: [...new Set(text.match(YEAR_PATTERN) ?? [])],
    name: [...new Set(sources.flatMap((sentence) => clozeNames(sentence, titleWords)))],
    word: [...new Set(sources.flatMap((sentence) => clozeWords(sentence, titleWords)))],
  };
  const questions: BattleQuizQuestion[] = [];
  const used = new Set<string>();
  // Sentences already asked, which the player has read whole.
  let shown = '';
  // One blank per sentence: a second blank in the same sentence would show
  // the first question's answer. The order is drawn, or a card met twice
  // would ask the same thing. First come the blanks nothing gives away and
  // every option fits, in any sentence, then any that works.
  const isPlace = placeNames(text);
  const drawn = shuffled(sentences, random);
  const asked = new Set<string>();
  for (const strict of [true, false]) {
    for (const sentence of drawn) {
      if (questions.length >= limit) return questions;
      if (asked.has(sentence) || (strict && GLUED.test(sentence))) continue;
      const candidates: Array<[ClozeKind, string]> = shuffled<[ClozeKind, string]>(
        [
          ...clozeYears(sentence)
            .filter((year) => !titleWords.has(year))
            .map((year) => ['year', year] as [ClozeKind, string]),
          ...clozeNames(sentence, titleWords).map((name) => ['name', name] as [ClozeKind, string]),
          ...clozeWords(sentence, titleWords).map((word) => ['word', word] as [ClozeKind, string]),
        ],
        random,
      );
      // Last resort only: a card with a short summary still needs its questions.
      const hinted = new Set(
        candidates.filter(([, answer]) => hintedByTitle(answer, titleWords)).map(([, a]) => a),
      );
      candidates.sort(([, a], [, b]) => Number(hinted.has(a)) - Number(hinted.has(b)));
      for (const [kind, answer] of candidates) {
        if (used.has(answer.toLowerCase())) continue;
        if (strict && (containsTerm(shown, answer) || hinted.has(answer))) continue;
        const wrong = clozeDistractors(
          kind,
          answer,
          sentence,
          pools[kind],
          random,
          strict,
          isPlace,
        );
        if (!wrong || wrong.length < 3) continue;
        const blanked = sentence.replace(
          new RegExp(`(?<![\\p{L}\\d])${escapeRegExp(answer)}(?![\\p{L}\\d])`, 'giu'),
          '_____',
        );
        // Only part of a longer word, as in "Twenty20": nothing was blanked.
        if (blanked === sentence) continue;
        shown += ` ${sentence}`;
        asked.add(sentence);
        used.add(answer.toLowerCase());
        const options = shuffled([answer, ...wrong], random) as [string, string, string, string];
        questions.push({
          id: `article-${questions.length}`,
          prompt: `Complete the Wikipedia summary of “${card.title}”: ${blanked}`,
          options,
          answerIndex: options.indexOf(answer) as 0 | 1 | 2 | 3,
          // The full sentence, shown once answered: it names the answer.
          explanation: `The summary reads: “${sentence.trim()}”`,
        });
        break;
      }
    }
  }
  return questions;
}

/** WikiCoins for winning and for losing a finished Wiki Battle. */
export const WIKI_BATTLE_WIN_COINS = 50;
export const WIKI_BATTLE_LOSS_COINS = 10;

/**
 * Coins a player receives when a battle ends. A forfeit pays the player who
 * quit nothing, and pays nobody when it comes before the first attack has
 * resolved: otherwise two accounts could farm coins by creating and
 * forfeiting battles without playing them.
 */
export function battleCoins(
  state: Pick<BattleState, 'winnerId' | 'reason'> & {
    history: readonly unknown[];
    players?: ReadonlyArray<{ id: string; deck: ReadonlyArray<{ trending?: boolean }> }>;
  },
  playerId: string,
): number {
  if (!state.winnerId) return 0;
  const won = playerId === state.winnerId;
  // Trending cards in the winner's deck add a small bonus to the win.
  const bonus = won
    ? trendingBonus(state.players?.find((player) => player.id === playerId)?.deck ?? [])
    : 0;
  if (state.reason === 'forfeit')
    return won && state.history.length > 0 ? WIKI_BATTLE_WIN_COINS + bonus : 0;
  // A timeout only names a winner once an attack was made (see
  // settleTurnTimeout); the player who let the clock run out earns nothing.
  if (state.reason === 'timeout') return won ? WIKI_BATTLE_WIN_COINS + bonus : 0;
  return won ? WIKI_BATTLE_WIN_COINS + bonus : WIKI_BATTLE_LOSS_COINS;
}

/**
 * The player who owes the next move in an active battle: the defender while
 * an attack waits for answers, otherwise the player whose turn it is.
 */
export function playerToMove(state: Pick<BattleState, 'players' | 'pending' | 'turnUserId'>) {
  if (state.pending) return state.players.find((p) => p.id !== state.pending!.attackerId)!.id;
  return state.turnUserId;
}

/** Whether a live battle waits for this player: to answer, lock a deck, attack or defend. */
export function owesMove(status: string, state: BattleState, userId: string): boolean {
  if (status === 'pending') return state.players[1].id === userId;
  if (status === 'deck_selection') {
    return state.players.some((player) => player.id === userId && player.deck.length === 0);
  }
  return status === 'active' && playerToMove(state) === userId;
}

/**
 * Ends a battle whose turn clock ran out. An invitation nobody accepted is
 * cancelled. If nobody has attacked yet (decks still being chosen, or the
 * first attacker never attacked) it is a draw that pays no one. Otherwise the
 * player who owed the move loses: the other player wins as if they had
 * forfeited. A waiting attack is not scored, since scoring it could hand the
 * idle player the win on the last turn. Returns the new status and whether
 * rewards are due.
 */
export function settleTurnTimeout(
  state: BattleState,
  status: string,
): { status: 'cancelled' | 'completed'; pay: boolean } {
  const idle = status === 'active' ? playerToMove(state) : null;
  const attacked = state.history.length > 0 || state.pending !== null;
  state.quizzes = {};
  state.pending = null;
  state.turnUserId = null;
  if (status === 'pending') return { status: 'cancelled', pay: false };
  state.reason = 'timeout';
  if (!idle || !attacked) {
    state.winnerId = null;
    return { status: 'completed', pay: false };
  }
  state.winnerId = state.players.find((p) => p.id !== idle)!.id;
  return { status: 'completed', pay: true };
}

/** Resolves exactly one defense after all of its persisted answers arrive. */
export function resolveDefense(state: BattleState): boolean {
  const pending = state.pending;
  if (!pending) return false;
  const attacker = state.players.find((p) => p.id === pending.attackerId)!;
  const defender = state.players.find((p) => p.id !== pending.attackerId)!;
  const card = attacker.deck.find((c) => c.copyId === pending.cardId)!;
  const quiz = state.quizzes[card.copyId]!;
  if (pending.answers.length !== quiz.length) return false;
  const correct = pending.answers.filter((a) => a.submitted === a.correctOption).length;
  const review = quiz.map((question) => {
    const answer = pending.answers.find((a) => a.questionId === question.id);
    const chosen =
      answer && answer.submitted >= 0 ? (question.options[answer.submitted] ?? null) : null;
    return {
      prompt: question.prompt,
      answer: question.options[question.answerIndex],
      chosen,
      correct: answer !== undefined && answer.submitted === question.answerIndex,
      ...(question.explanation ? { explanation: question.explanation } : {}),
    };
  });
  const damage = tacticalDamage(battleAttack(card), quiz.length - correct, quiz.length);
  const hpBefore = defender.hp;
  defender.hp = Math.max(0, defender.hp - damage);
  attacker.used.push(card.copyId);
  state.history.push({
    attackerId: attacker.id,
    defenderId: defender.id,
    card,
    correct,
    total: quiz.length,
    damage,
    hpBefore,
    hpAfter: defender.hp,
    review,
  });
  state.pending = null;
  state.turnUserId = defender.id;
  const [a, b] = state.players;
  const end = evaluateTacticalEnd({
    challengerHp: a.hp,
    opponentHp: b.hp,
    challengerMaxHp: a.maxHp,
    opponentMaxHp: b.maxHp,
    challengerUsed: a.used.length,
    opponentUsed: b.used.length,
    lastDefender: defender.id === a.id ? 'challenger' : 'opponent',
  });
  if (!end.over) return false;
  state.winnerId = end.winner === 'challenger' ? a.id : end.winner === 'opponent' ? b.id : null;
  state.reason = defender.hp === 0 ? 'ko' : 'hp';
  state.turnUserId = null;
  state.quizzes = {};
  return true;
}

/**
 * Records a timed-out answer if the open question's clock (plus grace) has
 * run out, then resolves the turn if that was its last question. Runs on
 * every read and action, so an abandoned question can't stall the battle.
 */
export function expireDefense(
  state: BattleState,
  now: number,
): { changed: boolean; ended: boolean } {
  const pending = state.pending;
  if (!pending?.openedAt || now <= pending.openedAt + DEFENSE_QUESTION_MS + DEFENSE_GRACE_MS) {
    return { changed: false, ended: false };
  }
  const question = state.quizzes[pending.cardId]?.[pending.answers.length];
  if (!question) return { changed: false, ended: false };
  pending.answers.push({
    questionId: question.id,
    submitted: TIMED_OUT,
    correctOption: question.answerIndex,
  });
  pending.openedAt = null;
  return { changed: true, ended: resolveDefense(state) };
}

/** When the phase now running ends for good; a question waits a little for late answers. */
export function partyDeadline(state: PartyState): number | null {
  if (state.endsAt === null) return null;
  return state.phase === 'question' ? state.endsAt + PARTY_GRACE_MS : state.endsAt;
}

/** Close the running question: count the answers, pay the points and show the result. */
function revealAnswer(state: PartyState, now: number): void {
  const question = state.questions[state.index]!;
  const counts = [0, 0, 0, 0];
  for (const answer of Object.values(state.answers)) counts[answer]! += 1;
  const points = partyPoints(counts[question.quiz.answerIndex]!, state.players.length);
  for (const player of state.players) {
    if (state.answers[player.id] === question.quiz.answerIndex) player.score += points;
  }
  state.reveal = {
    correctOption: question.quiz.answerIndex,
    counts,
    answeredTotal: Object.keys(state.answers).length,
    points,
  };
  state.phase = 'reveal';
  state.endsAt = now + REVEAL_MS;
}

/** Nobody left to wait for: show the result without running down the clock. */
export function revealIfAllAnswered(state: PartyState, now: number): boolean {
  if (state.phase !== 'question') return false;
  if (!state.players.every((player) => player.id in state.answers)) return false;
  revealAnswer(state, now);
  return true;
}

/** Advance by server deadlines, including absent players and disconnected hosts. */
export function advanceParty(state: PartyState, now: number): boolean {
  let changed = false;
  for (
    let deadline = partyDeadline(state);
    deadline !== null && now >= deadline;
    deadline = partyDeadline(state)
  ) {
    changed = true;
    if (state.phase === 'question') {
      revealAnswer(state, deadline);
    } else if (state.phase === 'reveal') {
      if (state.index + 1 === state.questions.length) {
        state.phase = 'finished';
        state.endsAt = null;
      } else {
        state.index += 1;
        state.phase = 'question';
        state.answers = {};
        state.reveal = null;
        state.endsAt = deadline + QUESTION_MS;
      }
    } else {
      state.endsAt = null;
    }
  }
  return changed;
}

/**
 * `hideOpponentDecksFor`: during deck selection, the named viewer sees only
 * whether the other side has locked in (`deckReady`), never which cards, so
 * the second player cannot counter-pick the first one's deck.
 */
export function publicBattle(state: BattleState, options: { hideOpponentDecksFor?: string } = {}) {
  const pending = state.pending;
  const quiz = pending ? (state.quizzes[pending.cardId] ?? []) : [];
  const openedAt = pending?.openedAt ?? null;
  // Answered questions plus the open one: later questions stay on the server.
  const shown = pending ? quiz.slice(0, pending.answers.length + (openedAt ? 1 : 0)) : [];
  return {
    players: state.players.map((p) => ({
      ...p,
      deckReady: p.deck.length > 0,
      deck:
        options.hideOpponentDecksFor && p.id !== options.hideOpponentDecksFor
          ? []
          : p.deck.map(publicCard),
    })),
    turnUserId: state.turnUserId,
    history: state.history.map((turn) => ({ ...turn, card: publicCard(turn.card) })),
    winnerId: state.winnerId,
    reason: state.reason,
    practice: state.practice ?? [],
    pending: pending
      ? {
          ...pending,
          openedAt,
          deadline: openedAt ? openedAt + DEFENSE_QUESTION_MS : null,
          total: quiz.length,
          // An explanation names the answer: only answered questions carry one.
          questions: shown.map(({ answerIndex: _key, explanation, ...q }, i) =>
            i < pending.answers.length && explanation ? { ...q, explanation } : q,
          ),
        }
      : null,
  };
}

export function publicCard({ snippet: _snippet, ...card }: BattleCard) {
  return card;
}

/** How often the host's visit to the waiting room is written down. */
export const PARTY_HOST_SEEN_MS = 20_000;
const PARTY_HOST_AWAY_MS = 2 * 60_000;

/** Whether the host has been gone from the waiting room for two minutes. */
export function partyHostAway(state: PartyState, now: number): boolean {
  return (
    state.phase === 'lobby' &&
    state.hostSeenAt !== undefined &&
    now - state.hostSeenAt > PARTY_HOST_AWAY_MS
  );
}

export function publicParty(state: PartyState, viewerId: string) {
  const question = state.questions[state.index];
  const mine = state.players.find((p) => p.id === viewerId);
  const ranking = [...state.players].sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  return {
    phase: state.phase,
    index: state.index,
    total: state.questions.length,
    endsAt: state.endsAt,
    // Other players' cards show in the lobby only: 300 of them made each poll of a game 124 kB.
    players: state.players.map((p) => ({
      ...p,
      card: p.card && (state.phase === 'lobby' || p.id === viewerId) ? publicCard(p.card) : null,
    })),
    question:
      question && mine && ['question', 'reveal'].includes(state.phase)
        ? {
            card: publicCard(question.card),
            proposedBy: question.proposedBy,
            quiz: {
              id: question.quiz.id,
              prompt: question.quiz.prompt,
              options: question.quiz.options,
              // Names the answer, so only once the question has closed.
              explanation: state.phase === 'reveal' ? (question.quiz.explanation ?? null) : null,
            },
          }
        : null,
    myAnswer: state.answers[viewerId] ?? null,
    answersIn: Object.keys(state.answers).length,
    reveal: state.phase === 'reveal' && mine ? state.reveal : null,
    ranking: ranking.map((p, i) => ({
      id: p.id,
      username: p.username,
      score: p.score,
      rank:
        i > 0 && ranking[i - 1]!.score === p.score
          ? ranking.findIndex((v) => v.score === p.score) + 1
          : i + 1,
    })),
  };
}

export type BattleView = ReturnType<typeof publicBattle> & {
  id: string;
  serverTime: number;
  status: string;
  expiresAt: string;
  headToHead: [number, number];
  /** Ranked ladder outcome once the battle is completed (null when unrated). */
  rating?: BattleRatingResult | null;
};
export type PartyView = ReturnType<typeof publicParty> & {
  code: string;
  hostId: string;
  /** The host closed the waiting room: any player may start the game. */
  hostAway: boolean;
  serverTime: number;
};

/** How long the defender's last answer stays on screen before the turn's result. */
export const LAST_ANSWER_MS = 2_200;

/**
 * The defender's last answer ends the turn on the server, which sends the next
 * screen at once. This rebuilds the question with that answer marked, from the
 * view before it and the turn's review, or null when there is nothing to show.
 */
export function lastAnswerView(
  before: BattleView,
  after: BattleView,
  userId: string,
): BattleView | null {
  const pending = before.pending;
  if (!pending || pending.attackerId === userId || pending.openedAt === null) return null;
  if (after.history.length !== before.history.length + 1) return null;
  const question = pending.questions[pending.answers.length];
  const review = after.history.at(-1)?.review?.at(-1);
  if (!question || !review || review.prompt !== question.prompt) return null;
  const { explanation } = review;
  return {
    ...before,
    pending: {
      ...pending,
      openedAt: null,
      deadline: null,
      answers: [
        ...pending.answers,
        {
          questionId: question.id,
          submitted: review.chosen === null ? TIMED_OUT : question.options.indexOf(review.chosen),
          correctOption: question.options.indexOf(review.answer),
        },
      ],
      questions: pending.questions.map((q) =>
        q.id === question.id && explanation ? { ...q, explanation } : q,
      ),
    },
  };
}
