import { describe, expect, it } from 'vitest';
import { cardSummary, withoutEmptyBrackets } from './card-summary';

describe('cardSummary', () => {
  it('drops the brackets a missing pronunciation leaves behind', () => {
    expect(withoutEmptyBrackets('id Software LLC () is an American video game developer.')).toBe(
      'id Software LLC is an American video game developer.',
    );
    expect(withoutEmptyBrackets('Call main() from A ( ) here (now).')).toBe(
      'Call main() from A here (now).',
    );
  });

  it.each([
    ['Ada (; born 1950) is a singer.', 'Ada (born 1950) is a singer.'],
    ['Smosh (; , ) is a duo.', 'Smosh is a duo.'],
    ['School in Parma, , Ohio, United States', 'School in Parma, Ohio, United States'],
    ['Kufr Khall,, is a town in Jordan', 'Kufr Khall is a town in Jordan'],
    ["Speech in '''the''' play ''Hamlet''", 'Speech in the play Hamlet'],
    ["Species (''Capparis spinosa'')", 'Species (Capparis spinosa)'],
    ["Between 5''2 and 6''3 long", "Between 5''2 and 6''3 long"],
    ['Olawale Abiola , also known as M. K. O.', 'Olawale Abiola, also known as M. K. O.'],
    [
      'Pronounced . It shines on .NET and so . . . on',
      'Pronounced. It shines on .NET and so . . . on',
    ],
    [
      "The Bible's [[Book of Judges]] and [[Paris|the city]]",
      "The Bible's Book of Judges and the city",
    ],
  ])('mends the gaps left in "%s"', (raw, mended) => {
    expect(withoutEmptyBrackets(raw)).toBe(mended);
  });

  it('prefers the concise description and removes markup, rules and citation markers', () => {
    expect(cardSummary('<p>Computing pioneer.[2]</p>\n---\n', 'A long article.')).toBe(
      'Computing pioneer.',
    );
  });
  it('normalizes highlighted Wikipedia search snippets and encoded punctuation', () => {
    expect(
      cardSummary(
        '<span class="searchmatch">AT&amp;T</span> was founded in 1983&#46; [1] It later grew.',
      ),
    ).toBe('AT&T was founded in 1983.');
    expect(cardSummary('The title is &quot;Fish &amp; Chips&quot; &#8212; a short topic.')).toBe(
      'The title is "Fish & Chips" — a short topic.',
    );
  });
  it('falls back to a bounded first sentence when only an article lead is available', () => {
    const first = 'Ada Lovelace was a mathematician. She wrote the first program.';
    expect(cardSummary('', `${first} ${'Article content '.repeat(80)}`)).toBe('Mathematician');
    const lead = 'On 26 December 2004, an earthquake struck off the coast of Sumatra.';
    expect(cardSummary('', `${lead} ${'Article content '.repeat(80)}`)).toBe(lead);
    expect(cardSummary('topic '.repeat(100)).length).toBeLessThanOrEqual(200);
  });
  it('does not end the summary at an abbreviation or an initial', () => {
    for (const snippet of [
      'Ethiopian legal code compiled c. 1340',
      '13th and 14th-century Anglo-Norman nobleman (c. 1276–1322)',
      'American MMA fighter, wrestler, actor (b. 1973)',
      '1789–91 meeting of the U.S. Congress',
      '12th-century mystical language created by St. Hildegard of Bingen',
      '1902 comic stage play by J. M. Barrie',
      '11th Abbasid Caliph (r. 861–862)',
    ]) {
      expect(cardSummary(snippet)).toBe(snippet);
    }
  });
  it('still ends at a real sentence end after an abbreviation', () => {
    expect(
      cardSummary('The Fetha Negest was compiled c. 1240 in Arabic. It was later translated.'),
    ).toBe('The Fetha Negest was compiled c. 1240 in Arabic.');
    expect(cardSummary('A presidential election was held in the U.S. in 2004. Bush won.')).toBe(
      'A presidential election was held in the U.S. in 2004.',
    );
  });
  it('turns a defining first sentence into a short description', () => {
    expect(
      cardSummary(
        'El Escondido is a volcano of the Central Ranges of the Colombian Andes in the department of Caldas. The volcano is approximately 1,700 metres high.',
      ),
    ).toBe('Volcano of the Central Ranges of the Colombian Andes in the department of Caldas');
    expect(
      cardSummary(
        'Joint valley landscape or fissure valley terrain is a type of relief common in Fennoscandia.',
      ),
    ).toBe('Type of relief common in Fennoscandia');
    expect(
      cardSummary('Paris is the capital and largest city of France, with 2 million people.'),
    ).toBe('Capital and largest city of France');
    // Too short to stand alone: the clause stays.
    expect(cardSummary('John Smith was an American who served in the army.')).toBe(
      'American who served in the army',
    );
    expect(cardSummary('The film, which is a sequel, was released in 2004.')).toBe(
      'The film, which is a sequel, was released in 2004.',
    );
    // Wikipedia's own short description is left alone.
    expect(cardSummary('Japanese multinational conglomerate')).toBe(
      'Japanese multinational conglomerate',
    );
  });
});

it('gives a lost line break its space back, and leaves names alone', () => {
  expect(withoutEmptyBrackets('People with the surname include:Ayumu Mochizuki, actor')).toBe(
    'People with the surname include: Ayumu Mochizuki, actor',
  );
  expect(withoutEmptyBrackets('Prefecture, Japan.As of 2024, the town grew.')).toBe(
    'Prefecture, Japan. As of 2024, the town grew.',
  );
  for (const name of ['Nier:Automata is', 'Re:Zero is', 'Booking.Com is', 'Cre.Ker Entertainment'])
    expect(withoutEmptyBrackets(name)).toBe(name);
});

it('closes a bracket the description left open', () => {
  expect(cardSummary('Indian politician (1949-2009')).toBe('Indian politician (1949-2009)');
  expect(cardSummary('Town in Ohio (United States)')).toBe('Town in Ohio (United States)');
});
