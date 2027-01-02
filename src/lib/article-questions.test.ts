import { describe, expect, it } from 'vitest';
import {
  LAST_RESORT_IDS,
  articleQuestions,
  articleSentences,
  questionKind,
  type QuestionArticle,
} from './article-questions';

/** Repeatable draws. */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

const others: QuestionArticle[] = [
  ['Lasagne', 'Baked pasta dish', 'Pasta dishes'],
  ['Kabuki', 'Classical Japanese dance-drama', 'Theatre genres'],
  ['Zinc', 'Chemical element', 'Transition metals'],
  ['Tsunami', 'Series of water waves', 'Physical oceanography'],
  ['Usury', 'Unfair lending practice', 'Financial crimes'],
].map(([title, description, topic]) => ({
  title: title!,
  description,
  snippet: `${title} is well known.`,
  categories: [topic!],
}));

/** Every question an article can give, over many draws. */
function all(article: QuestionArticle, pool = others) {
  return Array.from({ length: 40 }, (_, seed) =>
    articleQuestions(article, seeded(seed + 1), 5, pool),
  ).flat();
}
const answers = (article: QuestionArticle) =>
  Object.fromEntries(all(article).map((q) => [q.prompt, q.options[q.answerIndex]]));

const aldrin: QuestionArticle = {
  title: 'Buzz Aldrin',
  description: 'American astronaut (born 1930)',
  snippet:
    'Buzz Aldrin is an American former astronaut. He made three spacewalks as pilot of the 1966 Gemini 12 mission.',
  categories: ['1930 births', 'Living people', 'Apollo program astronauts'],
};

describe('questions about an article', () => {
  it('asks who a person is, in whole questions', () => {
    const asked = answers(aldrin);
    expect(asked['What is Buzz Aldrin best known as?']).toBe('Astronaut');
    expect(asked['Which country does Buzz Aldrin come from?']).toBe('United States');
  });

  it('never leaves a word out, or asks for a date', () => {
    for (const { prompt, options, answerIndex } of all(aldrin)) {
      expect(prompt).toMatch(/\?$/);
      expect(prompt).not.toContain('___');
      expect(options).toHaveLength(4);
      expect(new Set(options).size).toBe(4);
      expect(options[answerIndex]).not.toMatch(/^\d+$/);
    }
  });

  it('never offers a second right answer the article mentions', () => {
    const jobs = all(aldrin).filter((q) => q.id === 'article-job');
    expect(jobs.length).toBeGreaterThan(0);
    for (const { options } of jobs) expect(options).not.toContain('Fighter pilot');
  });

  it('does not let one question or explanation answer the next', () => {
    for (let seed = 1; seed < 40; seed += 1) {
      const quiz = articleQuestions(aldrin, seeded(seed), 5, others);
      quiz.forEach((q, i) => {
        const shown = `${q.explanation ?? ''} ${q.options[q.answerIndex]}`.toLowerCase();
        for (const next of quiz.slice(i + 1))
          if (next.id === 'article-job') expect(shown).not.toContain('astronaut');
          else if (next.id === 'article-origin') expect(shown).not.toContain('american');
      });
    }
  });

  it('asks about the past of someone who died, and the century long ago', () => {
    const asked = answers({
      title: 'Ada Example',
      description: 'English painter (1712–1790)',
      snippet: 'Ada Example was an English painter.',
      categories: ['1712 births', '1790 deaths'],
    });
    expect(asked['What was Ada Example best known as?']).toBe('Painter');
    expect(asked['Which country did Ada Example come from?']).toBe('United Kingdom');
    expect(asked['In which century was Ada Example born?']).toBe('18th century');
  });

  it('does not take someone from Dominica, or a friar, for a citizen of the Dominican Republic', () => {
    const player = (snippet: string, category = 'Living people') =>
      answers({
        title: 'Joe Example',
        description: 'Dominican cricketer',
        snippet,
        categories: ['1980 births', category],
      })['Which country does Joe Example come from?'];
    expect(player('Joe Example is a Dominican cricketer from Roseau, Dominica.')).toBeUndefined();
    expect(player('Joe Example is a Dominican cricketer.', 'Dominican Republic cricketers')).toBe(
      'Dominican Republic',
    );
  });

  it('does not offer a second school the person went to', () => {
    const asked = all({
      title: 'Joe Example',
      description: 'American lawyer (born 1950)',
      snippet: 'Joe Example is an American lawyer.',
      categories: [
        '1950 births',
        'Yale University alumni',
        'Alumni of Balliol College, Oxford',
        'Harvard Law School alumni',
      ],
    }).filter((q) => q.prompt === 'Where did Joe Example study?');
    expect(asked.length).toBeGreaterThan(0);
    for (const { options } of asked) {
      expect(options).not.toContain('University of Oxford');
      expect(options).not.toContain('Harvard University');
    }
  });

  it('asks what kind of creature a species is, among creatures of its group', () => {
    const [question] = articleQuestions(
      {
        title: 'Bradina neuralis',
        description: 'Species of moth',
        snippet: 'Bradina neuralis is a moth in the family Crambidae.',
        categories: ['Moths described in 1907'],
      },
      seeded(2),
      1,
    );
    expect(question!.prompt).toBe('What kind of living thing is Bradina neuralis?');
    expect(question!.options[question!.answerIndex]).toBe('A moth');
  });

  it('asks where a place is, by state in the United States', () => {
    expect(
      answers({
        title: 'Lake Okahumpka',
        description: 'Lake in Florida, United States',
        snippet: 'Lake Okahumpka is a lake in Sumter County.',
      }),
    ).toMatchObject({ 'In which US state would you find Lake Okahumpka?': 'Florida' });
    expect(
      answers({
        title: 'Port of Oran',
        description: 'Port in Algeria',
        snippet: 'The Port of Oran is a harbour.',
      }),
    ).toMatchObject({ 'Where in the world is the Port of Oran?': 'Algeria' });
  });

  it.each([
    [
      'Cambridge University Act 1856',
      'Act of the Parliament of the United Kingdom',
      'Which country passed Cambridge University Act 1856?',
    ],
    [
      'Lutterworth Athletic F.C.',
      'Association football club in England',
      'Which country does Lutterworth Athletic F.C. come from?',
    ],
    [
      'King George V Cup',
      'Flat horse race in Ireland',
      'In which country is King George V Cup held?',
    ],
    [
      'Norwood Junction rail accident',
      '1891 railway accident in England',
      'In which country did Norwood Junction rail accident take place?',
    ],
    [
      'Waaje Fire Tower',
      'Historic site in Queensland, Australia',
      'Where in the world is Waaje Fire Tower?',
    ],
    [
      'Lauda Air Flight 004',
      '1991 aircraft accident in Thailand',
      'In which country did the Lauda Air Flight 004 accident take place?',
    ],
  ])('asks for the country of %s in words that fit it', (title, description, prompt) => {
    const snippet = `${title} is well known.`;
    expect(Object.keys(answers({ title, description, snippet }))).toContain(prompt);
  });

  it('does not ask where in the world an office is', () => {
    const asked = Object.keys(
      answers({
        title: 'Director of the Intelligence Bureau',
        description: 'Chief executive of the Intelligence Bureau in India',
        snippet: 'The director leads the bureau.',
      }),
    );
    expect(asked.some((prompt) => prompt.startsWith('Where in the world'))).toBe(false);
  });

  it('asks which war a battle belonged to', () => {
    expect(
      answers({
        title: 'Battle of Tolhuis',
        description: '1672 battle',
        snippet: 'The Battle of Tolhuis took place during the Franco-Dutch War.',
      }),
    ).toMatchObject({ 'Which war was the Battle of Tolhuis part of?': 'Franco-Dutch War' });
  });

  it('asks which part of the world a country is in', () => {
    const [question] = all({
      title: 'Gabon',
      description: 'Country in Central Africa',
      snippet: 'Gabon is a country on the Atlantic coast of Central Africa.',
    });
    expect(question!.prompt).toBe('Which part of the world is Gabon in?');
    expect(question!.options[question!.answerIndex]).toBe('Central Africa');
  });

  it('says are for a plural name, also after an aside', () => {
    const asked = answers({
      title: 'Girl soldiers',
      description: 'Underage recruits',
      snippet: 'Girl soldiers, also called child soldiers, are minors in armies.',
    });
    expect(asked['Which of these best describes Girl soldiers?']).toBe('Underage recruits');
  });

  it('skips a nationality that is unclear or no longer a country', () => {
    for (const description of [
      'Korean-born American journalist',
      'Soviet sailor',
      'British-Irish poet',
    ]) {
      const prompts = Object.keys(
        answers({ title: 'Someone', description, snippet: `Someone was a ${description}.` }),
      );
      expect(prompts.some((prompt) => prompt.includes('Which country'))).toBe(false);
    }
  });

  it.each<[string, QuestionArticle, RegExp]>([
    [
      'a fighter as an artist',
      {
        title: 'Carlos Prates',
        description: 'Brazilian mixed martial artist (born 1993)',
        snippet: 'Carlos Prates is a Brazilian mixed martial artist.',
        categories: ['1993 births'],
      },
      /best known as/,
    ],
    [
      'the decade of a meme for that of its subject',
      {
        title: 'Deepfake',
        description: 'Realistic artificially generated media',
        snippet: 'Deepfakes are images or videos edited with artificial intelligence.',
        categories: ['Internet memes introduced in 2020'],
      },
      /decade/,
    ],
    [
      'the decade of an adaptation',
      {
        title: 'The Lottery',
        description: '1948 short story by Shirley Jackson',
        snippet: 'The Lottery is a short story by Shirley Jackson.',
        categories: ['1969 plays'],
      },
      /decade/,
    ],
    [
      'a royal title as a country of origin',
      {
        title: 'Victoria, Princess Royal',
        description: 'German Empress in 1888',
        snippet: 'Victoria was German Empress and Queen of Prussia.',
        categories: ['1840 births'],
      },
      /country/,
    ],
    [
      'where a trial comes from',
      {
        title: 'Michael Peterson trial',
        description: 'American murder trial',
        snippet: 'The Michael Peterson trial was a murder trial.',
        categories: [],
      },
      /country/,
    ],
    [
      "a crime as if it had its victim's birthday",
      {
        title: 'Killing of Chandra Levy',
        description: '2001 homicide in Washington, D.C.',
        snippet: 'Chandra Levy was an American intern who disappeared in 2001.',
        categories: ['1977 births', '2001 deaths'],
      },
      /born/,
    ],
  ])('does not ask %s', (_, article, wrong) => {
    for (let seed = 1; seed < 6; seed += 1)
      for (const question of articleQuestions(article, seeded(seed), 9))
        expect(question.prompt).not.toMatch(wrong);
  });

  it('asks the kind used least when a card has several', () => {
    const film: QuestionArticle = {
      title: 'Tenet (film)',
      description: '2020 film',
      snippet: 'Tenet is a science fiction film.',
      categories: ['2020 films', 'Films directed by Christopher Nolan', 'Films set in Mumbai'],
    };
    const every = articleQuestions(film, seeded(1), 9).map((q) => q.id);
    expect(every.length).toBeGreaterThan(1);
    for (const spared of every) {
      const used = new Map(every.filter((id) => id !== spared).map((id) => [id, 1]));
      expect(articleQuestions(film, seeded(1), 1, [], used)[0]!.id).toBe(spared);
    }
  });

  it('asks what it is only when there is nothing better to ask', () => {
    const tide = {
      title: 'Tide',
      description: 'Change in sea level due to gravity',
      snippet: 'Tides are the rise and fall of sea levels.',
      categories: ['Geophysics topics'],
    };
    expect(answers(tide)).toEqual({
      'Which of these best describes Tide?': 'Change in sea level due to gravity',
    });
    const hinted = { title: 'Cave', description: 'Natural cave underground', snippet: 'A cave.' };
    expect(all(hinted).length).toBeGreaterThan(0);
    expect(all(aldrin).some((q) => /what|kind|born/.test(q.id))).toBe(false);
    // What someone is famous for is only asked once the better questions are used up.
    for (let seed = 1; seed < 20; seed += 1)
      expect(LAST_RESORT_IDS.has(articleQuestions(aldrin, seeded(seed), 1)[0]!.id)).toBe(false);
  });

  it('asks what the categories state, against famous names of the same sort', () => {
    const film: QuestionArticle = {
      title: 'Tenet (film)',
      description: '2020 film',
      snippet: 'Tenet is a science fiction film.',
      categories: ['2020 films', 'Films directed by Christopher Nolan', 'Films set in Mumbai'],
    };
    expect(answers(film)).toEqual({
      'Who directed Tenet?': 'Christopher Nolan',
      'Where does the story of Tenet take place?': 'Mumbai',
      'In which decade did Tenet first come out?': 'The 2020s',
    });
    expect(
      answers({
        title: 'Hathor',
        description: '',
        snippet: 'Hathor.',
        categories: ['Egyptian goddesses'],
      }),
    ).toEqual({ 'Which mythology does Hathor come from?': 'Egyptian' });
  });

  it('leaves nothing to win by always picking the latest decade or the United States', () => {
    const asked = all({
      title: 'Queen',
      description: 'British rock band',
      snippet: 'Queen are a British rock band formed in London in 1970.',
      categories: ['British rock music groups', 'Musical groups established in 1970'],
    });
    const decades = asked.filter((q) => q.prompt.startsWith('In which decade'));
    const latest = decades.filter((q) => q.options.every((option) => option <= 'The 1970s'));
    expect(decades.length).toBeGreaterThan(20);
    expect(latest.length / decades.length).toBeLessThan(0.3);
    const countries = asked.filter((q) => q.prompt.startsWith('Which country'));
    expect(countries.length).toBeGreaterThan(20);
    for (const q of countries) expect(q.options).toContain('United States');
  });

  it('asks when something began, by decade, and never offers a decade to come', () => {
    const cup: QuestionArticle = {
      title: 'FIFA World Cup',
      description: "Football tournament for men's national teams",
      snippet: 'The FIFA World Cup is a football tournament.',
      categories: ['Quadrennial sporting events', 'Recurring sporting events established in 1930'],
    };
    expect(answers(cup)['In which decade was the FIFA World Cup established?']).toBe('The 1930s');
    const now = new Date().getFullYear();
    for (const q of all({ ...cup, categories: [`Companies established in ${now}`] }))
      for (const option of q.options)
        expect(Number(/\d{4}/.exec(option)?.[0] ?? 0)).toBeLessThanOrEqual(now);
    // Two dates are two events.
    const twice = { ...cup, categories: ['1930 establishments', '1950 establishments in Asia'] };
    expect(all(twice).some((q) => q.id === 'article-beginning')).toBe(false);
  });

  it('never takes the date of something else for the day it began', () => {
    const dated = (title: string, description: string, categories: string[], snippet = title) =>
      all({ title, description, snippet, categories }).find((q) => /beginning/.test(q.id))?.prompt;
    const park = ['Protected areas established in 1981', 'Inca'];
    expect(dated('Machu Picchu', 'Inca citadel in Peru', park)).toBeUndefined();
    expect(dated('Egypt', 'Country in Africa', ['1922 establishments in Egypt'])).toBeUndefined();
    const lego = 'Lego was founded in 1932 by a carpenter.';
    const toys = ['Toy brands', 'Toy companies established in 1949'];
    expect(dated('Lego', 'Danish toys', toys, lego)).toBeUndefined();
    expect(dated('Video game', 'Electronic game', ['1947 introductions'])).toBeUndefined();
    expect(dated('Queen', 'British rock band', ['1970 establishments in England'])).toBe(
      'In which decade was Queen formed?',
    );
  });

  it('sets a known subject among others of its field', () => {
    const gravity = {
      title: 'Gravity',
      description: 'Attraction of masses and energy',
      snippet: 'In physics, gravity is an attraction.',
    };
    const village = [1, 2, 3].map((i) => ({
      title: `Village ${i}`,
      description: `Village number ${i} in Poland`,
      snippet: '',
    }));
    const asked = all(gravity, village);
    expect(asked.length).toBeGreaterThan(0);
    for (const question of asked) expect(question.options.join()).not.toContain('Village');
    const brain = {
      title: 'Brain',
      description: 'Organ central to the nervous system',
      snippet: 'The brain is an organ.',
    };
    for (const question of all(brain, village)) {
      expect(new Set(question.options).size).toBe(4);
      expect(question.options.join()).not.toContain('Village');
    }
  });

  it('knows a famous person whose year of birth was cut from the categories', () => {
    const pool = ['Polish chemist', 'French general', 'Indian poet', 'Danish astronomer'].map(
      (description, i) => ({
        title: `P${i}`,
        description,
        snippet: '',
        categories: ['1901 births'],
      }),
    );
    const lincoln: QuestionArticle = {
      title: 'Abraham Lincoln',
      description: 'President of the United States from 1861 to 1865',
      snippet: 'Abraham Lincoln was the 16th president of the United States.',
      categories: [
        '19th-century American lawyers',
        'American abolitionists',
        'Burials at Oak Ridge Cemetery',
        ...Array.from({ length: 17 }, (_, i) => `Lincoln subject ${i}`),
      ],
    };
    const things = [{ title: 'Film', description: '1970 romance film', snippet: '' }];
    const asked = all(lincoln, [...pool, ...things]).filter((q) => q.id === 'article-what');
    for (const question of asked) {
      expect(question.prompt).toMatch(/^Who /);
      expect(question.options).not.toContain('1970 romance film');
    }
  });

  it('never offers a second right answer when the list of categories was cut', () => {
    const player = (more: string[]) => ({
      title: 'Someone',
      description: 'Swedish footballer',
      snippet: 'Someone is a footballer.',
      categories: ['Living people', 'AFC Ajax players', ...more],
    });
    const asks = (article: QuestionArticle) => all(article).some((q) => q.prompt.includes('clubs'));
    expect(asks(player([]))).toBe(true);
    expect(asks(player(Array.from({ length: 18 }, (_, n) => `Topic ${n}`)))).toBe(false);
  });

  it('gives nothing for a card without text', () => {
    expect(articleQuestions({ title: 'Earth', snippet: '' }, () => 0.5, 3, others)).toEqual([]);
  });

  it('splits sentences at real ends only, not initials or abbreviations', () => {
    expect(
      articleSentences('Robert W. Merkle, Jr. was a U.S. Attorney in Florida. He ran in 1990.'),
    ).toEqual(['Robert W. Merkle, Jr. was a U.S. Attorney in Florida.', 'He ran in 1990.']);
    expect(articleSentences('Made between c. 2500 and c. 800 BCE. It is gold.')).toHaveLength(2);
  });

  it('asks about a war without a second right answer', () => {
    const wars = (article: QuestionArticle) =>
      all(article).filter((question) => question.id === 'article-war');
    const battle = wars({
      title: 'Battle of Zaoyang–Yichang',
      description: '1940 battle in China',
      snippet: 'The battle was fought in the Second Sino-Japanese War.',
    });
    expect(battle.length).toBeGreaterThan(0);
    expect(battle.every((q) => !q.options.includes('World War II'))).toBe(true);

    const soldier = wars({
      title: 'William Gill',
      description: 'United States Army general',
      snippet: 'William Gill was a general of the United States Army in World War II.',
      categories: ['1886 births', '1976 deaths'],
    });
    expect(soldier.length).toBeGreaterThan(0);
    expect(soldier[0]!.prompt).toBe('Which war did William Gill take part in?');
    expect(soldier.every((q) => !q.options.includes('World War I'))).toBe(true);

    expect(
      wars({
        title: 'Operation Paperclip',
        description: 'American intelligence program',
        snippet: 'It brought scientists to the United States after the end of World War II.',
      }),
    ).toEqual([]);
  });
});

describe('"What is it?" wrong options', () => {
  const seamount: QuestionArticle = {
    title: 'Wodejebato',
    description: 'Guyot in the Pacific Ocean',
    snippet: 'Wodejebato is a guyot in the northern Marshall Islands.',
    categories: [],
  };
  const pool: QuestionArticle[] = [
    ['Corporation', 'Legal entity incorporated through a registration process'],
    ['Mount Erebus', 'Volcano in Antarctica'],
    ['Lake Titicaca', 'Lake in the Andes'],
    ['Krakatoa', 'Volcanic island in Indonesia'],
    ['Sahara', 'Desert in North Africa'],
    ['Sonnet', 'Poetic form of fourteen lines'],
  ].map(([title, description]) => ({
    title: title!,
    description,
    snippet: `${title} is well known.`,
    categories: [],
  }));

  it('picks wrong options that name a place, like the answer, before general definitions', () => {
    const asked = all(seamount, pool).filter(
      (q) => q.prompt === 'Which of these best describes Wodejebato?',
    );
    expect(asked.length).toBeGreaterThan(0);
    for (const question of asked) {
      expect(question.options).not.toContain(
        'Legal entity incorporated through a registration process',
      );
      expect(question.options).not.toContain('Poetic form of fourteen lines');
    }
  });
});

describe('wrong options from related articles', () => {
  const seamount: QuestionArticle = {
    title: 'Alexa Bank',
    snippet: 'Alexa Bank is a seamount in the Pacific Ocean.',
    description: 'Seamount in the Pacific Ocean',
    related: [
      'Submarine volcano in Tonga',
      'Guyot in the Marshall Islands',
      'Underwater volcano near California',
      // Both also true of this one, so never an option.
      'Undersea mountains in the Pacific Ocean',
      'Active submarine volcano',
    ],
  };

  it('asks between close subjects that each name something the article never does', () => {
    for (let seed = 1; seed < 20; seed += 1) {
      const [question] = articleQuestions(seamount, seeded(seed), 1, others);
      expect([...question!.options].sort()).toEqual([
        'Guyot in the Marshall Islands',
        'Seamount in the Pacific Ocean',
        'Submarine volcano in Tonga',
        'Underwater volcano near California',
      ]);
    }
  });

  const wrongFor = (article: Parameters<typeof articleQuestions>[0]) =>
    Array.from({ length: 20 }, (_, seed) => articleQuestions(article, seeded(seed + 1), 3, others))
      .flat()
      .filter(({ id }) => id === 'article-what')
      .flatMap(({ options, answerIndex }) => options.filter((_, index) => index !== answerIndex));

  it('keeps one or two close neighbours rather than three strangers', () => {
    const wrong = wrongFor({ ...seamount, related: ['Guyot in the Marshall Islands'] });
    expect(wrong).toContain('Guyot in the Marshall Islands');
  });

  it('takes the neighbours that stand closest first', () => {
    const wrong = wrongFor({
      title: 'Ottawa Rough Riders',
      snippet: 'The Ottawa Rough Riders were a football team based in Ottawa.',
      description: 'Former Canadian Football League franchise',
      related: [
        'Cemetery in Ontario',
        'Public high school in Arnprior',
        'Football team in Toronto',
        'Ice hockey and football club in Winnipeg',
        'Football club of Carleton University',
      ],
    });
    expect(wrong.length).toBeGreaterThan(0);
    expect(wrong.join()).not.toMatch(/Cemetery|school/);
  });

  it('never offers a neighbour that is true as well, or the start of a list', () => {
    const wrong = wrongFor({
      title: 'Levodopa',
      snippet: 'Levodopa is a dopaminergic medication.',
      description: 'Dopaminergic medication',
      related: [
        'Amino acid',
        'Pharmaceutical compound',
        'This is a list of enzymes.',
        'Potent sweetener',
        'Opioid analgesic',
        'Tricyclic antidepressant',
      ],
    });
    expect([...new Set(wrong)].sort()).toEqual([
      'Opioid analgesic',
      'Potent sweetener',
      'Tricyclic antidepressant',
    ]);
  });
});

describe('mistakes found on real cards', () => {
  const ask = (title: string, description: string, snippet = '', categories: string[] = []) =>
    answers({ title, description, snippet, categories });

  it('does not take a word for the thing it usually names', () => {
    const lichen = ask(
      'Winfrenatia',
      'Single-species fossil lichen genus',
      'Winfrenatia is a genus that contains the oldest-known terrestrial lichen.',
    );
    expect(Object.values(lichen)).not.toContain('A song');
    expect(lichen).toEqual({ 'What kind of living thing is Winfrenatia?': 'A lichen' });
    expect(
      Object.values(ask('Archdeacon of Cambridge', 'Church of England ecclesiastical office')),
    ).not.toContain('A church');
    expect(Object.values(ask('Scheherazade', 'Symphonic poem by Rimsky-Korsakov'))).not.toContain(
      'A poem',
    );
  });

  it('does not make a soldier of a Secretary-General, or a person of an album', () => {
    const born = ['1922 births', '2016 deaths'];
    expect(
      Object.values(ask('Boutros Boutros-Ghali', 'UN Secretary-General, 1992–1996', '', born)),
    ).not.toContain('General');
    expect(Object.values(ask('Hank DeVito', 'Musical artist', '', born))).not.toContain('Artist');
    const album = ask(
      'Compton (album)',
      '2015 studio album by Dr. Dre',
      'Compton is the third studio album by American rapper and producer Dr. Dre.',
      ['2015 albums'],
    );
    expect(album).toEqual({ 'In which decade did Compton first come out?': 'The 2010s' });
  });

  it('does not take the name of a sport, or a title, for where somebody is from', () => {
    const everything = (title: string, description: string, snippet = '', born = false) =>
      JSON.stringify(ask(title, description, snippet, born ? ['1990 births'] : []));
    expect(everything('Cincinnati Dockers', 'Australian rules football team')).not.toContain(
      'Which country',
    );
    expect(everything('Sam Doe', 'American football player (born 1990)', '', true)).not.toContain(
      'Which country',
    );
    expect(
      everything('Anthony Bacon (British Army officer)', 'Portuguese Army general', '', true),
    ).not.toContain('Which country');
    expect(
      everything('1940 Rhode Island gubernatorial election', 'American election'),
    ).not.toContain('which country');
  });

  it('asks where a thing was invented, held or stands, not where it "comes from"', () => {
    expect(
      Object.keys(
        ask(
          'Telescope',
          'Instrument that makes distant objects appear magnified',
          'A telescope is a device used to observe distant objects. The first known telescope appeared in the Netherlands.',
          ['Dutch inventions'],
        ),
      ),
    ).toContain('In which country was the telescope invented?');
    expect(Object.keys(ask('1970 Croke Cup', 'Irish hurling competition'))).toContain(
      'In which country did the 1970 Croke Cup take place?',
    );
    expect(
      Object.keys(
        ask(
          'Alice Cooper (band)',
          'American rock band',
          'Alice Cooper, also known as the Alice Cooper Group, is an American rock band.',
        ),
      ),
    ).toContain('Which country does Alice Cooper come from?');
  });

  it('asks about events, awards and names in good English', () => {
    expect(
      Object.keys(ask('1884 Melbourne Cup', 'Annual horse race in Victoria, Australia')),
    ).toEqual(['In which country did the 1884 Melbourne Cup take place?']);
    expect(Object.keys(ask('Silver Lotus Award', 'Annual film awards in India'))).toEqual([
      'Which country does Silver Lotus Award come from?',
    ]);
    const [prince] = Object.keys(
      ask(
        'Qizbech the Great',
        '18th-century Circassian prince',
        'The Qizbech the Great was a prince.',
      ),
    );
    expect(prince).toBe('Which of these best describes Qizbech the Great?');
    expect(
      Object.keys(ask('Black kite', 'Species of bird', 'The black kite is a bird of prey.')),
    ).toEqual(['What kind of living thing is the black kite?']);
  });

  it('puts an Indian city beside other Indian cities', () => {
    const actor = all({
      title: 'Aabhaas Example',
      description: 'Indian film and television actor',
      snippet: '',
      categories: ['Living people', 'Male actors from Mumbai'],
    }).find((q) => q.prompt === 'Where is Aabhaas Example from?');
    expect(['Mumbai', 'Delhi', 'Kolkata', 'Chennai', 'Hyderabad']).toEqual(
      expect.arrayContaining([...actor!.options]),
    );
  });

  it('hides the years in every option, not only in the answer', () => {
    const king = all({
      title: 'Charles Example',
      description: 'King of the United Kingdom (1900–1950)',
      snippet: '',
      categories: ['1900 births', '1950 deaths'].slice(1),
      related: [
        'British socialite (1863–1942)',
        'Duke of York (born 1960)',
        'Prime Minister of Canada (1857–1941)',
      ],
    }).filter((q) => q.id === 'article-what');
    expect(king.length).toBeGreaterThan(0);
    for (const { options } of king) expect(options.join()).not.toMatch(/\d{4}/);
  });

  it('finds a question for a list, by its subject', () => {
    const pool = ['Hungarian folk dances', 'Baroque gardens', 'Chess openings', 'Arctic rivers'];
    const [question] = articleQuestions(
      {
        title: 'List of geodesists',
        description: 'This is a list of geodesists. They measure the Earth.',
        snippet: 'This is a list of geodesists. They measure the Earth.',
        categories: ['Lists of scientists by field'],
      },
      seeded(1),
      3,
      pool.map((name) => ({ title: name, snippet: `${name}.`, categories: [name] })),
    );
    expect(question).toMatchObject({
      id: 'article-topic',
      prompt: 'Which of these subjects does the list of geodesists belong to?',
    });
    expect(question!.options[question!.answerIndex]).toBe('Lists of scientists by field');
  });

  it('sets a label many articles share beside labels of the same family', () => {
    const what = (article: QuestionArticle) => all(article).filter((q) => q.id === 'article-what');
    const season = what({
      title: '1998 Armenian Premier League',
      description: 'Football league season',
      snippet: '',
    });
    expect(season.length).toBeGreaterThan(0);
    for (const { options } of season)
      for (const option of options) expect(option).toMatch(/^\p{Lu}.* league season$/u);

    // Calling it a hormone would be right too.
    const compound = what({
      title: 'Estradiol',
      description: 'Chemical compound',
      snippet: 'Estradiol is an estrogen steroid hormone.',
    });
    expect(compound.length).toBeGreaterThan(0);
    for (const { options } of compound) expect(options).not.toContain('Human hormone');
  });

  it('asks a college season for its conference, among those of its time', () => {
    const asked = all({
      title: '2012 TCU Horned Frogs football team',
      description: 'American college football season',
      snippet: 'The 2012 TCU Horned Frogs football team represented Texas Christian University.',
      categories: ['2012 Big 12 Conference football season', 'TCU Horned Frogs football seasons'],
    }).filter((q) => q.id === 'article-conference');
    expect(asked.length).toBeGreaterThan(0);
    for (const { prompt, options, answerIndex } of asked) {
      expect(prompt).toBe('Which conference did the 2012 TCU Horned Frogs football team play in?');
      expect(options[answerIndex]).toBe('Big 12 Conference');
      expect(options).not.toContain('Big Eight Conference');
    }
    // Independent teams played in none.
    const alone = all({
      title: '1917 Army Cadets football team',
      description: 'American college football season',
      snippet: 'The 1917 Army Cadets football team represented the United States Military Academy.',
      categories: ['1917 college football season'],
    });
    expect(alone.map((q) => q.id)).not.toContain('article-conference');
  });

  it('asks a TV season who first showed it, when the text names one channel only', () => {
    const asked = (title: string, snippet: string) =>
      all({
        title,
        snippet,
        description: 'Season of television series',
        categories: ['2004 American television seasons'],
      }).filter((q) => q.id === 'article-network');
    const friends = asked(
      'Friends season 10',
      'The tenth and final season of the American television sitcom Friends aired on NBC from September 25, 2003 to May 6, 2004.',
    );
    expect(friends.length).toBeGreaterThan(0);
    for (const { prompt, options, answerIndex } of friends) {
      expect(prompt).toBe('Which channel or service first showed Friends season 10?');
      expect(options[answerIndex]).toBe('NBC');
    }
    // It moved from one channel to the other: the older one is no answer.
    expect(
      asked(
        'One Tree Hill season 9',
        'The ninth season premiered on January 11, 2012. The series aired on The WB before it moved to the CW.',
      ),
    ).toEqual([]);
    expect(
      asked('Picard season 2', 'The second season was produced by CBS Studios and aired in 2022.'),
    ).toEqual([]);
  });

  it('asks for the county when the title already tells the state', () => {
    const asked = (title: string, snippet: string) =>
      all({ title, snippet, description: 'Census-designated place', categories: [] }).filter(
        (q) => q.id === 'article-county',
      );
    const town = asked(
      'Grasonville, Maryland',
      "Grasonville is a census-designated place in Queen Anne's County, Maryland, United States.",
    );
    expect(town.length).toBeGreaterThan(0);
    for (const { prompt, options, answerIndex } of town) {
      expect(prompt).toBe('Which county is Grasonville, Maryland in?');
      expect(options[answerIndex]).toBe("Queen Anne's County");
      for (const option of options) expect(option).toMatch(/ County$/);
    }
    // A road through two counties has no single answer.
    expect(
      asked(
        'Oregon Route 7',
        'Oregon Route 7 is a state highway in Baker County, Oregon that ends in Grant County.',
      ),
    ).toEqual([]);
  });

  it('asks for the country before it sets a town beside films', () => {
    const asked = (title: string, description: string) =>
      all({ title, description, snippet: `${title} is a place.`, categories: [] });
    const town = asked('Mendes, Rio de Janeiro', 'Municipality in Rio de Janeiro, Brazil');
    expect(town.length).toBeGreaterThan(0);
    for (const { prompt, options, answerIndex } of town) {
      expect(prompt).toBe('Where in the world is Mendes, Rio de Janeiro?');
      expect(options[answerIndex]).toBe('Brazil');
    }
    for (const { prompt } of asked('Madeira wine', 'Fortified wine made in Madeira, Portugal'))
      expect(prompt).toBe('Which country does Madeira wine come from?');
  });

  it('asks where one year of a race was held, not where it comes from', () => {
    const asked = all({
      title: '1940 Indianapolis 500',
      description: 'American motor race',
      snippet: 'American motor race',
    });
    for (const { prompt } of asked) expect(prompt).not.toContain('come from');
  });
});

describe('a page about what someone made', () => {
  const actress = 'Rekha is an Indian actress. She first appeared as a child artist.';

  it.each(['Rekha filmography', 'List of Rekha performances', 'Rekha on screen and stage'])(
    'asks about the person, not about "%s"',
    (title) => {
      const questions = articleQuestions(
        { title, snippet: actress, description: actress, categories: ['Indian filmographies'] },
        seeded(3),
        3,
      );
      expect(questions.map(({ prompt }) => prompt).sort()).toEqual([
        'What is Rekha best known as?',
        'Which country does Rekha come from?',
      ]);
    },
  );

  it('sets the subject of a list beside the subjects of other lists', () => {
    const [question] = articleQuestions(
      {
        title: 'List of octagon houses',
        snippet: 'This is a list of octagon houses.',
        categories: ['Lists of buildings and structures'],
      },
      seeded(4),
      3,
      ['Tennis players', 'Goalball teams', 'Film actors', 'River boats'].map((name) => ({
        title: name,
        snippet: `${name}.`,
        categories: [name],
      })),
    );
    expect(question!.prompt).toBe(
      'Which of these subjects does the list of octagon houses belong to?',
    );
    expect(question!.options.every((option) => option.startsWith('Lists of '))).toBe(true);
  });

  it('asks which country a list is about, not where it is', () => {
    const [question] = articleQuestions(
      {
        title: 'List of marae in the Wellington Region',
        snippet: 'This is a list of marae in the Wellington Region of New Zealand.',
        description: 'Meeting grounds in New Zealand',
        categories: [],
      },
      seeded(4),
    );
    expect(question!.prompt).toBe(
      'Which country is the list of marae in the Wellington Region about?',
    );
  });

  it('asks no decade or country of a list', () => {
    const questions = articleQuestions(
      {
        title: 'List of Indian video games',
        snippet: 'This is a list of Indian video games.',
        categories: ['1989 video games', 'Lists of video games by country'],
      },
      seeded(3),
      3,
    );
    expect(questions.map(({ id }) => id)).not.toContain('article-decade');
    expect(questions.map(({ id }) => id)).not.toContain('article-origin');
  });
});

it('does not name a second city for a story whose title names the first', () => {
  for (let seed = 1; seed < 10; seed += 1) {
    const questions = articleQuestions(
      {
        title: 'Toast of London',
        snippet: 'Toast of London is a British sitcom.',
        description: 'British TV sitcom',
        categories: ['Television shows set in London', 'Television shows set in Los Angeles'],
      },
      seeded(seed),
      3,
    );
    expect(questions.map(({ id }) => id)).not.toContain('article-setting');
  }
});

it('counts the two ways to ask where someone is from as one kind', () => {
  expect(questionKind('article-hometown')).toBe(questionKind('article-origin-us'));
  expect(questionKind('article-job')).not.toBe(questionKind('article-origin'));
});

it('never asks for the country of someone whose town it asks about', () => {
  const actor = {
    title: 'Tanner Buchanan',
    snippet: 'Tanner Emmanuel Buchanan (born December 8, 1998) is an American actor.',
    description: 'American actor (born 1998)',
    categories: [
      '1998 births',
      'Living people',
      'American male film actors',
      'Male actors from Ohio',
    ],
  };
  for (let seed = 1; seed <= 40; seed += 1) {
    const ids = articleQuestions(actor, seeded(seed), 5).map((question) => question.id);
    expect(ids).toContain('article-hometown');
    expect(ids.filter((id) => questionKind(id) === 'article-origin')).toHaveLength(1);
  }
});

it.each([
  ['Seven Samurai', 'Japanese', 'Akira Kurosawa', /Spielberg|Nolan|Fellini/],
  ['Jaws', 'American', 'Steven Spielberg', /Kurosawa|Rajamouli|Fellini/],
])(
  'sets the director of %s beside directors of the same film world',
  (title, origin, name, far) => {
    const film = {
      title,
      snippet: `${title} is a well-known film about a small town in danger.`,
      description: `${origin} film`,
      categories: [`Films directed by ${name}`],
    };
    for (let seed = 1; seed <= 30; seed += 1) {
      const asked = articleQuestions(film, seeded(seed), 5).find(
        (q) => q.id === 'article-director',
      )!;
      expect(asked.options[asked.answerIndex]).toBe(name);
      expect(asked.options.join()).not.toMatch(far);
    }
  },
);

describe('who made it', () => {
  const ask = (title: string, snippet: string, categories: string[], kind: string) =>
    articleQuestions({ title, snippet, categories }, seeded(4), 5).find(
      (question) => question.id === `article-${kind}`,
    );
  const right = (question: ReturnType<typeof ask>) => question?.options[question.answerIndex];

  it('asks who painted, wrote, recorded, created or published a famous work', () => {
    const cases = [
      [
        'Sunflowers',
        'A series of paintings by Vincent van Gogh.',
        'Paintings by Vincent van Gogh in the Louvre',
        'painter',
        'Vincent van Gogh',
      ],
      [
        'Emma',
        'A novel by Jane Austen about youthful pride.',
        'Novels by Jane Austen',
        'writer',
        'Jane Austen',
      ],
      [
        'Lithium',
        'A song by American rock band Nirvana.',
        'Nirvana (band) songs',
        'artist',
        'Nirvana',
      ],
      [
        'Yellowstone',
        'A drama about a ranch.',
        'Television series created by Taylor Sheridan',
        'creator',
        'Taylor Sheridan',
      ],
      ['Pong', 'A table tennis game made by Atari.', 'Atari games', 'publisher', 'Atari'],
    ] as const;
    for (const [title, snippet, category, kind, answer] of cases)
      expect(right(ask(title, snippet, [category], kind))).toBe(answer);
  });

  it('asks for the performer, not a guest or someone who covered it', () => {
    const song = 'XXX is a song by American rapper Kendrick Lamar featuring the Irish band U2.';
    expect(ask('Fiesta', 'A song by R. Kelly featuring Jay-Z.', ['Jay-Z songs'], 'artist')).toBe(
      undefined,
    );
    expect(right(ask('XXX', song, ['U2 songs', 'Kendrick Lamar songs'], 'artist'))).toBe(
      'Kendrick Lamar',
    );
    const carol = 'Auld Lang Syne is a Scottish song with words by Robert Burns.';
    expect(ask('Auld Lang Syne', carol, ['The Beach Boys songs'], 'artist')).toBeUndefined();
  });
});

describe('where someone played', () => {
  const player = (categories: string[]) => ({
    title: 'Sam Example',
    snippet: 'Sam Example is an American basketball player.',
    categories: ['American basketball players', ...categories],
  });
  const teams = (article: ReturnType<typeof player>, seed: number) =>
    articleQuestions(article, seeded(seed), 5).find((q) => q.id === 'article-team');

  it('asks for a team, beside others of the same league', () => {
    const asked = teams(player(['Chicago Bulls players', 'Living people']), 3)!;
    expect(asked.options[asked.answerIndex]).toBe('Chicago Bulls');
    expect(asked.options.join()).not.toMatch(/Yankees|Cowboys|Rangers/);
  });

  it('never offers a team that a shortened list may have left out', () => {
    const filler = Array.from(
      { length: 16 },
      (_, i) => `Basketball fact ${String.fromCharCode(65 + i)}`,
    );
    const cut = player([
      ...filler,
      'Chicago Bulls players',
      'Dallas Mavericks players',
      'Living people',
    ]);
    expect(cut.categories).toHaveLength(20);
    for (let seed = 1; seed <= 30; seed += 1) {
      const asked = teams(cut, seed);
      expect(asked).toBeDefined();
      // After "Living people" in the alphabet, nobody knows.
      expect(asked!.options.every((team) => team < 'Living people')).toBe(true);
    }
    // In no order at all, nothing can be ruled out.
    expect(teams({ ...cut, categories: [...cut.categories].reverse() }, 1)).toBeUndefined();
  });
});

describe('who stars in it', () => {
  const ask = (snippet: string, title = 'Example') => {
    const asked = articleQuestions(
      { title, snippet, categories: ['American films'] },
      seeded(2),
      5,
    );
    const found = asked.find((question) => question.id === 'article-star');
    return found?.options[found.answerIndex];
  };
  it('names one of the stars of a film', () => {
    expect(ask('Example is a 1998 romantic comedy film. The film stars Meg Ryan and others.')).toBe(
      'Meg Ryan',
    );
  });
  it('leaves out the stars of the film it retells, and books about a film', () => {
    expect(
      ask('Example is a 2013 film. It is a remake of the 1974 film starring Robert Redford.'),
    ).toBeUndefined();
    expect(ask('Example is a soundtrack album of the film starring Meg Ryan.')).toBeUndefined();
  });
});

describe('what the article says about the most famous cards', () => {
  const person = (title: string, description: string): QuestionArticle => ({
    title,
    description,
    snippet: `${title} was a ruler.`,
    categories: ['1800 births', '1880 deaths'],
  });

  it('reads who made a work when its list of categories was cut before the name', () => {
    const titanic: QuestionArticle = {
      title: 'Titanic (1997 film)',
      description: '1997 film by James Cameron',
      snippet: 'Titanic is a 1997 American film written and directed by James Cameron.',
      categories: ['1997 films'],
    };
    expect(answers(titanic)).toMatchObject({ 'Who directed Titanic?': 'James Cameron' });
    expect(answers({ ...titanic, description: '1997 American film' })).toMatchObject({
      'Who directed Titanic?': 'James Cameron',
    });
    expect(
      answers({
        title: 'Hamlet',
        description: 'Tragedy by William Shakespeare',
        snippet: 'The Tragedy of Hamlet is a play.',
      }),
    ).toMatchObject({ 'Who wrote Hamlet?': 'William Shakespeare' });
  });

  it('asks no director of a score, nor of the film a film follows', () => {
    const prompts = (description: string, snippet: string) =>
      Object.keys(answers({ title: 'Example', description, snippet }));
    expect(
      prompts(
        '2011 film score by A. Composer',
        'Example is the score of the film directed by J. J. Abrams.',
      ),
    ).not.toContain('Who directed Example?');
    expect(
      prompts(
        '2017 film',
        'Example is a film and the sequel to the film directed by Ridley Scott.',
      ),
    ).not.toContain('Who directed Example?');
  });

  it('asks when a leader took office, by decade, and by century long ago', () => {
    expect(
      answers(person('Abraham Lincoln', 'President of the United States from 1861 to 1865')),
    ).toMatchObject({
      'In which decade did Abraham Lincoln become President of the United States?': 'The 1860s',
    });
    expect(
      answers(person('Jane Doe', 'President of Examplia (2017–2021; since 2025)')),
    ).toMatchObject({
      'In which decade did Jane Doe first become President of Examplia?': 'The 2010s',
    });
    // A life, perhaps, and not a reign.
    const king = person('Alfonso', 'King of Spain (1886–1941)');
    expect(Object.keys(answers({ ...king, categories: ['1941 deaths'] })).join()).not.toContain(
      'become King',
    );
    expect(answers(person('Cleopatra', 'Pharaoh of Egypt from 51 to 30 BC'))).toMatchObject({
      'In which century was Cleopatra the Pharaoh of Egypt?': '1st century BC',
    });
    // 800 is still the 8th century: two answers would be right.
    expect(
      Object.keys(answers(person('Charles', 'King of the Franks from 800 to 814'))).join(),
    ).not.toContain('the King of the Franks');
  });

  it('asks where an island lies, not whether it is a school', () => {
    const island = all({
      title: 'Madagascar',
      description: 'African island country in the Indian Ocean',
      snippet: 'Madagascar is an island country in the Indian Ocean.',
    });
    expect(island.length).toBeGreaterThan(0);
    for (const question of island) {
      expect(question.prompt).toBe('In which sea or ocean is Madagascar?');
      expect(question.options[question.answerIndex]).toBe('The Indian Ocean');
    }
  });

  it('believes "French inventions" only when the article speaks of France', () => {
    const games = {
      title: 'Example Games',
      description: 'Series of international multi-sport events',
      snippet: 'The Example Games are a series of sporting events.',
      categories: ['French inventions'],
    };
    expect(Object.keys(answers(games)).join()).not.toContain('invented');
    expect(
      Object.values(answers({ ...games, snippet: `${games.snippet} They began in France.` })),
    ).toContain('France');
  });
});
