/**
 * lib/visit-source.ts
 * ---------------------------------------------------------------------------
 * Which source a visit came from, as one short label: "reddit", "google",
 * "link:rarran" (a link we handed out), "ad:spring" (a link we paid for),
 * "site:example.com", "invite" (another player's link) or "direct".
 *
 * The browser works the label out and sends only that, never the full address
 * it came from. Pure, so both sides and the tests share one set of rules.
 */

export type VisitKind = 'visit' | 'first_pack';

/** Nothing said where they came from: typed address, private app, or lost on the way. */
export const DIRECT = 'direct';
/** A guild, battle, profile, recap or card link sent by another player. */
export const INVITE = 'invite';
/** Too many different links in one day: counted together. */
export const OTHER_LINKS = 'link:other';
/** `?ref=test` is for the owner's own tries and is left out of the numbers. */
export const TEST_SOURCE = 'link:test';

/** Known sites by host name; the longest names a player would recognise. */
const KNOWN_SITES: ReadonlyArray<readonly [label: string, hosts: readonly string[]]> = [
  ['reddit', ['reddit.com', 'redd.it', 'com.reddit.frontpage']],
  ['youtube', ['youtube.com', 'youtu.be', 'com.google.android.youtube']],
  ['twitch', ['twitch.tv', 'tv.twitch.android.app']],
  ['tiktok', ['tiktok.com', 'com.zhiliaoapp.musically']],
  ['instagram', ['instagram.com', 'com.instagram.android']],
  ['facebook', ['facebook.com', 'fb.com', 'messenger.com', 'com.facebook.katana']],
  ['x', ['t.co', 'x.com', 'twitter.com', 'com.twitter.android']],
  ['bluesky', ['bsky.app']],
  ['discord', ['discord.com', 'discordapp.com', 'com.discord']],
  ['hacker-news', ['news.ycombinator.com']],
  ['product-hunt', ['producthunt.com']],
  ['wikipedia', ['wikipedia.org']],
  ['bing', ['bing.com']],
  ['duckduckgo', ['duckduckgo.com']],
  ['ecosia', ['ecosia.org']],
  ['brave-search', ['search.brave.com']],
  ['yahoo', ['search.yahoo.com']],
];

const GOOGLE_HOST = /^(www\.)?google\.[a-z]{2,3}(\.[a-z]{2})?$/;
const PAID_MEDIUM = /^(cpc|ppc|cpm|paid|paid[-_ ]?social|display|ads?)$/i;

/** "Rarran's Stream!" becomes "rarrans-stream", as it stands in a link. */
export function linkName(raw: string): string {
  return raw
    .normalize('NFKD')
    .toLowerCase()
    .replace(/['\u2019\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 40)
    .replace(/^-+|-+$/g, '');
}

/** The address to give a streamer, a post or an ad, so its visits are counted apart. */
export function trackedLink(origin: string, name: string, paid: boolean): string {
  return `${origin}/?ref=${linkName(name)}${paid ? '&paid=1' : ''}`;
}

function siteLabel(referrer: string): string | null {
  let host: string;
  try {
    host = new URL(referrer).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (!host) return null;
  if (GOOGLE_HOST.test(host) || host === 'com.google.android.googlequicksearchbox') return 'google';
  for (const [label, hosts] of KNOWN_SITES) {
    if (hosts.some((known) => host === known || host.endsWith(`.${known}`))) return label;
  }
  const site = `site:${host.replace(/^www\./, '')}`;
  return validSource(site);
}

/** Pages people only reach first through a link another player sent. */
function isInvite(pathname: string, params: URLSearchParams): boolean {
  if (/^\/(card|recap)\//.test(pathname)) return true;
  const target = params.get('callbackUrl') ?? '';
  return (
    /^\/guilds\?(.*&)?invite=/.test(target) ||
    /^\/battle\/group\/\w/.test(target) ||
    /^\/profile\?(.*&)?userId=/.test(target)
  );
}

export interface Arrival {
  /** The whole address opened. */
  url: string;
  /** `document.referrer`. */
  referrer: string;
}

/**
 * The source of an arrival, or null when it is not one: a page opened from our
 * own site, or the way back from signing in with Google.
 */
export function visitSource({ url, referrer }: Arrival): string | null {
  const here = new URL(url);
  // A signed-out visitor to a members' page is shown the sign-in form instead,
  // with the page they wanted, and any tag it carried, in `callbackUrl`.
  const wanted = here.searchParams.get('callbackUrl')?.split('?')[1] ?? '';
  const params = new URLSearchParams([...here.searchParams, ...new URLSearchParams(wanted)]);
  if (referrer) {
    try {
      const from = new URL(referrer);
      if (from.host === here.host || from.hostname === 'accounts.google.com') return null;
    } catch {
      // An unreadable referrer says nothing.
    }
  }
  const paid = params.get('paid') === '1' || PAID_MEDIUM.test(params.get('utm_medium') ?? '');
  const name = linkName(params.get('ref') ?? params.get('utm_source') ?? '');
  if (name) return `${paid ? 'ad' : 'link'}:${name}`;
  if (params.has('gclid')) return 'ad:google';
  const site = referrer ? siteLabel(referrer) : null;
  if (site) return site;
  return isInvite(here.pathname, params) ? INVITE : DIRECT;
}

const LABELS = new Set<string>([DIRECT, INVITE, 'google', ...KNOWN_SITES.map(([label]) => label)]);

/** The label when it is one this module makes, else null: the browser sends it, so it is checked. */
export function validSource(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  if (LABELS.has(value)) return value;
  return /^(link|ad):[a-z0-9](-?[a-z0-9]){0,39}$/.test(value) ||
    /^site:[a-z0-9-]{1,63}(\.[a-z0-9-]{1,63}){1,4}$/.test(value)
    ? value
    : null;
}

/** What `withSource` puts before the label in an address. */
export const SOURCE_MARK = '#from=';

/** The source attached to an address by `withSource`, or null. */
export function sourceFromAddress(address: string): string | null {
  const at = address.indexOf(SOURCE_MARK);
  if (at < 0) return null;
  try {
    return validSource(decodeURIComponent(address.slice(at + SOURCE_MARK.length)));
  } catch {
    return null;
  }
}

const NAMES: Record<string, string> = {
  direct: 'Direct or unknown',
  invite: 'Shared by a player',
  youtube: 'YouTube',
  tiktok: 'TikTok',
  x: 'X (Twitter)',
  'hacker-news': 'Hacker News',
  'product-hunt': 'Product Hunt',
  duckduckgo: 'DuckDuckGo',
  'brave-search': 'Brave Search',
  [OTHER_LINKS]: 'Other links',
};

const HINTS: Record<string, string> = {
  direct: 'Typed the address, or came from an app that hides it, like Discord or a private message',
  invite: 'Opened a card, profile, recap, guild or battle link that a player sent',
  [OTHER_LINKS]: 'Too many different links in one day to name each one',
};

/** The name of a source, as the owner reads it. */
export function sourceName(source: string): string {
  const known = NAMES[source];
  if (known) return known;
  const colon = source.indexOf(':');
  if (colon < 0) return source.charAt(0).toUpperCase() + source.slice(1);
  return source.slice(colon + 1);
}

/** One line under the name, for the sources whose name does not say it all. */
export function sourceHint(source: string): string | null {
  const known = HINTS[source];
  if (known) return known;
  if (source.startsWith('ad:')) return 'Link you paid for';
  return source.startsWith('link:') ? 'Link you made' : null;
}

export function isPaidSource(source: string): boolean {
  return source.startsWith('ad:');
}

/** Whole days between two moments on the calendar of `timeZone` (UTC when unknown). */
export function calendarDaysBetween(from: Date, to: Date, timeZone?: string | null): number {
  const day = (date: Date) => {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timeZone ?? 'UTC',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
    }).formatToParts(date);
    const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
    return Date.UTC(part('year'), part('month') - 1, part('day'));
  };
  return Math.round((day(to) - day(from)) / 86_400_000);
}
