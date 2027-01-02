/** Shared artwork rules for article imports and repair/audit tools. */
const UI_IMAGE_PATTERNS = [
  /^(?:oojs(?:[ _-]ui)?|ooui)[ _-]/i,
  /^nuvola[ _-]/i,
  /^crystal[ _-](?:clear|project|128|64|48|32|16)(?:[ _.-]|$)/i,
  /^ambox(?:[ _.-]|$)/i,
  /^(?:edit[ _-](?:clear|pencil)|(?:blue[ _-])?pencil)(?:[ _.-]|$)/i,
  /^(?:(?:red[ _-])?question[ _-]mark|question[ _-]?book)(?:[ _-](?:new|icon|red|black|grey|gray|blue|white))?\.(?:svg|png|gif)$/i,
  /^(?:disambig(?:uation)?|stub[ _-]icon|medal[ _-]blank|blank[ _-]medal)(?:[ _.-]|$)/i,
  /^(?:information[ _-]icon|commons[ _-]logo|wikimedia[ _-]logo|wikipedia[ _-]logo|wikispecies[ _-]logo|wikidata[ _-]logo)(?:[ _.-]|$)/i,
  /^symbol[ _-](?:support|oppose|neutral|question|delete|keep|comment|vote)(?:[ _.-]|$)/i,
  /^(?:ambox|imbox|ombox|fmbox|tmbox|cmbox|editicon|stubicon)(?:[ _.-]|$)/i,
  // Table marks: empty spacers, cards, arrows, ticks, injuries, padlocks and medal dots.
  /^(?:hd[ _-])?(?:transparent[ _-]?(?:placeholder|picture)?|placeholder|blank|spacer|county[ _-]blank)\.(?:svg|png|gif)$/i,
  /^(?:(?:double[ _-])?(?:red|yellow)|yellow[ _-]red)[ _-]cards?\.(?:svg|png|gif)$/i,
  /^(?:\d?(?:up|down|left|right)[ _-]?arrow|(?:green|red|blue|yellow|black|gr[ae]y)[ _-]arrow|arrow[ _-](?:green|red|blue|yellow|black|gr[ae]y)|greenbutton)(?:[ _-](?:up|down|left|right|green|red|blue|darker|rightarrow|\d+))*\.(?:svg|png|gif)$/i,
  /^(?:blue|orange|red|black|green)[ _-]x\.svg$/i,
  /^(?:(?:yes|x|green|red|b)[ _-](?:check|mark|tick)|check[ _-][\w-]+|\d*tick)\.(?:svg|png|gif)$/i,
  /^(?:injury[ _-]icon(?:[ _-]\d)?|tv-icon-\d|icon[ _-]tools|soccerball(?:[ _-]shade)?|soccer[ _-]field[ _-]transparant|fireicon|bullseye\d?)\.(?:svg|png|gif)$/i,
  /^(?:button(?:blue|black|red|green|yellow)|disc[ _-]plain[ _-]\w+|solid[ _-](?:blue|red|green|yellow|black|white|orange|gr[ae]y)|home and visitor team legend)\.(?:svg|png|gif)$/i,
  /^(?:action[ _-]lock[ _-]|lock-(?:gr[ae]y|red|green|blue|yellow))/i,
  /^(?:gold|silver|bronze)[ _-]medal(?:[ _-](?:blank|icon|with cup|with_cup|world centered-2|world_centered-2|\(\w+\)))?\.svg$/i,
  /^(?:flag[ _-]of[ _-]none|\d+flag\(plain\)w|legislation\.gov\.uk[ _-]external|(?:wikisource|wiktionary|wikiquote|wikivoyage)-logo)\.(?:svg|png|gif)$/i,
];

/**
 * Pictures of undressed or sexualised minors, which no card may show, blurred or not. Pictures
 * whose Commons categories say so are caught by `showsUndressedMinor`; these are not.
 */
const WITHHELD_PICTURES = new Set([
  'virgin killer.jpg',
  'blindfaithblindfaith.jpg',
  'immediate family.jpg',
  'child prostitute - berlin police archives.jpg',
  'adolescent period average girl 4 to 16 yo.jpg',
  'precocious thelarche.jpg',
  'female breasts five tanner stages.jpg',
  'bundu girls whitened.jpg',
  'radiant identities.jpg',
  'maladolescenza poster.jpg',
  'zeig mal 2nd edition.jpg',
  'lolicon sample.png',
  'super forbidden love drawings 09 crop.png',
  'franz von bayros 012.jpg',
  'gloeden, wilhelm von (1856-1931) - n. 2417 - domenico lo giudice.jpg',
  'the age of innocence book.jpg',
  'david hamilton-twenty five years of an artist.jpg',
  'the last day of summer book.jpg',
  'coming of age (book).jpg',
  'santa fe by rie miyazawa.jpg',
  'laura1979.jpg',
  'tendres cousines.jpg',
  'martin van maele - la grande danse macabre des vifs - 04.jpg',
  'martin van maele - la grande danse macabre des vifs - 11.jpg',
  'martin van maele - thais 02.jpg',
  '3 samoan girls-1902.jpg',
  'oatman girls.jpg',
  'himba 1769a.jpg',
  'petit paul.jpeg',
  'lemon people january 1994 issue cover.jpg',
  'manga burikko december 1984 issue cover.jpg',
  'nude people at praia do abricó.jpg',
]);

/** Adult or gory pictures that neither their name nor their Commons categories give away. */
const EXPLICIT_PICTURES = new Set([
  'twovcover.jpg',
  'no love deep web artwork.png',
  'imogen and twinka at yosemite - judy dater, 1974.jpg',
  'tennisgirl thumb.jpg',
  'golden earring - moontan.jpg',
  'study naked no1906 villeneuve-164.jpg',
  'ramallah-lynch01.jpg',
  'pussyhook-drawing-bw.svg',
  '01941 opfer des nkwd im hof des geheimpolizeigefängnisses von lemberg am 06.07.1941.jpg',
  "1977 echtpaar eberhard w. en phyllis c. kronhausen toont verzameling 'erotische kunst' in palace-hotel.jpg",
  'bundesarchiv bild 101i-166-0525-12, kreta, kondomari, erschießung von zivilisten.jpg',
  'dachau execution coalyard 1945-04-29.jpg',
  'execution of shamil odamanov 2.jpg',
  'hifivictims.png',
  'hindus with massacred family members in rakhine state.jpg',
  'james copeland hanging.jpg',
  'lijken van vermoorde chinezen in een massagraf., bestanddeelnr 11763.jpg',
  'lynne weedon 1975 crime scene.jpg',
  'meje7.jpg',
  'naked blood.jpg',
  'old penis pump p.718.jpg',
  'pottery cottage murders hughes crime scene january 14 1977a.jpg',
  'tullemassacre.jpg',
  'va000323 dak son massacre.jpg',
  'victim a newton county.jpg',
  'victims of soviet nkvd in tartu, estonia, 1941 - 001.jpg',
  'victims of the vumba massacre, 1978.jpg',
  'shirtless man whipping two nude women crawling.jpg',
  '1928 cixi corpse dingdongling.jpg',
  'al-fashir childrens hospital bodies.png',
  'beating corpse with a chair, 6 october 1976.jpg',
  'clifford orji with a corpse and skulls after arrest, 1999.jpg',
  'ron haviv - massacre in bijeljina.jpg',
  'mass grave from the dasht-e-leili massacre.jpg',
  'pogrom-victims-kiev(1919).jpg',
  'lynching of the ruggle brothers.jpg',
  'navajo frank lynching - deming, new mexico, 1882 (cropped).png',
  'nsala of wala in the nsongo district.jpg',
  'the last jew in vinnitsa, 1941.jpg',
  'einsatzgruppen murder jews in ivanhorod, ukraine, 1942.jpg',
  'auschwitz resistance 280.jpg',
  "timothy h. o'sullivan (american - a harvest of death - google art project.jpg",
  'pennsylvania, gettysburg. the home of a rebel sharpshooter - nara - 533315.jpg',
  'final embrace.jpg',
  'the picture of the last man to die.jpg',
  'the boy standing by the crematory (horizontally flipped).jpg',
  'africa addio (1966) - zanzibar revolution 9.png',
  'penis landscape.jpg',
  "le violon d'ingres.png",
  'amina tyler.jpg',
  'spencertunick1.png',
  '1848 lam aua hypertrophy.jpg',
  'izbica massacre.jpg',
  'imframammary fold.jpg',
  "yo mama's last supper.jpg",
  'ior bock, naked.jpg',
  'pompeya erótica6.jpg',
]);

export function isKnownExplicitPicture(fileName: string): boolean {
  return EXPLICIT_PICTURES.has(fileName.replace(/_/g, ' ').toLowerCase());
}

export function isWithheldPicture(fileName: string): boolean {
  return WITHHELD_PICTURES.has(fileName.replace(/_/g, ' ').toLowerCase());
}

/** Recover the original filename from a File: title or Wikimedia thumbnail URL. */
export function articleImageFileName(value: string): string | null {
  let name = value;
  if (/^https?:\/\//i.test(value)) {
    try {
      const segments = new URL(value).pathname.split('/');
      const thumb = segments.indexOf('thumb');
      name = (thumb >= 0 ? segments[thumb + 3] : segments.at(-1)) ?? '';
    } catch {
      return null;
    }
  }
  try {
    name = decodeURIComponent(name);
  } catch {
    return null;
  }
  return (
    name
      .replace(/^File:/i, '')
      .replace(/_/g, ' ')
      .trim() || null
  );
}

/** An icon Wikipedia uses in tables and notices, or an empty spacer: never what a card is about. */
export function isInterfaceGraphic(value: string): boolean {
  const name = articleImageFileName(value);
  return name !== null && UI_IMAGE_PATTERNS.some((pattern) => pattern.test(name));
}

/** Allow real image formats, including SVG diagrams, but exclude maintenance graphics. */
export function isArticleImage(value: string): boolean {
  const name = articleImageFileName(value);
  return Boolean(
    name &&
    /\.(?:jpe?g|png|webp|gif|svg|avif|tiff?)$/i.test(name) &&
    !isWithheldPicture(name) &&
    !UI_IMAGE_PATTERNS.some((pattern) => pattern.test(name)),
  );
}

/** Prefer illustrations/photos over location maps and flags; keep stable order within a tier. */
export function articleImagePriority(value: string): number {
  const name = articleImageFileName(value) ?? '';
  if (/(?:^|[ -])(?:flag|coat of arms)(?:[ .-]|$)/i.test(name)) return 2;
  // Decorations of results tables: county and jockey colours, cycling jerseys, ensigns, badges.
  if (
    /^(?:flagge|colou?rs of|jersey|owner|lang status|youtube)[ _.-]/i.test(name) ||
    /(?:^|[ -])(?:ensign|colou?rs|silhouette)(?:[ .-]|$)/i.test(name)
  )
    return 2;
  if (/(?:^|[ -])(?:signature|autograph|firma)(?:[ .-]|$)/i.test(name)) return 2;
  if (/(?:^|[ -])(?:map|locator|location|orthographic|pictogram|icon)(?:[ .-]|$)/i.test(name))
    return 1;
  return 0;
}

/**
 * Where each listed file first stands in the article's own source, in reading order; files
 * the source does not name are left out. `prop=images` lists them alphabetically and includes
 * transcluded stub/portal art, so its order says nothing about what the article shows first.
 */
export function articleImagesInReadingOrder(
  fileTitles: readonly string[],
  wikitext: string,
): string[] {
  const normalize = (value: string) => value.replace(/_/g, ' ').replace(/\s+/g, ' ').toLowerCase();
  const source = normalize(wikitext.replace(/<!--[\s\S]*?-->/g, '').replace(/&amp;/g, '&'));
  return [...new Set(fileTitles)]
    .map((title) => {
      const name = articleImageFileName(title);
      return { title, position: name ? source.indexOf(normalize(name)) : -1 };
    })
    .filter((file) => file.position >= 0)
    .sort((a, b) => a.position - b.position)
    .map((file) => file.title);
}
