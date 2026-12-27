import { MAX_PERSISTED_CATEGORIES } from '../wikipedia';

/**
 * Whether a card's categories say that its article is about a person.
 *
 * "1961 births" and "Living people" say it outright, but a card keeps only its first
 * categories, subjects before housekeeping: the best known people have so many subjects that
 * those two are cut off. A full list without them is read by its subjects instead ("Alumni of
 * ...", "20th-century American lawyers"), and one such subject is not enough: a film about a
 * murder has them too.
 *
 * The patterns also run in PostgreSQL (`~`): no \b, no \w, no lookbehind.
 */
export const PERSON_MARKER_PATTERN =
  '^([0-9]+s?( BC)?|Year|Date) (births|deaths)$|^(Possibly l|L)iving people$';

const PEOPLE =
  'people|men|women|politicians|actors|actresses|singers|writers|musicians|lawyers|monarchs|businesspeople|novelists|poets|philosophers|scientists|rappers|comedians|dancers|artists|painters|composers|guitarists|sportsmen|sportswomen|memoirists|essayists|screenwriters|journalists';

export const PERSON_SUBJECT_PATTERN = [
  '( alumni| alumnae| faculty| descent)$',
  '^(Alumni|Burials|People|Actors|Actresses|Male actors|Writers|Musicians|Politicians|Recipients|Converts|Knights|Members|Officers|Commanders|Companions|Fellows|Emigrants) (of|at|from|to|in|by|on) ',
  '[Ee]xpatriate ',
  `(st|nd|rd|th)-century .*(${PEOPLE})( |$)`,
  `^[A-Z][a-z]+ (.* )?(male|female|footballers|players|activists|philanthropists|billionaires|producers|directors|${PEOPLE})( [a-z ]+)?$`,
].join('|');

/** Characters, works, bands and events share those subjects. */
export const NOT_A_PERSON_PATTERN =
  '(^| )([Cc]haracters|films|novels|albums|songs|series|video games|incidents|establishments|bands|musical (groups|quartets|duos|trios|quintets))( |$)';

/** How many such subjects make a person, in a list that was cut off. */
export const PERSON_SUBJECTS_NEEDED = 2;

const MARKER = new RegExp(PERSON_MARKER_PATTERN);
const SUBJECT = new RegExp(PERSON_SUBJECT_PATTERN);
const NOT_A_PERSON = new RegExp(NOT_A_PERSON_PATTERN);

export function isPersonByCategories(categories: readonly string[]): boolean {
  if (categories.some((name) => MARKER.test(name))) return true;
  return (
    categories.length >= MAX_PERSISTED_CATEGORIES &&
    !categories.some((name) => NOT_A_PERSON.test(name)) &&
    categories.filter((name) => SUBJECT.test(name)).length >= PERSON_SUBJECTS_NEEDED
  );
}
