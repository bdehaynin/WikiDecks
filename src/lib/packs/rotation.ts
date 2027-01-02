/**
 * lib/packs/rotation.ts
 * ---------------------------------------------------------------------------
 * Weekly rotating themed boosters.
 *
 * The Standard Booster is the only permanent pack. Next to it, the shop sells
 * at most three narrow themes at a time:
 *
 *   - a new theme arrives every Monday at 00:00 UTC and stays three weeks;
 *   - the newest theme is the featured pack for its first week (higher price,
 *     Super Rare or better guaranteed, its headline card shown on the cover);
 *   - the two older themes are regular packs (Rare or better guaranteed).
 *
 * Each pack deals five cards rolled on the Standard Booster's per-card rates.
 * A narrow theme can lack a rarity, so a slot that rolls a tier the theme does
 * not have takes the nearest tier below it, or above it when there is none
 * below (`planRotatingLineup`). The guaranteed slot never drops under its floor.
 *
 * Theme membership comes from category-name patterns (PostgreSQL regular
 * expressions, matched case-insensitively against each card's categories),
 * materialised by `rebuild_rotating_theme_cards`. Everything here is pure and
 * shared by the server and the shop UI.
 */

import { rarityRank, RARITY_TIERS, type RarityTier } from '../scoring';
import { drawRarity, OFFICIAL_DROP_WEIGHTS } from './index';
import type { ThemedPack } from './themed';

/** Cards dealt per rotating pack. */
export const ROTATING_PACK_CARD_COUNT = 5;
/** Price of a regular rotating pack, in WikiCoins. */
export const ROTATING_PACK_COST = 120;
/** Price of the featured pack, in WikiCoins. */
export const FEATURED_PACK_COST = 200;
/** Floor of a regular rotating pack. */
export const ROTATING_PACK_GUARANTEE: RarityTier = 'RARE';
/** Floor of the featured pack. */
export const FEATURED_PACK_GUARANTEE: RarityTier = 'SUPER_RARE';
/** A Super Rare or better is forced once a player has opened this many packs of one theme without one. */
export const SUPER_RARE_PITY_PACKS = 20;
/**
 * A player's first pack of each theme, ever, costs this share of the price
 * (rounded up): a cheap first taste of every theme as it comes round.
 */
export function firstPackCost(cost: number): number {
  return Math.ceil(cost / 2);
}
/** One step of a theme album: own this many distinct cards of the theme to claim the coins. */
export interface ThemeAlbumMilestone {
  cards: number;
  coins: number;
  /** The last step also unlocks the theme's profile title. */
  title: boolean;
}

/**
 * Theme album: owning 10, 25 and 50 distinct cards of a theme pays coins once
 * each, and the last step unlocks a profile title. It counts every copy the
 * player owns, from any source, and stays claimable when the theme is off
 * sale, so it still means something when the theme comes back.
 */
export const THEME_ALBUM_MILESTONES: readonly ThemeAlbumMilestone[] = [
  { cards: 10, coins: 50, title: false },
  { cards: 25, coins: 150, title: false },
  { cards: 50, coins: 400, title: true },
];

const THEME_ALBUM_TITLES: Record<string, string> = {
  'ancient-rome': 'Centurion',
  dinosaurs: 'Paleontologist',
  superheroes: 'Caped Crusader',
  volcanoes: 'Volcanologist',
  'video-games': 'Pro Gamer',
  'ancient-egypt': 'Egyptologist',
  'big-cats': 'Big Cat Ranger',
  'robots-ai': 'Roboticist',
  'greek-mythology': 'Oracle',
  'olympic-games': 'Olympian',
  space: 'Astronaut',
  'cold-war-spies': 'Master Spy',
  'horror-films': 'Horror Buff',
};

/** Profile title unlocked by a theme's last album step. */
export function themeAlbumTitle(slug: string): string | null {
  return THEME_ALBUM_TITLES[slug] ?? null;
}

/** Key a claimed album step is recorded under (category_reward_claims). */
export function themeAlbumClaimKey(slug: string, cards: number): string {
  return `theme-album:${slug}:${cards}`;
}

/** Themes on sale at once. */
export const THEMES_ON_SALE = 3;

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
/**
 * Monday 2026-11-30 00:00 UTC: week 0 of the rotation. Chosen so the week of
 * 2026-12-14 sells the first three themes (Superheroes featured, then
 * Dinosaurs and Ancient Rome).
 */
export const ROTATION_EPOCH_MS = Date.UTC(2026, 10, 30);

export interface RotatingThemeDefinition {
  slug: string;
  name: string;
  blurb: string;
  /** PostgreSQL regular expression a category name must match (case-insensitive). */
  include: string;
  /** PostgreSQL regular expression that disqualifies a matching category. */
  exclude: string;
}

const MEDIA = 'albums|songs|singles|musicians|bands';
const SPORTS =
  'football|basketball|baseball|soccer|hockey|rugby|cricket|athletes|players|coaches|sports|teams|clubs';
const PEOPLE =
  'actors|actresses|directors|producers|writers|cast members|businesspeople|executives';

/** An American football team, a British spy series, activists, college teams and two bands. */
const OTHER_AVENGERS =
  'avengers (players|coaches|seasons|members)|los angeles avengers|lesbian avengers|avengers \\(band|the avengers (season|\\(tv series)|xavier x-men|uncanny x-men \\(band';
/** Football teams, a boxer, an airline, a railway and bands. */
const OTHER_GALAXIES =
  'frankfurt galaxy|galaxy f\\.c|khaosai|galaxy (airlines|angel|railway|studios)|griot|galaxie 500|the galaxy \\(magazine';

/** Wikipedia maintenance categories ("Articles containing ... text") say nothing about the subject. */
const MAINTENANCE =
  'articles (containing|with|needing|lacking)|language text|wikipedia|webarchive|cs1|pages (using|with)';

function rule(slug: string, name: string, blurb: string, include: string, exclude: string) {
  return {
    slug,
    name,
    blurb,
    include,
    exclude: exclude ? `${MAINTENANCE}|${exclude}` : MAINTENANCE,
  } satisfies RotatingThemeDefinition;
}

/**
 * The rotation, in release order: twelve themes, so each one comes back about
 * every three months. Chosen on 2026-12-20 for their size and their top cards
 * (themes with no Legendary, or with too many off-topic cards, wait until the
 * catalogue grows). The first four keep their weeks from the launch schedule
 * (Ancient Rome week 0 ... Volcanoes week 3), so the shop did not change on
 * the day the list shrank from 24 to 12.
 */
export const ROTATING_THEMES: readonly RotatingThemeDefinition[] = [
  rule(
    'ancient-rome',
    'Ancient Rome',
    'Emperors, legions and the city that ruled the Mediterranean.',
    String.raw`ancient rome|roman empire|roman republic|roman emperors|roman (consuls|generals|gods|legions|legionaries|temples|amphitheatres|roads|forts)|^gladiators$|roman gladiators|gladiatorial|about gladiators|julio-claudian`,
    `holy roman|catholic|romania|roman republic \\(1|${MEDIA}`,
  ),
  rule(
    'dinosaurs',
    'Dinosaurs',
    'Giants of the Mesozoic, from Tyrannosaurus to the first birds.',
    String.raw`dinosaur|pterosaur|tyrannosaur|sauropod|theropod|ornithischia`,
    // Any game or episode with one dinosaur in it (Tekken 3, Chrono Trigger), and a band's members.
    `dinosaur jr|dinosaur \\(band|dinosaur polo club|video games about|television episodes about|the dinosaurs members|${MEDIA}`,
  ),
  rule(
    'superheroes',
    'Superheroes',
    'Capes, powers and the villains who test them.',
    String.raw`superhero|supervillain|marvel comics|dc comics|marvel cinematic universe|dc extended universe|x-men|avengers`,
    // Villains of any film (Voldemort), and everything DC ever printed (Looney Tunes): the real
    // ones are in the Marvel and DC categories too.
    `child superheroes|comic strip superheroes|(film|television|literary|extraterrestrial|animated|animation|robot|video games?) supervillains|supervillains in video games|dc comics titles|${OTHER_AVENGERS}|${MEDIA}|${PEOPLE}|artists|editors`,
  ),
  rule(
    'volcanoes',
    'Volcanoes',
    'Eruptions, calderas and the mountains that breathe fire.',
    String.raw`volcan|eruptions|calderas|lava (domes|lakes|flows)|stratovolcano`,
    String.raw`mars|venus|(^|\W)io(\W|$)|(drug|acneiform|lichenoid|plantar|pustular|skin) eruptions|(birds|flora|fauna) of|volcano(e)?s (players|coaches)|salem-keizer|volcano (entertainment|choir|suns|school)|volcan club|supergroup|` +
      MEDIA,
  ),
  rule(
    'video-games',
    'Video Games',
    'Classics, blockbusters and the worlds players live in.',
    String.raw`(^|\W)video games(\W|$)`,
    `companies|developers|publishers|designers|people|journalists|critics|players|streamers|youtubers|esports|composers|voice actors|adapted into video games`,
  ),
  rule(
    'ancient-egypt',
    'Ancient Egypt',
    'Pharaohs, pyramids and the gods of the Nile.',
    String.raw`ancient egypt|pharaoh|egyptolog|egyptian (gods|goddesses|mythology|deities|hieroglyphs|pyramids)|pyramids in (egypt|sudan)|dynasty of egypt|ptolemaic|fictional mummies`,
    // Its inventions are everyday things: fork, air conditioning, pig iron. The Memphis Pharaohs
    // played American football; the two others are bands.
    `egyptian technology|army of the pharaohs|memphis pharaohs|pharaoh's daughter members|the pharaohs members|${MEDIA}`,
  ),
  rule(
    'big-cats',
    'Big Cats',
    'Lions, tigers, leopards and every other great feline.',
    String.raw`^(lions|tigers|leopards|cheetahs|jaguars|cougars|snow leopards|lynx)$|^felidae$|pantherinae|^panthera|big cats|individual (lions|tigers|leopards|big cats)|(lion|tiger|leopard|cheetah) conservation|fictional (lions|tigers)`,
    SPORTS,
  ),
  rule(
    'robots-ai',
    'Robots & AI',
    'Machines that move, think and talk back.',
    String.raw`(^|\W)(bio)?robot|artificial intelligence|machine learning|androids|cyborgs|chatbots|large language models`,
    // Famous people who spoke against AI, crimes it was used in, and tools of plain statistics.
    `bad robot|mr\\. robot|no more robots|ibaraki robots|ima robot|robot chicken|robot (entertainment|teddy) games|^critics of|controversies|wartime|deaths caused|vacuum cleaners|in mathematics|machine learning software|${MEDIA}|companies|people|researchers|${PEOPLE}`,
  ),
  rule(
    'greek-mythology',
    'Greek Mythology',
    'Olympian gods, heroes and the Trojan War.',
    String.raw`greek mythology|greek (gods|goddesses|deities|heroes|legendary creatures)|olympian (gods|deities)|trojan war|^argonauts$|greek mythological`,
    `${MEDIA}|video games`,
  ),
  rule(
    'olympic-games',
    'Olympic Games',
    'Champions, records and the Games that bring the world together.',
    String.raw`olympic games|summer olympics|winter olympics|olympic (gold|silver|bronze) medalists|olympic (venues|stadiums|mascots)`,
    `cultural ambassadors|torchbearers|${MEDIA}`,
  ),
  rule(
    'space',
    'Space',
    'Rockets, astronauts, black holes and the far reaches of the universe.',
    String.raw`apollo program|apollo astronauts|project gemini|project mercury|space race|moon landing|crewed missions to the moon|people who have walked on the moon|(^|\W)vostok(\W|$)|soviet space program|space stations|nasa astronauts|soviet cosmonauts|mars rovers|space telescopes|black holes|galax|quasars|nebulae|supernova|neutron stars|dark matter|physical cosmology`,
    // Stories set in space, a game studio and a town called Galax, and people who doubt the landing.
    `fiction|hitchhiker|star wars|lost galaxy|iron galaxy|galaxy records|galax, virginia|galaxiidae|conspiracy theorists|books about|smartphones|tablets|samsung|la galaxy|galaxy science fiction|guardians of the galaxy|galaxian|c-5 galaxy|${OTHER_GALAXIES}|rock star supernova|${SPORTS}|video games|films|television|companies|businesspeople|${MEDIA}`,
  ),
  rule(
    'cold-war-spies',
    'Cold War & Spies',
    'Spymasters, defectors and the standoff that split the world.',
    String.raw`cold war|espionage|(^|\W)spies|spymasters|kgb|central intelligence agency|mi6|secret intelligence service|defectors|cuban missile`,
    // Today's weapons, and heroes or songs that only mention the period.
    `post.cold war|produced by espionage|popular culture|fiction|comics|films|television|aftermath|aircraft carriers|ships|submarines|frigates|destroyers|cruisers|${MEDIA}|video games|${PEOPLE}`,
  ),
];

/**
 * Seasonal theme: Horror Films replaces the theme due on the first Monday of
 * October and stays its usual three weeks, through Halloween. The theme it
 * replaces simply skips that turn.
 */
export const SEASONAL_HORROR_THEME: RotatingThemeDefinition = rule(
  'horror-films',
  'Horror Films',
  'Slashers, haunted houses and the films that keep the lights on.',
  String.raw`horror films|horror (television|fiction)|slasher|zombie films|supernatural horror`,
  `longford slashers|${MEDIA}|${PEOPLE}`,
);

/** True when a theme released in this week is the October horror slot. */
export function isHorrorReleaseWeek(week: number): boolean {
  const start = weekStart(week);
  return start.getUTCMonth() === 9 && start.getUTCDate() <= 7;
}

const THEMES_BY_SLUG = new Map(
  [...ROTATING_THEMES, SEASONAL_HORROR_THEME].map((theme) => [theme.slug, theme]),
);

export function getRotatingThemeDefinition(slug: string): RotatingThemeDefinition | null {
  return THEMES_BY_SLUG.get(slug) ?? null;
}

/** Stable fingerprint of a theme's rules: a changed rule forces a rebuild. */
export function rotatingThemeRuleHash(theme: RotatingThemeDefinition): string {
  const text = `${theme.include}\u0000${theme.exclude}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/** Zero-based rotation week containing `now` (negative before the epoch). */
export function rotationWeek(now: Date): number {
  return Math.floor((now.getTime() - ROTATION_EPOCH_MS) / WEEK_MS);
}

/** Start of a rotation week, Monday 00:00 UTC. */
export function weekStart(week: number): Date {
  return new Date(ROTATION_EPOCH_MS + week * WEEK_MS);
}

function themeForWeek(week: number, themes: readonly RotatingThemeDefinition[]) {
  if (themes === ROTATING_THEMES && isHorrorReleaseWeek(week)) return SEASONAL_HORROR_THEME;
  const index = ((week % themes.length) + themes.length) % themes.length;
  return themes[index]!;
}

export interface RotationEntry {
  theme: RotatingThemeDefinition;
  /** True for the newest theme, in its first week. */
  featured: boolean;
  /** Monday the theme arrived. */
  startsAt: Date;
  /** Monday the theme leaves. */
  endsAt: Date;
}

/**
 * The themes on sale at `now`, newest (featured) first. The theme released in
 * week `w` stays on sale during weeks `w`, `w+1` and `w+2`.
 */
export function activeRotation(
  now: Date = new Date(),
  themes: readonly RotatingThemeDefinition[] = ROTATING_THEMES,
): RotationEntry[] {
  if (themes.length === 0) return [];
  const week = rotationWeek(now);
  const onSale = Math.min(THEMES_ON_SALE, themes.length);
  return Array.from({ length: onSale }, (_, age) => {
    const released = week - age;
    return {
      theme: themeForWeek(released, themes),
      featured: age === 0,
      startsAt: weekStart(released),
      endsAt: weekStart(released + THEMES_ON_SALE),
    };
  });
}

/** The theme arriving next Monday. */
export function nextRotatingTheme(
  now: Date = new Date(),
  themes: readonly RotatingThemeDefinition[] = ROTATING_THEMES,
): RotationEntry | null {
  if (themes.length === 0) return null;
  const week = rotationWeek(now) + 1;
  return {
    theme: themeForWeek(week, themes),
    featured: true,
    startsAt: weekStart(week),
    endsAt: weekStart(week + THEMES_ON_SALE),
  };
}

/** The shop's view of a rotation entry, in the shape the themed panels already use. */
export function toThemedPack(entry: RotationEntry): ThemedPack {
  return {
    slug: entry.theme.slug,
    name: entry.theme.name,
    blurb: entry.theme.blurb,
    categories: [],
    cost: entry.featured ? FEATURED_PACK_COST : ROTATING_PACK_COST,
    cardCount: ROTATING_PACK_CARD_COUNT,
    kind: 'rotating',
    guarantee: entry.featured ? FEATURED_PACK_GUARANTEE : ROTATING_PACK_GUARANTEE,
    featured: entry.featured,
    endsAt: entry.endsAt.toISOString(),
  };
}

/** The rotating packs on sale now, featured first. */
export function rotatingPacksOnSale(now: Date = new Date()): ThemedPack[] {
  return activeRotation(now).map(toThemedPack);
}

/** The rotating pack on sale now under this slug, if any. */
export function getRotatingPackOnSale(slug: string, now: Date = new Date()): ThemedPack | null {
  return rotatingPacksOnSale(now).find((pack) => pack.slug === slug) ?? null;
}

export type TierCounts = Partial<Record<RarityTier, number>>;

/** Per-card weights restricted to `floor` and better. */
function weightsFrom(floor: RarityTier): Record<RarityTier, number> {
  const minimum = rarityRank(floor);
  return Object.fromEntries(
    RARITY_TIERS.map((tier) => [
      tier,
      rarityRank(tier) >= minimum ? OFFICIAL_DROP_WEIGHTS[tier] : 0,
    ]),
  ) as Record<RarityTier, number>;
}

/**
 * The tier a slot actually takes: the rolled tier if the theme has a card
 * left there, otherwise the nearest tier below (never under `floor`), then
 * the nearest above. Null when nothing at or above `floor` is left.
 */
export function resolveTier(
  rolled: RarityTier,
  floor: RarityTier,
  remaining: TierCounts,
): RarityTier | null {
  const start = rarityRank(rolled);
  const minimum = rarityRank(floor);
  const order: RarityTier[] = [];
  for (let rank = start; rank >= minimum; rank -= 1) order.push(RARITY_TIERS[rank]!);
  for (let rank = Math.max(start, minimum) + 1; rank < RARITY_TIERS.length; rank += 1) {
    order.push(RARITY_TIERS[rank]!);
  }
  if (start < minimum) order.unshift(RARITY_TIERS[minimum]!);
  return order.find((tier) => (remaining[tier] ?? 0) > 0) ?? null;
}

export interface LineupPlan {
  /** One tier per slot, in roll order (the reveal sorts later). */
  tiers: RarityTier[];
  /** True when the Super Rare safety net upgraded the pack. */
  pityApplied: boolean;
}

/**
 * Roll a rotating pack's rarities against what the theme actually holds.
 *
 * 1. Every slot rolls on the Standard Booster rates.
 * 2. If no slot reached `guarantee`, one slot re-rolls among the tiers at or
 *    above it (same relative rates).
 * 3. With `pity`, if no slot reached Super Rare, the best slot re-rolls among
 *    Super Rare and better.
 * 4. Rarest slots first, each takes the nearest tier the theme still has (see
 *    `resolveTier`); a slot that was raised by steps 2-3 keeps its floor.
 *
 * Returns null when the theme cannot fill the pack with distinct cards.
 */
export function planRotatingLineup(input: {
  counts: TierCounts;
  cardCount?: number;
  guarantee: RarityTier;
  pity?: boolean;
  random: () => number;
}): LineupPlan | null {
  const cardCount = input.cardCount ?? ROTATING_PACK_CARD_COUNT;
  const rolled = Array.from({ length: cardCount }, () =>
    drawRarity(OFFICIAL_DROP_WEIGHTS, input.random),
  );
  const floors: RarityTier[] = rolled.map(() => 'COMMON');

  const best = () =>
    rolled.reduce(
      (top, tier, index) => (rarityRank(tier) > rarityRank(rolled[top]!) ? index : top),
      0,
    );

  if (cardCount > 0 && !rolled.some((tier) => rarityRank(tier) >= rarityRank(input.guarantee))) {
    const slot = Math.min(Math.floor(input.random() * cardCount), cardCount - 1);
    rolled[slot] = drawRarity(weightsFrom(input.guarantee), input.random);
    floors[slot] = input.guarantee;
  } else if (cardCount > 0) {
    const slot = best();
    floors[slot] = input.guarantee;
  }

  let pityApplied = false;
  if (
    input.pity &&
    cardCount > 0 &&
    !rolled.some((tier) => rarityRank(tier) >= rarityRank('SUPER_RARE'))
  ) {
    const slot = best();
    rolled[slot] = drawRarity(weightsFrom('SUPER_RARE'), input.random);
    floors[slot] = 'SUPER_RARE';
    pityApplied = true;
  }

  const remaining: TierCounts = { ...input.counts };
  const tiers: Array<RarityTier | null> = rolled.map(() => null);
  const order = rolled
    .map((_, index) => index)
    .sort((a, b) => rarityRank(rolled[b]!) - rarityRank(rolled[a]!) || a - b);
  for (const slot of order) {
    const tier = resolveTier(rolled[slot]!, floors[slot]!, remaining);
    if (!tier) return null;
    remaining[tier] = (remaining[tier] ?? 0) - 1;
    tiers[slot] = tier;
  }
  return { tiers: tiers as RarityTier[], pityApplied };
}

/**
 * Per-card rates a theme really deals, estimated by simulating `samples`
 * packs with `planRotatingLineup` (percentages summing to 100).
 */
export function simulateRotatingRates(
  counts: TierCounts,
  guarantee: RarityTier,
  random: () => number,
  samples = 4000,
): Record<RarityTier, number> {
  const tally = Object.fromEntries(RARITY_TIERS.map((tier) => [tier, 0])) as Record<
    RarityTier,
    number
  >;
  let dealt = 0;
  for (let i = 0; i < samples; i += 1) {
    const plan = planRotatingLineup({ counts, guarantee, random });
    if (!plan) continue;
    for (const tier of plan.tiers) {
      tally[tier] += 1;
      dealt += 1;
    }
  }
  return Object.fromEntries(
    RARITY_TIERS.map((tier) => [tier, dealt === 0 ? 0 : (tally[tier] / dealt) * 100]),
  ) as Record<RarityTier, number>;
}
