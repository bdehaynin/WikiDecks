/**
 * lib/search-nicknames.ts
 * ---------------------------------------------------------------------------
 * What players call things that Wikipedia titles otherwise: "ww2", "9/11", "cr7". Wikipedia knows
 * thousands of these (see `search-redirect.ts`). This list answers at once for the most common, and
 * for those where Wikipedia only has a page of meanings ("mj", "got").
 */

import { plainText } from './search-text';

/** Article titles by nickname, in its plain form. */
const NICKNAMES: Readonly<Record<string, string>> = {
  // History and politics
  ww1: 'World War I',
  wwi: 'World War I',
  'first world war': 'World War I',
  ww2: 'World War II',
  wwii: 'World War II',
  'second world war': 'World War II',
  ww3: 'World War III',
  '9 11': 'September 11 attacks',
  '911': 'September 11 attacks',
  '911 attacks': 'September 11 attacks',
  jfk: 'John F. Kennedy',
  mlk: 'Martin Luther King Jr.',
  'martin luther king': 'Martin Luther King Jr.',
  fdr: 'Franklin D. Roosevelt',
  lbj: 'Lyndon B. Johnson',
  aoc: 'Alexandria Ocasio-Cortez',
  rbg: 'Ruth Bader Ginsburg',
  potus: 'President of the United States',
  scotus: 'Supreme Court of the United States',
  // Places
  uk: 'United Kingdom',
  usa: 'United States',
  us: 'United States',
  america: 'United States',
  uae: 'United Arab Emirates',
  ussr: 'Soviet Union',
  eu: 'European Union',
  nyc: 'New York City',
  'big apple': 'New York City',
  dc: 'Washington, D.C.',
  sf: 'San Francisco',
  // Music
  mj: 'Michael Jackson',
  'king of pop': 'Michael Jackson',
  jlo: 'Jennifer Lopez',
  'j lo': 'Jennifer Lopez',
  rhcp: 'Red Hot Chili Peppers',
  ratm: 'Rage Against the Machine',
  gnr: "Guns N' Roses",
  'slim shady': 'Eminem',
  '2pac': 'Tupac Shakur',
  tupac: 'Tupac Shakur',
  biggie: 'The Notorious B.I.G.',
  'notorious big': 'The Notorious B.I.G.',
  riri: 'Rihanna',
  'queen bey': 'Beyoncé',
  tswift: 'Taylor Swift',
  // Sport
  cr7: 'Cristiano Ronaldo',
  'king james': 'LeBron James',
  barca: 'FC Barcelona',
  'man utd': 'Manchester United F.C.',
  'man united': 'Manchester United F.C.',
  'man city': 'Manchester City F.C.',
  psg: 'Paris Saint-Germain FC',
  nba: 'National Basketball Association',
  nfl: 'National Football League',
  ufc: 'Ultimate Fighting Championship',
  // Screen, games and books
  'the rock': 'Dwayne Johnson',
  arnie: 'Arnold Schwarzenegger',
  got: 'Game of Thrones',
  hotd: 'House of the Dragon',
  lotr: 'The Lord of the Rings',
  himym: 'How I Met Your Mother',
  tbbt: 'The Big Bang Theory',
  mcu: 'Marvel Cinematic Universe',
  hp: 'Harry Potter',
  '1984': 'Nineteen Eighty-Four',
  gta: 'Grand Theft Auto',
  cod: 'Call of Duty',
  wow: 'World of Warcraft',
  botw: 'The Legend of Zelda: Breath of the Wild',
  dnd: 'Dungeons & Dragons',
  'd d': 'Dungeons & Dragons',
  // Science and technology
  ai: 'Artificial intelligence',
  iss: 'International Space Station',
  trex: 'Tyrannosaurus',
  't rex': 'Tyrannosaurus',
  covid: 'COVID-19',
  corona: 'COVID-19',
};

/** Series whose nickname comes before the rest of a title: "gta 5", "cod black ops". */
const SERIES: Readonly<Record<string, string>> = {
  gta: 'grand theft auto',
  cod: 'call of duty',
  lotr: 'the lord of the rings',
  got: 'game of thrones',
  hp: 'harry potter',
  sw: 'star wars',
  ff: 'final fantasy',
};

const ROMAN = [
  ...['', 'i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x'],
  ...['xi', 'xii', 'xiii', 'xiv', 'xv', 'xvi', 'xvii', 'xviii', 'xix', 'xx'],
];

/** What a search is a nickname for, or null. */
export function nicknameOf(search: string): string | null {
  const plain = plainText(search);
  if (Object.hasOwn(NICKNAMES, plain)) return NICKNAMES[plain]!;
  const [first = '', ...rest] = plain.split(' ');
  return rest.length && Object.hasOwn(SERIES, first) ? [SERIES[first], ...rest].join(' ') : null;
}

/** The same search with its numbers the other way: "world war 2" is "world war ii", or null. */
export function otherNumerals(search: string): string | null {
  const words = plainText(search).split(' ');
  const turned = words.map((word, index) => {
    // "7 rings" is no numeral, nor is the "x" of "iphone x" or the word "i".
    if (index === 0) return word;
    if (/^\d{1,2}$/.test(word)) return ROMAN[Number(word)] || word;
    return word.length > 1 && ROMAN.includes(word) ? String(ROMAN.indexOf(word)) : word;
  });
  const other = turned.join(' ');
  return other === words.join(' ') ? null : other;
}

/** Every other way known here to write a search. */
export function otherNames(search: string): string[] {
  const plain = plainText(search);
  if (Object.hasOwn(NICKNAMES, plain)) return [NICKNAMES[plain]!];
  const series = nicknameOf(search);
  return [series, otherNumerals(series ?? search)].filter((name) => name !== null);
}

/** Whether a search is made of the first letters of a title's words: "fbi", "cia". */
export function shortens(search: string, title: string): boolean {
  const initials = plainText(title)
    .split(' ')
    .map((word) => word[0] ?? '');
  let next = 0;
  for (const letter of plainText(search).replaceAll(' ', '')) {
    next = initials.indexOf(letter, next) + 1;
    if (!next) return false;
  }
  return true;
}
