/**
 * lib/bot-names.ts
 * ---------------------------------------------------------------------------
 * The names of the players run by the game (`lib/bots.ts`), kept apart so
 * pages that only need a bot's prices do not load 2,000 names. Pure and in a
 * fixed order: every environment makes the same bots, and a longer roster only
 * adds to the end.
 */

/**
 * Words of the later names, written the many ways players write theirs, so a
 * page of lots does not read as one pattern.
 */
const FIRST_WORDS = (
  'mossy paper copper velvet rainy salty wooden lunar solar polar ' +
  'frosty rusty dizzy sleepy hungry curious nimble mellow gentle bold ' +
  'crimson indigo teal scarlet golden silver marble linen cotton pixel ' +
  'retro turbo static analog minor major northern southern hidden distant ' +
  'early late tiny giant feral cosmic atomic arctic desert urban'
).split(' ');

const SECOND_WORDS = (
  'heron kite otter badger falcon walrus lynx raven gecko moth ' +
  'beetle marten puffin osprey bison tapir newt dingo ibis koala ' +
  'comet meadow harbor canyon lagoon glacier orchard lantern compass anchor ' +
  'teapot biscuit noodle pickle waffle pretzel mango turnip walnut pepper ' +
  'trombone cello banjo typewriter bicycle submarine telescope umbrella postcard'
).split(' ');

const capital = (word: string) => word[0]!.toUpperCase() + word.slice(1);

/** One pair of words, written in the style the position picks. */
function writeName(first: string, second: string, index: number): string {
  const number = 2 + ((index * 37) % 97);
  switch (index % 7) {
    case 0:
      return `${capital(first)}${capital(second)}`;
    case 1:
      return `${first}${second}`;
    case 2:
      return `${first}_${second}`;
    case 3:
      return `${first}${second}${number}`;
    case 4:
      return `${capital(second)}${number}_${first}`;
    case 5:
      return `${capital(first)}${second}`;
    default:
      return `${second}_${first}`;
  }
}

/** The first `count` later names. Each pair of words is used once. */
function laterBotNames(count: number): string[] {
  const pairs = FIRST_WORDS.length * SECOND_WORDS.length;
  if (count > pairs) throw new Error(`Only ${pairs} bot names can be made.`);
  return Array.from({ length: count }, (_, index) => {
    // 1009 is prime and divides neither list, so the walk meets every pair once
    // and neighbours in the roster share no word.
    const pair = (index * 1009) % pairs;
    return writeName(
      FIRST_WORDS[Math.floor(pair / SECOND_WORDS.length)]!,
      SECOND_WORDS[pair % SECOND_WORDS.length]!,
      index,
    );
  });
}

/** The first bots, kept by name. */
const FIRST_BOTS = [
  'Marginalia',
  'FootnoteFox',
  'IbidAndCo',
  'Lumen_Ink',
  'TeaAndTrivia',
  'Cartographe',
  'SidebarSam',
  'NovaArchive',
];

const NAME_STARTS = [
  'Amber',
  'Brisk',
  'Cobalt',
  'Dusty',
  'Eager',
  'Fable',
  'Gilded',
  'Hazel',
  'Ivory',
  'Jolly',
  'Kindly',
  'Lucky',
  'Misty',
  'Noble',
  'Olive',
  'Plucky',
  'Quiet',
  'Rosy',
  'Sunny',
  'Tidy',
  'Witty',
  'Zesty',
  'Bright',
  'Clever',
  'Dapper',
];
const NAME_ENDS = [
  'Atlas',
  'Codex',
  'Folio',
  'Glossary',
  'Index',
  'Ledger',
  'Margin',
  'Quill',
  'Scroll',
  'Tome',
  'Verse',
  'Wren',
  'Almanac',
  'Digest',
  'Gazette',
  'Journal',
  'Lexicon',
  'Memo',
  'Primer',
  'Saga',
];

/**
 * How many bots the game runs (owner's choice, 2026-12-29). Lowering it stops
 * new bots but removes none.
 */
export const BOT_COUNT = 2_000;

/**
 * The full roster: the first bots, then 500 names built from the two lists
 * above, then the later names, in a fixed order, so every
 * environment creates the same bots. Each fits the player rules (letters,
 * digits, `_`, at most 24 characters).
 */
const EARLY_BOTS: readonly string[] = [
  ...FIRST_BOTS,
  ...NAME_ENDS.flatMap((end) => NAME_STARTS.map((start) => `${start}${end}`)),
];
export const BOT_ROSTER: readonly string[] = [
  ...EARLY_BOTS,
  ...laterBotNames(BOT_COUNT - EARLY_BOTS.length),
];
