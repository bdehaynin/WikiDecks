/**
 * lib/sensitivity.test.ts
 * ---------------------------------------------------------------------------
 * Unit tests for sensitive-topic detection: explicit adult/graphic signals
 * flag, mainstream catalogue topics (including clinical anatomy) never do.
 */

import { describe, expect, it } from 'vitest';

import { isSensitiveArticle, showsUndressedMinor } from './sensitivity';

describe('isSensitiveArticle', () => {
  it('flags explicit adult signals in any metadata field', () => {
    expect(isSensitiveArticle({ wikiTitle: 'Pornography' })).toBe(true);
    expect(
      isSensitiveArticle({ wikiTitle: 'Blue Movie', description: 'American erotic drama film' }),
    ).toBe(true);
    expect(
      isSensitiveArticle({
        wikiTitle: 'Muse',
        categories: ['Depictions of nudity in art', 'Paintings'],
      }),
    ).toBe(true);
  });

  it('flags graphic signals', () => {
    expect(
      isSensitiveArticle({ wikiTitle: 'Grand Guignol', description: 'Theatre of gore and horror' }),
    ).toBe(true);
    expect(isSensitiveArticle({ wikiTitle: 'Catacombs', categories: ['Corpses'] })).toBe(true);
  });

  it('matches case-insensitively', () => {
    expect(isSensitiveArticle({ wikiTitle: 'EROTIC thriller' })).toBe(true);
  });

  it('leaves the mainstream catalogue (and clinical anatomy) unflagged', () => {
    for (const title of [
      'Mona Lisa',
      'Heart',
      'Brain',
      'DNA',
      'Evolution',
      'Breast cancer awareness',
      'The Great Wave off Kanagawa',
      'Marilyn Monroe',
      'Titanic',
      'Anatomy',
    ]) {
      expect(isSensitiveArticle({ wikiTitle: title })).toBe(false);
    }
    expect(
      isSensitiveArticle({
        wikiTitle: 'Heart',
        description: 'Muscular organ pumping blood',
        categories: ['Cardiology', 'Organs'],
      }),
    ).toBe(false);
  });

  it('tolerates missing metadata', () => {
    expect(isSensitiveArticle({ wikiTitle: 'Mars' })).toBe(false);
    expect(isSensitiveArticle({ wikiTitle: 'Mars', description: null, categories: null })).toBe(
      false,
    );
  });

  it('does not flag innocent words containing a signal', () => {
    expect(isSensitiveArticle({ wikiTitle: 'Rapeseed' })).toBe(false);
    expect(
      isSensitiveArticle({
        wikiTitle: 'Rapeseed oil',
        description: 'Vegetable oil pressed from rapeseed.',
        categories: ['Crops'],
      }),
    ).toBe(false);
  });

  it('exempts benign technical phrases without blinding the other fields', () => {
    expect(isSensitiveArticle({ wikiTitle: 'Execution unit' })).toBe(false);
    expect(
      isSensitiveArticle({
        wikiTitle: 'Out-of-order execution',
        categories: ['Microprocessors'],
      }),
    ).toBe(false);
    expect(
      isSensitiveArticle({
        wikiTitle: 'Speculative execution',
        description: 'An optimization technique.',
      }),
    ).toBe(false);
    // An excluded title does not excuse a flagged category on the same card.
    expect(
      isSensitiveArticle({ wikiTitle: 'Execution unit', categories: ['Torture devices'] }),
    ).toBe(true);
  });

  it('still flags genuine execution content', () => {
    expect(isSensitiveArticle({ wikiTitle: 'Execution of Charles I' })).toBe(true);
    expect(isSensitiveArticle({ wikiTitle: 'Capital', categories: ['Executions'] })).toBe(true);
  });

  it('flags sensitive image file categories even when the article is clean', () => {
    expect(
      isSensitiveArticle({
        wikiTitle: 'Bust of Cleopatra',
        description: 'Marble bust in a Berlin museum.',
        categories: ['Hellenistic sculpture'],
        fileCategories: ['Nude art', 'Marble busts'],
      }),
    ).toBe(true);
  });

  it('leaves benign image file categories unflagged', () => {
    expect(
      isSensitiveArticle({
        wikiTitle: 'Bust of Cleopatra',
        description: 'Marble bust in a Berlin museum.',
        categories: ['Hellenistic sculpture'],
        fileCategories: ['Busts in the Altes Museum Berlin', 'Self-published work'],
      }),
    ).toBe(false);
  });

  it('tolerates missing file categories (article-only verdict)', () => {
    expect(isSensitiveArticle({ wikiTitle: 'Mars', fileCategories: null })).toBe(false);
    expect(isSensitiveArticle({ wikiTitle: 'Pornography', fileCategories: undefined })).toBe(true);
  });

  it('flags an adult lead even when the title is clean', () => {
    expect(
      isSensitiveArticle({ wikiTitle: 'Blue Movie', extract: 'It is a pornographic film.' }),
    ).toBe(true);
  });

  it('leaves cards clear when violence is only mentioned', () => {
    for (const card of [
      {
        wikiTitle: 'Joan of Arc',
        categories: ['15th-century executions', 'People executed by burning'],
        extract: 'Her execution made her a martyr.',
      },
      {
        wikiTitle: '2000 United States presidential election',
        description: 'Election between George W. Bush and Al Gore',
        categories: ['Al Gore'],
      },
      { wikiTitle: 'Fried noodles', extract: 'Known as mie goreng.' },
      { wikiTitle: 'List of African films of 2014', extract: 'Lists all non-pornographic films.' },
      { wikiTitle: 'René Moncada', extract: 'A target of anti-pornographic groups.' },
      { wikiTitle: 'To Kill a Mockingbird (film)', categories: ['Films about rape'] },
      { wikiTitle: 'East of Eden (novel)', categories: ['Fiction about incest'] },
      { wikiTitle: 'To Serve Man', description: 'Album by Cattle Decapitation' },
      { wikiTitle: 'LGBTQ rights in Japan', description: 'Same-sex sexual activity is legal' },
      { wikiTitle: 'Salem witch trials', extract: 'Several people died under torture.' },
    ]) {
      expect(isSensitiveArticle(card), card.wikiTitle).toBe(false);
    }
  });

  it('still flags the graphic subject itself and a graphic picture', () => {
    expect(isSensitiveArticle({ wikiTitle: 'Rat torture' })).toBe(true);
    expect(
      isSensitiveArticle({ wikiTitle: 'Upright jerker', categories: ['Execution methods'] }),
    ).toBe(true);
    expect(isSensitiveArticle({ wikiTitle: 'Tollund', description: 'A decaying corpse' })).toBe(
      true,
    );
    expect(isSensitiveArticle({ wikiTitle: 'Tollund', fileCategories: ['Corpses of men'] })).toBe(
      true,
    );
  });

  it('leaves a benign lead unflagged', () => {
    expect(
      isSensitiveArticle({
        wikiTitle: 'Museum of Mourning',
        description: 'Museum of funeral customs.',
        categories: ['Museums'],
        extract: 'The gallery documents nineteenth-century memorial traditions.',
      }),
    ).toBe(false);
  });

  it('tolerates a missing lead (article-only verdict)', () => {
    expect(isSensitiveArticle({ wikiTitle: 'Mars', extract: null })).toBe(false);
    expect(isSensitiveArticle({ wikiTitle: 'Pornography', extract: undefined })).toBe(true);
  });
});

describe('explicit and gruesome pictures of neutral articles', () => {
  const withPicture = (fileCategories: string[]) =>
    isSensitiveArticle({ wikiTitle: 'Neutral topic', fileCategories });

  it.each([
    'Erect human penis at pre-ejaculation',
    'Male people performing cunnilingus in art',
    'Close-up photographs of human penises',
    'Nude standing women',
    'Strap-on dildo',
    'Black and white photographs of nude women',
    'Partially nude women',
    'BDSM humiliation',
    "Fordyce's spots on human penis",
    'Lynching postcards',
    'Killing in Nanjing Massacre',
    'Lynchings in California',
    'Katyń mass graves',
    'Female human anuses',
    'Female anogenital area',
    'Human glans penis',
    'Close-up photographs of bare female human buttocks',
    "Close-up photographs of topless women's breasts",
    'Black and white photographs of ethnographic nude women',
  ])('blurs %s', (category) => expect(withPicture([category])).toBe(true));

  it.each([
    'Flaccid human penis in art',
    'Nude women in art',
    'Drawings of nude standing women',
    'Topless male musicians',
    'Nude women of Naples in art',
    'Cannibal Corpse - European Tour 2024',
    'Male condoms',
    'Death penalty maps',
    'David Lynch',
    'Prostitution maps',
    'Nude males in ancient Greek sculpture',
    'Partially nude men smiling',
    'Nude female babies',
    'Nude beach signs in France',
    'Topless male swimmers',
    'Anatomy of human scrotum',
  ])('leaves %s clear', (category) => expect(withPicture([category])).toBe(false));

  it('leaves a painting clear even when one of its categories only says "nude"', () => {
    expect(withPicture(['Nude boys by Henry Scott Tuke', 'Paintings by Henry Scott Tuke'])).toBe(
      false,
    );
    expect(withPicture(['Nude boys by Henry Scott Tuke'])).toBe(true);
  });
});

describe('the name of the picture file', () => {
  const named = (fileName: string, wikiTitle = 'Some article', fileCategories: string[] = []) =>
    isSensitiveArticle({ wikiTitle, fileName, fileCategories });

  it.each([
    'Closeup of female breast.jpg',
    'Weibliche_brust_en.jpg',
    'A Erect human penis.JPG',
    'Corona of glans penis closeup.jpg',
    'Comparing biological vagina (left) with vagina.png',
    'Boys swimming nude in Regents canal during a heatwave in 1911.jpg',
    'Topless woman at the 2008 Oregon Country Fair.jpg',
  ])('blurs %s', (fileName) => expect(named(fileName)).toBe(true));

  it.each([
    'The Naked Gun Poster.jpg',
    'Naked Raygun - Jettison.jpg',
    'Naked mole rat.jpg',
    'Structure of the human penis.svg',
    'Drawing of female vulva.png',
    'Yokohama Chinese Medicine Deer Penis.jpg',
    'Vagina Museum Logo.png',
    'Ye Olde Naked Man Cafe.jpg',
  ])('leaves %s clear', (fileName) => expect(named(fileName)).toBe(false));

  it('leaves a work clear when the file only repeats its title', () => {
    expect(named('Live nude girls.jpg', 'Live Nude Girls')).toBe(false);
    expect(named('Naked woman on a street.jpg', 'Live Nude Girls')).toBe(true);
  });

  it('leaves a painting clear', () => {
    expect(named('Two nude women.jpg', 'Some painter', ['Paintings by Some Painter'])).toBe(false);
  });
});

describe('pictures that name the body without showing it', () => {
  const filed = (...fileCategories: string[]) =>
    isSensitiveArticle({ wikiTitle: 'Some article', fileCategories });

  it.each([
    ['Topless women', 'Mammography'],
    ["Close-up photographs of topless women's breasts", 'Breast pumps'],
    ['Human vaginas', 'Text logos', 'Logos of museums'],
    ['Vulva drawings'],
    ['Drawings of men by Leonardo da Vinci', 'Erect human penis in art'],
    ['BDSM aftercare'],
    ['Lynchings in the United States', 'Title pages'],
    ['Nude boys by Henry Scott Tuke', 'Artworks digital representation of 2D work'],
  ])('leaves %s clear', (...categories) => expect(filed(...categories)).toBe(false));

  it.each([
    ['Topless women', 'Beaches of Spain'],
    ['Drawings of fellatio'],
    ['Black and white photographs of nude women', 'Artworks digital representation of 2D work'],
    ['Black and white photographs of topless adolescent girls'],
  ])('blurs %s', (...categories) => expect(filed(...categories)).toBe(true));
});

describe('photos of undressed minors', () => {
  it.each([
    'Black and white photographs of nude adolescent girls',
    'Topless girls',
    'Nude boys on beaches',
    'Child nudity',
  ])('withholds a photo filed under %s', (category) =>
    expect(showsUndressedMinor([category])).toBe(true),
  );

  it('leaves paintings, newborns and adults to the blur', () => {
    expect(showsUndressedMinor(['Paintings of nude boys'])).toBe(false);
    expect(showsUndressedMinor(['Nude female babies'])).toBe(false);
    expect(showsUndressedMinor(['Nude standing women', 'Women of France'])).toBe(false);
    expect(showsUndressedMinor(['Girls of Japan'])).toBe(false);
    expect(showsUndressedMinor(['Topless boys', 'Partially nude boys'])).toBe(false);
    expect(showsUndressedMinor(null)).toBe(false);
  });
});

describe('cards that only mention an adult or graphic subject', () => {
  it('reads what the subject is, not every name in the opening paragraphs', () => {
    const extract =
      'Carl Newman is a Canadian musician. He fronts the band The New Pornographers and sings.';
    expect(isSensitiveArticle({ wikiTitle: 'A. C. Newman', extract })).toBe(false);
    expect(
      isSensitiveArticle({
        wikiTitle: 'Someone',
        extract: 'Someone (born 1970) is a pornographic film actor. He lives in Ohio.',
      }),
    ).toBe(true);
  });

  it('does not take the Japanese script for hentai', () => {
    expect(isSensitiveArticle({ wikiTitle: 'Hentaigana' })).toBe(false);
    expect(isSensitiveArticle({ wikiTitle: 'Hentai' })).toBe(true);
  });

  it.each([
    'Films about pornography',
    'Anti-pornography activists',
    'Anti–child pornography organizations',
    'American people convicted of child pornography offenses',
    'Television episodes about pedophilia',
    'Nudity in television',
    'American erotica writers',
  ])('stays clear in "%s"', (category) => {
    expect(isSensitiveArticle({ wikiTitle: 'Someone', categories: [category] })).toBe(false);
  });

  it.each(['1975 pornographic films', 'Erotic photography', '1990s Playboy Playmates'])(
    'still blurs in "%s"',
    (category) => {
      expect(isSensitiveArticle({ wikiTitle: 'Someone', categories: [category] })).toBe(true);
    },
  );

  it('leaves songs, committees and laws clear, but not gory covers', () => {
    const card = (wikiTitle: string, category: string) =>
      isSensitiveArticle({ wikiTitle, categories: [category] });
    expect(card('Chalk Dust Torture', '1992 singles, Phish songs')).toBe(false);
    expect(card('Committee Against Torture', 'United Nations organizations')).toBe(false);
    expect(card('Tomb of the Mutilated', 'Cannibal Corpse albums')).toBe(true);
    expect(card('Torture chamber', 'Rooms')).toBe(true);
  });

  it('tells a corpse from an object that holds one', () => {
    const card = (description: string) => isSensitiveArticle({ wikiTitle: 'X', description });
    expect(card('Funerary box for corpses')).toBe(false);
    expect(card('Cloth in which a corpse is wrapped for burial')).toBe(false);
    expect(card('Mummified corpse from the Atacama Desert, Chile')).toBe(true);
    expect(card('Grave containing a number of human corpses')).toBe(true);
  });
});

describe('what a graphic picture shows', () => {
  const picture = (fileCategories: string[], fileName?: string) =>
    isSensitiveArticle({ wikiTitle: 'Someone', fileCategories, fileName });

  it('leaves portraits, old prints and bands clear', () => {
    expect(picture(['21st-century executions of American people'])).toBe(false);
    expect(picture(['Execution by burning in woodcuts', 'Executions in England'])).toBe(false);
    expect(picture(['Executions in art', 'Executions in the United States'])).toBe(false);
    expect(picture(['Fine Young Cannibals'])).toBe(false);
    expect(picture(['Erotic graffiti', 'Berlin Wall'])).toBe(false);
  });

  it('blurs photos of the dead, also when only the file name tells', () => {
    expect(picture(['Black and white photographs of corpses of men'])).toBe(true);
    expect(picture(['PD US'], 'Corpse of George Hughes, Sherman Texas.jpg')).toBe(true);
    expect(picture(['PD US'], 'Poster of The Execution of Someone.jpg')).toBe(false);
  });

  it('always blurs a picture no new card may show', () => {
    expect(picture(['Album covers'], 'Virgin_Killer.jpg')).toBe(true);
    expect(picture(['SVG drawings'], 'Lolicon Sample.png')).toBe(true);
  });

  it('blurs gory covers and soft-porn films', () => {
    expect(
      isSensitiveArticle({
        wikiTitle: 'Violence Unimagined',
        description: '2021 studio album by Cannibal Corpse',
      }),
    ).toBe(true);
    expect(isSensitiveArticle({ wikiTitle: 'X', categories: ['1980s pink films'] })).toBe(true);
  });
});

describe('the picture decides when the words only mention the subject', () => {
  const card = (input: Partial<Parameters<typeof isSensitiveArticle>[0]>) =>
    isSensitiveArticle({ wikiTitle: 'Someone', ...input });

  it('clears maps, logos and portraits of adult subjects', () => {
    const categories = ['Rape by country'];
    expect(
      card({ wikiTitle: 'Rape in India', categories, fileCategories: ['Maps of India'] }),
    ).toBe(false);
    expect(
      card({ description: 'Laws criminalising certain sexual acts', fileCategories: ['SVG maps'] }),
    ).toBe(false);
    expect(
      card({ categories: ['1971 births', 'Pornography in Texas'], description: 'American judge' }),
    ).toBe(false);
    expect(
      card({ categories: ['American pornographic film studios'], fileName: 'Aylo logo.svg' }),
    ).toBe(false);
  });

  it('keeps the subjects that are adult themselves', () => {
    const portrait = ['Portraits of women'];
    expect(
      card({
        categories: ['Living people'],
        description: 'American pornographic actress',
        fileCategories: portrait,
      }),
    ).toBe(true);
    expect(card({ wikiTitle: 'Erotic massage', fileCategories: ['SVG maps'] })).toBe(true);
    expect(card({ categories: ['Sexual acts'], fileCategories: ['Nude women', 'Icons'] })).toBe(
      true,
    );
  });

  it('clears the posters of mainstream films, not of explicit ones', () => {
    const film = (...categories: string[]) => card({ categories, description: 'Film' });
    expect(film('1992 films', 'American erotic thriller films')).toBe(false);
    expect(film('2013 films', 'French erotic drama films')).toBe(false);
    expect(film('1973 films', 'Italian erotic comedy films')).toBe(true);
    expect(film('2004 films', 'American pornographic films')).toBe(true);
    expect(film('2003 films', 'Miramax films', 'American splatter films')).toBe(false);
    expect(film('2006 films', 'American splatter films')).toBe(true);
    // The categories of a local poster say nothing of what it shows.
    expect(
      card({
        categories: ['2006 films', 'American splatter films'],
        fileCategories: ['All non-free media', 'American film posters'],
      }),
    ).toBe(true);
  });

  it('tells the tomb and the mug shot from the execution', () => {
    const picture = (...fileCategories: string[]) => card({ fileCategories });
    expect(picture('Executions in the United States', 'Mug shots of people')).toBe(false);
    expect(picture('Executions by shooting in the Cuban Revolution', 'Firing squad')).toBe(true);
    expect(picture('Portraits of outlaws', 'Black and white photographs of corpses')).toBe(true);
    expect(picture('Exit gore signs in Cyprus')).toBe(false);
  });

  it('blurs surgery photos and explicit covers nothing else gives away', () => {
    expect(card({ fileCategories: ['Women with breast implants'] })).toBe(true);
    expect(card({ fileCategories: ['Female toplessness in France'] })).toBe(true);
    expect(card({ fileName: 'TwoVCover.jpg' })).toBe(true);
    expect(card({ fileName: 'Japanese soldiers mutilating bodies at Port Arthur.jpg' })).toBe(true);
  });

  it('reads a drawn file as a drawing, never as a photo', () => {
    const diagram = { wikiTitle: 'Vulvectomy', description: 'Partial removal of the vulva' };
    expect(isSensitiveArticle({ ...diagram, fileName: 'Diagram of a vulvectomy.svg' })).toBe(false);
    expect(
      isSensitiveArticle({
        wikiTitle: 'Poison',
        description: 'Substance that causes harm to organs',
        categories: ['Execution methods', 'Poisons'],
        fileName: 'GHS-pictogram-skull.svg',
      }),
    ).toBe(false);
    // The drawing of an act is still one.
    expect(
      isSensitiveArticle({
        wikiTitle: 'Autofellatio',
        description: "Oral stimulation of one's own penis",
        fileName: 'Autofel.svg',
        fileCategories: ['Drawings of autofellatio'],
      }),
    ).toBe(true);
  });

  it('tells a mass grave from the memorial or the headline that recalls it', () => {
    const picture = (fileName: string, ...fileCategories: string[]) =>
      isSensitiveArticle({ wikiTitle: 'A war', fileName, fileCategories });
    expect(picture('Mass grave in Chechnya.jpg', 'Mass graves in Chechnya')).toBe(true);
    expect(
      picture('Mass grave in Yelnya.jpg', 'Mass graves in Smolensk Oblast', 'Memorials in Yelnya'),
    ).toBe(false);
    expect(picture('Slocum Massacre headline.jpg', 'Lynchings in Texas')).toBe(false);
    expect(picture('Paraguayan corpses in the battlefield.jpg', 'Army of Paraguay')).toBe(true);
    expect(picture('Amorphophallus titanum (corpse flower).jpg', 'Amorphophallus')).toBe(false);
  });

  it('clears the lists of Playboy Playmates and actresses shown in a plain portrait', () => {
    expect(
      isSensitiveArticle({
        wikiTitle: 'List of Playboy Playmates of 1981',
        description: 'The following is a list of Playboy Playmates of 1981',
        categories: ['Playboy Playmates by year'],
        fileName: 'Shannon Tweed 2007.jpg',
        fileCategories: ['Shannon Tweed'],
      }),
    ).toBe(false);
  });
});
