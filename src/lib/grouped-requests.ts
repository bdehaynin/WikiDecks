/**
 * lib/grouped-requests.ts
 * ---------------------------------------------------------------------------
 * Small reads that parts of a page make at the same moment, right after the
 * player is known. Asked one by one, each was a call to a server of its own,
 * and after a quiet spell each of those servers had to start first. Those asked
 * within a few milliseconds of each other now travel as one (`/api/together`).
 * Each request is also paid for, so a page asks for as few as it can.
 *
 * Only quick reads belong here: the group is as slow as its slowest member.
 */

export const GROUPED_READS = {
  balance: '/api/collection?limit=0',
  settings: '/api/user/settings',
  tags: '/api/collection/tag-colors',
  gifts: '/api/gifts/pro',
  recap: '/api/recap?check=1',
  steps: '/api/first-steps',
  notices: '/api/notifications',
  rewards: '/api/achievements/summary',
  daily: '/api/daily',
  themes: '/api/packs/rotation/me',
  listings: '/api/auctions?mine=1&sort=ending&limit=60',
  bids: '/api/auctions/bids',
  friends: '/api/friends',
  feed: '/api/friends/feed',
  achievements: '/api/achievements',
  quests: '/api/quests',
} as const;

export type GroupedRead = keyof typeof GROUPED_READS;

/** What the frame around every page reads as soon as the player is known. */
export const FRAME_READS = [
  'balance',
  'settings',
  'tags',
  'gifts',
  'notices',
  'rewards',
] as const satisfies readonly GroupedRead[];

const NAMES = Object.keys(GROUPED_READS) as GroupedRead[];

export const groupPath = (names: readonly GroupedRead[]) => `/api/together?read=${names.join(',')}`;

/** How long the first one waits for company. */
export const GROUP_WAIT_MS = 15;

/** The answers that succeeded, by name. Any other is asked again on its own. */
export type GroupedAnswers<Name extends string = GroupedRead> = Partial<Record<Name, unknown>>;

export function groupedRead(path: string): GroupedRead | null {
  return NAMES.find((name) => GROUPED_READS[name] === path) ?? null;
}

export function parseGroupedReads(value: string | null): GroupedRead[] {
  const asked = new Set((value ?? '').split(','));
  return NAMES.filter((name) => asked.has(name));
}

/**
 * Collects reads and sends them together through `send`. Resolves to the answer, or to null when
 * the caller has to ask by itself: it was alone, or its part of the group failed.
 */
export function createReadGroup<Name extends string = GroupedRead>(
  send: (names: Name[]) => Promise<GroupedAnswers<Name>>,
) {
  let waiting: { names: Set<Name>; answers: Promise<GroupedAnswers<Name> | null> } | null = null;
  return async (name: Name): Promise<{ body: unknown } | null> => {
    if (!waiting) {
      const names = new Set<Name>();
      waiting = {
        names,
        answers: new Promise<void>((resolve) => setTimeout(resolve, GROUP_WAIT_MS)).then(() => {
          waiting = null;
          return names.size > 1 ? send([...names]).catch(() => null) : null;
        }),
      };
    }
    waiting.names.add(name);
    const answers = await waiting.answers;
    return answers && answers[name] !== undefined ? { body: answers[name] } : null;
  };
}

/** An answer asked for with the page itself is as good as a new one for this long. */
const EARLY_FRESH_MS = 30_000;

declare global {
  interface Window {
    /** The group a page asked for before its code came (`askGroupEarlyScript`), and when. */
    __earlyGroup?: [names: GroupedRead[], askedAt: number];
  }
}

/**
 * Hands out the group that came with the page: each read once, while it is fresh. Null for any
 * other read, or one that failed: the caller asks as usual.
 */
export function createEarlyGroup(fetchGroup: (names: GroupedRead[]) => Promise<GroupedAnswers>) {
  let group: {
    left: Set<GroupedRead>;
    at: number;
    answers: Promise<GroupedAnswers | null>;
  } | null = null;
  return async (name: GroupedRead): Promise<{ body: unknown } | null> => {
    const early = typeof window === 'undefined' ? undefined : window.__earlyGroup;
    if (early) {
      delete window.__earlyGroup;
      const [names, at] = early;
      if (Date.now() - at < EARLY_FRESH_MS)
        group = { left: new Set(names), at, answers: fetchGroup(names).catch(() => null) };
    }
    if (!group || Date.now() - group.at >= EARLY_FRESH_MS || !group.left.delete(name)) return null;
    const answers = await group.answers;
    return answers && answers[name] !== undefined ? { body: answers[name] } : null;
  };
}
