import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  isDeliverableAddress,
  renderNoticeEmail,
  unsubscribeToken,
  verifyUnsubscribeToken,
  wantsEmail,
  outbidEmail,
  soldEmail,
  type NoticeRecipient,
} from './email-notices';
import {
  freePackEmail,
  reminderDue,
  streakBreaksTonight,
  streakEmail,
  streakPush,
  streakRun,
} from './reminders';
import { REMINDER_RUN_UTC_HOURS } from './reminder-times';

const player: NoticeRecipient = {
  id: 'cmplayer123',
  email: 'reader@example.com',
  username: 'reader',
  isBot: false,
  isHouse: false,
  lastSeenAt: null,
  emailOutbid: true,
  emailSold: true,
  emailStreak: false,
  emailFreePack: false,
};

beforeEach(() => {
  vi.stubEnv('NEXTAUTH_SECRET', 'test-secret');
});
afterEach(() => {
  vi.unstubAllEnvs();
});

const OUTBID_EMAIL = outbidEmail({ auctionId: 'lot1', cardTitle: 'Mount Fuji', amount: 1200 });

describe('unsubscribe tokens', () => {
  it('round-trips the player id', () => {
    const token = unsubscribeToken('cmplayer123');
    expect(token).toBeTruthy();
    expect(verifyUnsubscribeToken(token)).toBe('cmplayer123');
  });

  it('rejects a token for another player, a forged one or garbage', () => {
    const token = unsubscribeToken('cmplayer123')!;
    const signature = token.split('.')[1];
    expect(verifyUnsubscribeToken(`cmother456.${signature}`)).toBeNull();
    expect(verifyUnsubscribeToken('cmplayer123.forged')).toBeNull();
    expect(verifyUnsubscribeToken('nope')).toBeNull();
    expect(verifyUnsubscribeToken(42)).toBeNull();
  });

  it('stops verifying when the secret changes', () => {
    const token = unsubscribeToken('cmplayer123');
    vi.stubEnv('NEXTAUTH_SECRET', 'rotated');
    expect(verifyUnsubscribeToken(token)).toBeNull();
  });
});

describe('who gets email', () => {
  it('follows the switch for each kind', () => {
    expect(wantsEmail(player, 'OUTBID')).toBe(true);
    expect(wantsEmail(player, 'STREAK')).toBe(false);
    expect(wantsEmail({ ...player, emailStreak: true }, 'STREAK')).toBe(true);
    expect(wantsEmail({ ...player, emailOutbid: false }, 'OUTBID')).toBe(false);
  });

  it('never emails bots, house accounts or reserved addresses', () => {
    expect(wantsEmail({ ...player, isBot: true }, 'OUTBID')).toBe(false);
    expect(wantsEmail({ ...player, isHouse: true }, 'OUTBID')).toBe(false);
    expect(wantsEmail({ ...player, email: 'bot@players.wiki-decks.invalid' }, 'OUTBID')).toBe(
      false,
    );
    expect(isDeliverableAddress('someone@gmail.com')).toBe(true);
    expect(isDeliverableAddress('not-an-email')).toBe(false);
  });
});

describe('renderNoticeEmail', () => {
  it('carries one-click unsubscribe headers and a footer link', () => {
    const email = renderNoticeEmail(player, 'OUTBID', OUTBID_EMAIL, 'https://wiki-decks.com');
    expect(email.headers['List-Unsubscribe']).toMatch(
      /^<https:\/\/wiki-decks\.com\/api\/email\/unsubscribe\?t=.+&k=OUTBID>$/,
    );
    expect(email.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    expect(email.text).toContain('https://wiki-decks.com/unsubscribe?t=');
    expect(email.text).toContain('https://wiki-decks.com/auctions');
    expect(email.html).toContain('Unsubscribe');
  });

  it('escapes HTML from the player name', () => {
    const email = renderNoticeEmail(
      { ...player, username: '<b>x</b>' },
      'SOLD',
      OUTBID_EMAIL,
      'https://wiki-decks.com',
    );
    expect(email.html).not.toContain('<b>x</b>');
  });
});

describe('streakBreaksTonight', () => {
  const evening = new Date('2026-12-17T20:00:00Z');
  const day = (iso: string) => new Date(`${iso}T00:00:00Z`);

  it('is true when yesterday was the last check-in and the grace day is spent', () => {
    expect(
      streakBreaksTonight(
        { streak: 4, best: 4, lastClaimDate: day('2026-12-16'), graceUsed: true },
        evening,
      ),
    ).toBe(true);
  });

  it('is true on the grace day itself', () => {
    expect(
      streakBreaksTonight(
        { streak: 4, best: 4, lastClaimDate: day('2026-12-15'), graceUsed: false },
        evening,
      ),
    ).toBe(true);
  });

  it('is false when the grace day would still save it, after a check-in today, or for a 1-day streak', () => {
    expect(
      streakBreaksTonight(
        { streak: 4, best: 4, lastClaimDate: day('2026-12-16'), graceUsed: false },
        evening,
      ),
    ).toBe(false);
    expect(
      streakBreaksTonight(
        { streak: 4, best: 4, lastClaimDate: day('2026-12-17'), graceUsed: true },
        evening,
      ),
    ).toBe(false);
    expect(
      streakBreaksTonight(
        { streak: 1, best: 1, lastClaimDate: day('2026-12-16'), graceUsed: true },
        evening,
      ),
    ).toBe(false);
  });
});

describe('outbid email', () => {
  it('names the card and the new bid, and opens its lot', () => {
    expect(OUTBID_EMAIL.subject).toBe('You were outbid on \u201cMount Fuji\u201d');
    expect(OUTBID_EMAIL.body).toContain(
      'The bid on \u201cMount Fuji\u201d is now 1,200 WikiCoins.',
    );
    expect(OUTBID_EMAIL.path).toBe('/auctions?lot=lot1');
  });

  it('reads naturally when the card is unknown', () => {
    const content = outbidEmail({ auctionId: 'lot1', cardTitle: null, amount: 50 });
    expect(content.subject).toBe('You were outbid on a card you wanted');
    expect(content.path).toBe('/auctions?lot=lot1');
  });
});

describe('sold email', () => {
  it('names the buyer and the card', () => {
    const content = soldEmail({
      price: 1200,
      fee: 60,
      buyerName: 'Lumen',
      cardTitle: 'Mount Fuji',
    });
    expect(content.subject).toBe('Lumen bought your card on WikiDecks');
    expect(content.body).toBe(
      'Lumen bought \u201cMount Fuji\u201d for 1,200 WikiCoins. You received 1,140 WikiCoins after the 5% auction fee.',
    );
  });

  it('reads naturally when the buyer is unknown', () => {
    const content = soldEmail({ price: 20, fee: 0, buyerName: null, cardTitle: null });
    expect(content.body).toBe(
      'A player bought your card for 20 WikiCoins. The full amount is in your balance.',
    );
  });

  it('escapes the buyer and card in the HTML', () => {
    const content = soldEmail({ price: 5, fee: 0, buyerName: 'x', cardTitle: '<b>Bold</b>' });
    const email = renderNoticeEmail(player, 'SOLD', content, 'https://wiki-decks.com');
    expect(email.html).toContain('&lt;b&gt;Bold&lt;/b&gt;');
    expect(email.html).not.toContain('<b>Bold</b>');
  });
});

describe('reminder texts', () => {
  const ends = new Date('2027-01-01T00:00:00Z'); // A Friday.

  it('names the day and time the streak ends, so an email opened late stays true', () => {
    expect(streakEmail(2, ends, 'Asia/Tokyo').body).toBe(
      'Check in before 9 AM on Friday to keep your streak going. It takes one tap, and the biggest reward comes every 7th day.',
    );
    expect(streakEmail(2, ends, 'America/New_York').body).toContain('before 7 PM on Thursday to');
    expect(streakEmail(2, ends, 'Asia/Kolkata').body).toContain('before 5:30 AM on Friday to');
  });

  it('says it in a few words on a phone', () => {
    expect(streakPush(2, ends, 'Asia/Tokyo')).toEqual({
      title: 'Keep your 2-day streak',
      body: 'Check in before 9 AM on Friday. It takes one tap.',
    });
  });

  it('gives midnight to the evening before it, and says UTC when the zone is unknown', () => {
    expect(streakEmail(2, ends, 'Europe/London').body).toContain('before midnight on Thursday to');
    for (const zone of [null, 'Not/AZone']) {
      expect(streakEmail(2, ends, zone).body).toContain('before midnight UTC on Thursday to');
    }
  });

  it('speaks of one free pack or of several', () => {
    expect(freePackEmail(1)).toMatchObject({
      subject: 'A free pack is waiting for you on WikiDecks',
      heading: 'Your free pack is ready',
      body: 'Open it to see which Wikipedia articles you pull next.',
      cta: 'Open my pack',
    });
    expect(freePackEmail(3)).toMatchObject({
      subject: '3 free packs are waiting for you on WikiDecks',
      heading: 'Your 3 free packs are ready',
      body: 'Open them to see which Wikipedia articles you pull next.',
      cta: 'Open my packs',
    });
  });
});

describe('reminderDue', () => {
  const at = (iso: string) => new Date(iso);

  it('reaches each player in their own evening', () => {
    // 10:00 UTC is 7 PM in Tokyo, 2 AM in Los Angeles.
    expect(reminderDue('Asia/Tokyo', at('2026-12-17T10:00:00Z'))).toBe(true);
    expect(reminderDue('America/Los_Angeles', at('2026-12-17T10:00:00Z'))).toBe(false);
    // 01:00 UTC is 5 PM in Los Angeles.
    expect(reminderDue('America/Los_Angeles', at('2026-12-18T01:00:00Z'))).toBe(true);
    expect(reminderDue('Europe/Paris', at('2026-12-17T17:30:00Z'))).toBe(true);
  });

  it('never wakes anyone up, even at the last run', () => {
    // 20:00 UTC is 5 AM in Tokyo.
    expect(reminderDue('Asia/Tokyo', at('2026-12-17T20:00:00Z'))).toBe(false);
  });

  it('leaves the last run to unknown zones and to daytime zones no evening run reaches', () => {
    expect(reminderDue(null, at('2026-12-17T10:00:00Z'))).toBe(false);
    expect(reminderDue(null, at('2026-12-17T20:15:00Z'))).toBe(true);
    // 20:00 UTC is 10 AM in Honolulu.
    expect(reminderDue('Pacific/Honolulu', at('2026-12-17T20:00:00Z'))).toBe(true);
    expect(reminderDue('Pacific/Honolulu', at('2026-12-17T14:00:00Z'))).toBe(false);
  });
});

describe('streak reminder runs', () => {
  const ZONES = [
    'Asia/Tokyo',
    'Pacific/Auckland',
    'Asia/Kolkata',
    'Europe/Paris',
    'America/Sao_Paulo',
    'America/New_York',
    'America/Los_Angeles',
    'Pacific/Honolulu',
    null,
  ];
  const runs = (day: string) =>
    REMINDER_RUN_UTC_HOURS.map(
      (hour) => new Date(`${day}T${String(hour).padStart(2, '0')}:00:00Z`),
    );
  const localDay = (at: Date, zone: string | null) =>
    new Intl.DateTimeFormat('en-CA', { timeZone: zone ?? 'UTC' }).format(at);

  it('reaches every zone on each streak day, at a run that is due there', () => {
    for (const zone of ZONES) {
      const due = runs('2026-12-17').filter((at) => streakRun(at) && reminderDue(zone, at));
      expect(due.length, String(zone)).toBeGreaterThan(0);
    }
  });

  it('never sends two streak days in one local evening', () => {
    for (const zone of ZONES) {
      // Each UTC day is one streak day, reminded at most once; check no local day sees two.
      const byLocalDay = new Map<string, Set<string>>();
      for (const day of ['2026-12-17', '2026-12-18', '2026-12-19']) {
        for (const at of runs(day).filter((run) => streakRun(run) && reminderDue(zone, run))) {
          const key = localDay(at, zone);
          byLocalDay.set(key, (byLocalDay.get(key) ?? new Set()).add(day));
        }
      }
      for (const [key, days] of byLocalDay) expect(days.size, `${zone} ${key}`).toBe(1);
    }
  });

  it('leaves the 01:00 run to free-pack reminders', () => {
    expect(streakRun(new Date('2026-12-18T01:00:00Z'))).toBe(false);
    expect(streakRun(new Date('2026-12-18T10:00:00Z'))).toBe(true);
  });
});
