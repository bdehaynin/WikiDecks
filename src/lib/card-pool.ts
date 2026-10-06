/**
 * lib/card-pool.ts
 * ---------------------------------------------------------------------------
 * The pool of articles cards can be generated from.
 *
 * ## Why the pool is a curated list rather than "any article"
 *
 * Rarity is *derived* from live pageviews, so the pool cannot pre-declare its
 * own tiers — the same article can drift between bands over time. The seeding
 * script (`npm run db:seed`) fetches the pool, buckets the results by the
 * rarity actually computed, and stores those buckets in the `Card` table. The
 * pack opener then draws against stored cards; see `lib/server/pack-opener.ts`.
 *
 * The list is deliberately broad and evergreen (people, places, works,
 * inventions) so a pack feels topically varied, and deliberately avoids list
 * pages, disambiguations, very short stubs and non-English titles, all of
 * which the eligibility rules in `wikipedia.ts` reject anyway.
 */

export const CARD_POOL: readonly string[] = [
  // --- Science & technology -------------------------------------------------
  'Albert Einstein',
  'Ada Lovelace',
  'Alan Turing',
  'Grace Hopper',
  'Hedy Lamarr',
  'Artificial intelligence',
  'Machine learning',
  'Internet',
  'Python (programming language)',
  'JavaScript',
  'Java (programming language)',
  'C (programming language)',
  'Rust (programming language)',
  'Linux',
  'Solar System',
  'Photosynthesis',
  'Evolution',
  'Periodic table',
  'DNA',
  'Black hole',
  'Climate change',
  'Antibiotics',
  'Antikythera mechanism',
  'Enigma machine',
  'Voyager 1',

  // --- History --------------------------------------------------------------
  'World War II',
  'World War I',
  'Ancient Egypt',
  'Roman Empire',
  'Renaissance',
  'Industrial Revolution',
  'Silk Road',
  'Roman mythology',
  'Marie Curie',
  'Isaac Newton',
  'Leonardo da Vinci',
  'Napoleon',
  'Abraham Lincoln',
  'Nelson Mandela',
  'Mahatma Gandhi',
  'Winston Churchill',
  'Cleopatra',

  // --- Arts & literature ---------------------------------------------------
  'William Shakespeare',
  'Mozart',
  'Ludwig van Beethoven',
  'The Beatles',
  'Pink Floyd',
  'Jazz',
  'The Louvre',
  'Mona Lisa',
  'Frank Sinatra',
  'Walt Disney',
  'Charlie Chaplin',
  'Marilyn Monroe',
  'Dune (novel)',
  'Pride and Prejudice',
  'One Hundred Years of Solitude',
  'Jurassic Park (film)',
  'Casablanca (film)',
  'The Lord of the Rings',

  // --- Geography ------------------------------------------------------------
  'United States',
  'Japan',
  'France',
  'Brazil',
  'Egypt',
  'Antarctica',
  'Amazon River',
  'Mount Everest',
  'Grand Canyon',
  'Sagrada Família',

  // --- Culture, sport & modern life ----------------------------------------
  'Taylor Swift',
  'Beyoncé',
  'Nike',
  'Football',
  'Olympic Games',
  'Lionel Messi',
  'Cristiano Ronaldo',
  'Michael Jordan',
  'Usain Bolt',
  'Serena Williams',
  'Formula One',
  'Pokémon',
  'Harry Potter',
  'Star Wars',
  'ChatGPT',
  'Bitcoin',
  'COVID-19 pandemic',
  'Barack Obama',
  'Donald Trump',
  'Queen Elizabeth II',
  'Michael Jackson',
  'Titanic',
  'Compact Disc',
] as const;

/** Number of distinct articles in the pool. */
export const POOL_SIZE = CARD_POOL.length;
