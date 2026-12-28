/** Grid payloads omit the article lead; the inspector loads one lead on demand. */
export const CARD_FACE_SELECT = {
  id: true,
  wikiTitle: true,
  displayTitle: true,
  snippet: true,
  imageUrl: true,
  customImageUrl: true,
  pageUrl: true,
  rarity: true,
  atk: true,
  def: true,
  qScore: true,
  pageviews: true,
  categories: true,
  isSensitive: true,
  firstPulledBy: { select: { id: true, username: true } },
  firstPulledAt: true,
} as const;
