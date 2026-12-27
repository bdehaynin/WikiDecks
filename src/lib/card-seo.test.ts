import { describe, expect, it } from 'vitest';

import {
  cardPageDescription,
  cardPageTitle,
  cardStructuredData,
  siteStructuredData,
  jsonLdScript,
  summarize,
  WIKIPEDIA_TEXT_LICENSE,
} from '@/lib/card-seo';

const card = {
  id: 'clx0abc123def456ghi789jk',
  displayTitle: 'Ada Lovelace',
  rarityLabel: 'Legendary',
  snippet:
    'English mathematician   and writer,\nchiefly known for her work on the Analytical Engine.',
  pageUrl: 'https://en.wikipedia.org/wiki/Ada_Lovelace',
};

describe('card page text', () => {
  it('names the topic and rarity in the title', () => {
    expect(cardPageTitle(card)).toBe('Ada Lovelace card · Legendary');
  });

  it('describes the card in plain words with a tidy lead', () => {
    const description = cardPageDescription(card);
    expect(description).toContain('Ada Lovelace is a Legendary card on WikiDecks');
    expect(description).toContain('English mathematician and writer, chiefly');
    expect(cardPageDescription({ ...card, rarityLabel: 'Ultra Rare' })).toContain(
      'is an Ultra Rare card',
    );
    expect(description.length).toBeLessThanOrEqual(200);
  });

  it('cuts long text on a word with an ellipsis', () => {
    expect(summarize('a'.repeat(300), 10)).toBe(`${'a'.repeat(9)}…`);
    expect(summarize('short')).toBe('short');
  });
});

describe('cardStructuredData', () => {
  it('links the topic to its Wikipedia article and licence', () => {
    const data = cardStructuredData(card, 'https://wiki-decks.com', 'WikiDecks');
    expect(data.url).toBe('https://wiki-decks.com/card/clx0abc123def456ghi789jk');
    expect(data.about).toEqual({
      '@type': 'Thing',
      name: 'Ada Lovelace',
      sameAs: 'https://en.wikipedia.org/wiki/Ada_Lovelace',
    });
    expect(data.isBasedOn?.license).toBe(WIKIPEDIA_TEXT_LICENSE);
  });

  it('leaves out the article when the card has no Wikipedia link', () => {
    const data = cardStructuredData({ ...card, pageUrl: '' }, 'https://x.test', 'WikiDecks');
    expect(data).not.toHaveProperty('isBasedOn');
    expect(data.about).not.toHaveProperty('sameAs');
  });

  it('escapes < so a title cannot end the script tag', () => {
    expect(jsonLdScript({ name: '</script><b>' })).toBe('{"name":"\\u003c/script>\\u003cb>"}');
  });
});

describe('siteStructuredData', () => {
  it('names the site at its own address', () => {
    const [site, organization] = siteStructuredData('https://wiki-decks.com', 'WikiDecks')[
      '@graph'
    ];
    expect(site).toMatchObject({ name: 'WikiDecks', url: 'https://wiki-decks.com/' });
    expect(organization).toMatchObject({ logo: 'https://wiki-decks.com/icons/icon-512.png' });
  });
});
