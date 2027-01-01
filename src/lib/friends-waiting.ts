/**
 * lib/friends-waiting.ts
 * ---------------------------------------------------------------------------
 * The evening email that tells an absent player that other players are waiting
 * for them: a battle turn, a challenge, a trade offer or a friend request. One
 * email sums them all up (see `sendFriendReminders` in `lib/server/reminders.ts`).
 */

import { deadlineOnClock } from '@/lib/time-zone';

export type WaitingKind = 'turn' | 'challenge' | 'trade' | 'request';

/** One player waiting for an answer. */
export interface Waiting {
  kind: WaitingKind;
  /** The player who waits. */
  name: string;
  /** Where the answer is given. */
  path: string;
  /** When a battle turn or a challenge runs out. */
  ends?: Date;
}

/** A turn that ends sooner than this may be over before the email is read. */
export const TURN_TIME_LEFT_MS = 30 * 60 * 1000;

/** What ends first comes first: battles, then trades, then friend requests. */
const ORDER: readonly WaitingKind[] = ['turn', 'challenge', 'trade', 'request'];

/** "Ada", "Ada and Bo", "Ada, Bo and Cleo", "Ada, Bo and 3 others", each player once. */
export function playerNames(names: readonly string[]): string {
  const once = [...new Set(names)];
  if (once.length > 3) return `${once[0]}, ${once[1]} and ${once.length - 2} others`;
  if (once.length < 2) return once[0] ?? '';
  return `${once.slice(0, -1).join(', ')} and ${once.at(-1)}`;
}

/** What to do in a battle, and until when. */
function battleStep(waiting: Waiting, timeZone: string | null | undefined): string {
  const until = waiting.ends ? deadlineOnClock(waiting.ends, timeZone) : null;
  if (waiting.kind === 'turn')
    return `Play${until ? ` before ${until}` : ''} to stay in the battle.`;
  return until ? `You can accept until ${until}.` : 'You can accept or decline.';
}

/** One line for all the items of a kind, when the email has more than one. */
function summary(
  kind: WaitingKind,
  items: readonly Waiting[],
  timeZone: string | null | undefined,
): string {
  const names = playerNames(items.map((item) => item.name));
  const first = items[0]!;
  const one = items.length === 1;
  if (kind === 'turn') {
    if (one) return `It's your turn against ${names}. ${battleStep(first, timeZone)}`;
    const until = first.ends
      ? `, the first one before ${deadlineOnClock(first.ends, timeZone)}`
      : '';
    return `It's your turn in ${items.length} battles, against ${names}${until}.`;
  }
  if (kind === 'challenge') {
    return `${names} challenged you to a battle.${one ? ` ${battleStep(first, timeZone)}` : ''}`;
  }
  if (kind === 'trade') return `${names} sent you ${one ? 'a trade offer' : 'trade offers'}.`;
  return `${names} ${one ? 'wants to be your friend' : 'want to be your friends'}.`;
}

const ONE: Record<WaitingKind, { title: (name: string) => string; cta: string }> = {
  turn: { title: (name) => `It's your turn against ${name}`, cta: 'Play my turn' },
  challenge: { title: (name) => `${name} challenged you to a battle`, cta: 'See the challenge' },
  trade: { title: (name) => `${name} sent you a trade offer`, cta: 'See the offer' },
  request: { title: (name) => `${name} wants to be your friend`, cta: 'Answer' },
};

/** The email for everything that waits; null when nothing does. */
export function friendsWaitingEmail(
  waiting: readonly Waiting[],
  timeZone: string | null | undefined,
): { subject: string; heading: string; body: string; cta: string; path: string } | null {
  const sorted = [...waiting].sort(
    (a, b) =>
      ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) ||
      (a.ends?.getTime() ?? 0) - (b.ends?.getTime() ?? 0),
  );
  const first = sorted[0];
  if (!first) return null;
  if (sorted.length === 1) {
    const title = ONE[first.kind].title(first.name);
    return {
      subject: `${title} on WikiDecks`,
      heading: title,
      body:
        first.kind === 'trade'
          ? 'See which cards they have in mind, then accept, decline or make your own offer.'
          : first.kind === 'request'
            ? 'As friends you can trade cards, battle and send each other messages.'
            : battleStep(first, timeZone),
      cta: ONE[first.kind].cta,
      path: first.path,
    };
  }
  const body = ORDER.flatMap((kind) => {
    const items = sorted.filter((item) => item.kind === kind);
    return items.length > 0 ? [summary(kind, items, timeZone)] : [];
  }).join(' ');
  const names = [...new Set(sorted.map((item) => item.name))];
  const title = `${playerNames(names)} ${names.length === 1 ? 'is' : 'are'} waiting for you`;
  return {
    subject: `${title} on WikiDecks`,
    heading: title,
    body,
    cta: ONE[first.kind].cta,
    path: first.path,
  };
}
