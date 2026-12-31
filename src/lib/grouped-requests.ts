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
} as const;

export type GroupedRead = keyof typeof GROUPED_READS;

const NAMES = Object.keys(GROUPED_READS) as GroupedRead[];

/** How long the first one waits for company. */
export const GROUP_WAIT_MS = 15;

/** The answers that succeeded, by name. Any other is asked again on its own. */
export type GroupedAnswers = Partial<Record<GroupedRead, unknown>>;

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
export function createReadGroup(send: (names: GroupedRead[]) => Promise<GroupedAnswers>) {
  let waiting: { names: Set<GroupedRead>; answers: Promise<GroupedAnswers | null> } | null = null;
  return async (name: GroupedRead): Promise<{ body: unknown } | null> => {
    if (!waiting) {
      const names = new Set<GroupedRead>();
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
