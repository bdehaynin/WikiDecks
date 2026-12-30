import { describe, expect, it } from 'vitest';
import { lettersApart, spellingCorrector } from './spelling';

const titles = [
  ['Albert Einstein', 300_000],
  ['Harry Potter', 200_000],
  ['Peter Porter', 3_000],
  ['Leonardo DiCaprio', 250_000],
  ['Frank Caprio', 60_000],
  ['Spider-Man', 150_000],
  ['Brad Pitt', 250_000],
  ['Barack Obama', 250_000],
  ['Osama bin Laden', 400_000],
  ['Rome', 100_000],
  ['The Lord of the Rings', 150_000],
  ['Red hair', 20_000],
  ['Mahatma Gandhi', 300_000],
  ['1984 Summer Olympics', 100_000],
] as const;
const correct = spellingCorrector(titles.map(([title, pageviews]) => ({ title, pageviews })));

describe('spellingCorrector', () => {
  it.each([
    ['einstien', 'einstein'],
    ['albert einstien', 'albert einstein'],
    ['harry poter', 'harry potter'],
    ['leonardo di caprio', 'leonardo dicaprio'],
    ['spidrman', 'spiderman'],
    ['brad pit', 'brad pitt'],
    ['obamma', 'obama'],
    ['romw', 'rome'],
    ['lord of teh rings', 'lord of the rings'],
    ['ghandi', 'gandhi'],
  ])('%s is %s', (typed, meant) => expect(correct(typed)).toBe(meant));

  it.each(['harry potter', 'blue table', 'xyzzyq', '1985', 'rom', 'brad smith', ''])(
    'leaves "%s" alone',
    (typed) => expect(correct(typed)).toBeNull(),
  );
});

it('counts two swapped letters as one mistake', () => {
  expect(lettersApart('swfit', 'swift', 2)).toBe(1);
  expect(lettersApart('rome', 'chrome', 1)).toBe(2);
});
