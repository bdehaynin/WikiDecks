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
]);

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

/** Allow real image formats, including SVG diagrams, but exclude maintenance graphics. */
export function isArticleImage(value: string): boolean {
  const name = articleImageFileName(value);
  return Boolean(
    name &&
    /\.(?:jpe?g|png|webp|gif|svg|avif|tiff?)$/i.test(name) &&
    !WITHHELD_PICTURES.has(name.toLowerCase()) &&
    !UI_IMAGE_PATTERNS.some((pattern) => pattern.test(name)),
  );
}

/** Prefer illustrations/photos over location maps and flags; keep stable order within a tier. */
export function articleImagePriority(value: string): number {
  const name = articleImageFileName(value) ?? '';
  if (/(?:^|[ -])(?:flag|coat of arms)(?:[ .-]|$)/i.test(name)) return 2;
  if (/(?:^|[ -])(?:map|locator|location|pictogram|icon)(?:[ .-]|$)/i.test(name)) return 1;
  return 0;
}

/** `prop=images` includes transcluded stub/portal art; require a source reference. */
export function isArticleImageReferenced(fileTitle: string, wikitext: string): boolean {
  const name = articleImageFileName(fileTitle);
  if (!name) return false;
  const normalize = (value: string) => value.replace(/_/g, ' ').replace(/\s+/g, ' ').toLowerCase();
  const source = wikitext.replace(/<!--[\s\S]*?-->/g, '').replace(/&amp;/g, '&');
  return normalize(source).includes(normalize(name));
}
