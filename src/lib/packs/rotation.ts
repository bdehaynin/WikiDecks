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
 * The rotation, in release order. Every theme here had at least one Legendary
 * when measured on 2026-12-15, so each one can headline its featured week.
 * Themes with none yet (Vikings, Norse mythology, trains, wonders of the world,
 * Impressionist painters) wait until the catalogue grows.
 */
export const ROTATING_THEMES: readonly RotatingThemeDefinition[] = [
  rule(
    'ancient-rome',
    'Ancient Rome',
    'Emperors, legions and the city that ruled the Mediterranean.',
    String.raw`ancient rome|roman empire|roman republic|roman emperors|roman (consuls|generals|gods|legions|legionaries|temples|amphitheatres|roads|forts)|gladiators|julio-claudian`,
    `holy roman|catholic|romania|${MEDIA}`,
  ),
  rule(
    'dinosaurs',
    'Dinosaurs',
    'Giants of the Mesozoic, from Tyrannosaurus to the first birds.',
    String.raw`dinosaur|pterosaur|tyrannosaur|sauropod|theropod|ornithischia`,
    `dinosaur jr|${MEDIA}`,
  ),
  rule(
    'superheroes',
    'Superheroes',
    'Capes, powers and the villains who test them.',
    String.raw`superhero|supervillain|marvel comics|dc comics|marvel cinematic universe|dc extended universe|x-men|avengers`,
    `${MEDIA}|${PEOPLE}|artists|editors`,
  ),
  rule(
    'volcanoes',
    'Volcanoes',
    'Eruptions, calderas and the mountains that breathe fire.',
    String.raw`volcan|eruptions|calderas|lava (domes|lakes|flows)|stratovolcano`,
    String.raw`mars|venus|(^|\W)io(\W|$)|` + MEDIA,
  ),
  rule(
    'unsolved-mysteries',
    'Unsolved Mysteries',
    'Unexplained phenomena, lost treasures and puzzles nobody has cracked.',
    String.raw`unsolved problems|unexplained|undeciphered|mysterious|cryptid|paranormal|bermuda triangle|lost (cities|treasures)|out-of-place artifacts|(^|\W)ufos?(\W|$)`,
    `neuroscience|medicine|diseases|murder|killing|death|homicide|missing|disappear|kidnap|victims|crime|${MEDIA}`,
  ),
  rule(
    'big-cats',
    'Big Cats',
    'Lions, tigers, leopards and every other great feline.',
    String.raw`^(lions|tigers|leopards|cheetahs|jaguars|cougars|snow leopards|lynx)$|felidae|pantherinae|^panthera|big cats|individual (lions|tigers|leopards|big cats)|(lion|tiger|leopard|cheetah) conservation|fictional (lions|tigers)`,
    SPORTS,
  ),
  rule(
    'video-games',
    'Video Games',
    'Classics, blockbusters and the worlds players live in.',
    String.raw`(^|\W)video games(\W|$)`,
    `companies|developers|publishers|designers|people|journalists|critics|players|streamers|youtubers|esports|composers|voice actors`,
  ),
  rule(
    'ancient-egypt',
    'Ancient Egypt',
    'Pharaohs, pyramids and the gods of the Nile.',
    String.raw`ancient egypt|pharaoh|egyptolog|pyramids|egyptian (gods|goddesses|mythology|deities|hieroglyphs)|dynasty of egypt|ptolemaic|mummies`,
    `pyramid schemes|${MEDIA}`,
  ),
  rule(
    'black-holes-galaxies',
    'Black Holes & Galaxies',
    'Quasars, nebulae and the deep structure of the universe.',
    String.raw`black holes|galax|quasars|nebulae|supernova|neutron stars|dark matter|physical cosmology`,
    `smartphones|tablets|samsung|la galaxy|${SPORTS}|video games|films|television|${MEDIA}`,
  ),
  rule(
    'horror-films',
    'Horror Films',
    'Slashers, haunted houses and the films that keep the lights on.',
    String.raw`horror films|horror (television|fiction)|slasher|zombie films|supernatural horror`,
    `${MEDIA}|${PEOPLE}`,
  ),
  rule(
    'greek-mythology',
    'Greek Mythology',
    'Olympian gods, heroes and the Trojan War.',
    String.raw`greek mythology|greek (gods|goddesses|deities|heroes|legendary creatures)|olympian (gods|deities)|trojan war|argonauts|greek mythological`,
    `${MEDIA}|video games`,
  ),
  rule(
    'strange-insects',
    'Strange Insects',
    'Mantises, beetles, moths and other six-legged oddities.',
    String.raw`(^|\W)(insects?|beetles?|butterfl\w*|moths?|ants|wasps|bees|mantis\w*|mantodea|cicadas?|termites?|dragonfl\w*|phasmatodea|lepidoptera|coleoptera|hymenoptera|entomolog\w*)(\W|$)`,
    `beatles|${MEDIA}|television|films|video games|fictional|comics|people|${PEOPLE}`,
  ),
  rule(
    'robots-ai',
    'Robots & AI',
    'Machines that move, think and talk back.',
    String.raw`robot|artificial intelligence|machine learning|androids|cyborgs|chatbots|large language models`,
    `bad robot|${MEDIA}|companies|people|researchers|${PEOPLE}`,
  ),
  rule(
    'pirates',
    'Pirates',
    'Buccaneers, privateers and the golden age of piracy.',
    String.raw`(^|\W)(pirat\w*|buccaneers?|privateers?|corsairs?)(\W|$)`,
    `tampa bay|currentteam|pittsburgh|pirate party|copyright|software|file sharing|pirate bay|radio|${SPORTS}|${PEOPLE}|${MEDIA}`,
  ),
  rule(
    'fungi-carnivorous-plants',
    'Fungi & Carnivorous Plants',
    'Mushrooms, lichens and plants that eat insects.',
    String.raw`carnivorous plants|fungi|fungus|mushroom|mycolog|lichens`,
    `popular culture|companies|television|films|video games|people|${MEDIA}`,
  ),
  rule(
    'cold-war-spies',
    'Cold War & Spies',
    'Spymasters, defectors and the standoff that split the world.',
    String.raw`cold war|espionage|(^|\W)spies|spymasters|kgb|central intelligence agency|mi6|secret intelligence service|defectors|cuban missile`,
    `fiction|comics|films|television|aftermath|${MEDIA}|video games|${PEOPLE}`,
  ),
  rule(
    'legendary-creatures',
    'Legendary Creatures',
    'Dragons, unicorns, mermaids and the monsters of folklore.',
    String.raw`legendary creatures|mythological (creatures|monsters)|cryptid|(^|\W)dragons(\W|$)|unicorns|merfolk|mermaids|werewolves|vampires|fairies|hybrid creatures`,
    `${MEDIA}|${SPORTS}|films|television|novels|video games|${PEOPLE}`,
  ),
  rule(
    'desserts',
    'Desserts of the World',
    'Cakes, pastries, ice cream and sweets from every kitchen.',
    String.raw`desserts|cakes|pastries|confectionery|ice cream|puddings|chocolate|candies|cookies|(^|\W)pies(\W|$)`,
    `companies|brands|people|${MEDIA}`,
  ),
  rule(
    'samurai',
    'Samurai',
    'Warriors, shoguns and the swords of feudal Japan.',
    String.raw`samurai|daimyo|shogun|ninja|sengoku|bushid|japanese swords|tokugawa clan`,
    `teenage mutant|ninja turtles|kawasaki|motorcycles|video games|films|comics|anime|manga|television|${MEDIA}`,
  ),
  rule(
    'sharks-deep-sea',
    'Sharks & the Deep Sea',
    'Sharks, giant squid, whales and the creatures of the abyss.',
    String.raw`(^|\W)sharks?(\W|$)|selachimorpha|deep.sea|anglerfish|cephalopods|octopus|squid|(^|\W)whales(\W|$)|cetaceans|orcas`,
    `popular culture|fiction|books about|dishes|shark tank|san jose|${SPORTS}|${MEDIA}|television|films|${PEOPLE}`,
  ),
  rule(
    'olympic-games',
    'Olympic Games',
    'Champions, records and the Games that bring the world together.',
    String.raw`olympic games|summer olympics|winter olympics|olympic (gold|silver|bronze) medalists|olympic (venues|stadiums|mascots)`,
    `cultural ambassadors|torchbearers|${MEDIA}`,
  ),
  rule(
    'french-revolution',
    'French Revolution',
    'Revolutionaries, the Terror and the fall of the monarchy.',
    String.raw`french revolution|french revolutionar|reign of terror|executed by guillotine|jacobins|girondins|french first republic`,
    MEDIA,
  ),
  rule(
    'space-race',
    'Space Race',
    'Apollo, Vostok and the race to the Moon.',
    String.raw`apollo program|apollo astronauts|project gemini|project mercury|space race|moon landing|crewed missions to the moon|people who have walked on the moon|(^|\W)vostok(\W|$)|soviet space program|space stations|american astronauts|soviet cosmonauts|mars rovers|space telescopes`,
    `video games|films|television|companies|businesspeople|${MEDIA}`,
  ),
  rule(
    'castles-palaces',
    'Castles & Palaces',
    'Fortresses, citadels and royal residences.',
    String.raw`(^|\W)castles(\W|$)|palaces|fortresses|châteaux|citadels`,
    String.raw`television|video games|films|novels|musicals|castle \(|` + MEDIA,
  ),
];

const THEMES_BY_SLUG = new Map(ROTATING_THEMES.map((theme) => [theme.slug, theme]));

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
