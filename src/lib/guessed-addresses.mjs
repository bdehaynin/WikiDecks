/**
 * Addresses people type from the menu's words or from habit, by the page that has them: the menu
 * says "Packs" and the page is /pack, so /packs answered 404.
 */
export const GUESSED_ADDRESSES = {
  packs: '/pack',
  boosters: '/pack',
  battles: '/battle',
  achievement: '/rewards/achievements',
  quests: '/rewards',
  leaderboards: '/rewards/rankings',
  ranking: '/rewards/rankings',
  cards: '/catalog',
  sets: '/catalog/sets',
  collections: '/collection',
  wishlist: '/collection/wishlist',
  trade: '/trades',
  auction: '/auctions',
  market: '/auctions',
  guild: '/guilds',
  friend: '/friends',
  message: '/friends/messages',
  account: '/settings',
  signup: '/register',
  'sign-up': '/register',
  signin: '/login',
  'sign-in': '/login',
  terms: '/legal/terms',
  privacy: '/legal/privacy',
  // Pages that moved. Old links, notifications and bookmarks keep working, with their # and ?.
  achievements: '/rewards/achievements',
  leaderboard: '/rewards/rankings',
  messages: '/friends/messages',
  shop: '/pack',
  duels: '/battle',
};
