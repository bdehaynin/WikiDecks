/**
 * lib/first-visit-guide.ts
 * ---------------------------------------------------------------------------
 * The three-step guide a brand-new player follows on their first visit:
 * open a pack, play a quick match, look at the Auction House. Pure module -
 * no I/O.
 *
 * It only starts for a newcomer who has done nothing yet beyond opening
 * packs (no other first step done, no reward collected), so players who
 * already found their way around never see it, while a new player who
 * opened a pack on another device still gets the rest. After that, progress comes
 * from what the server already knows (a card owned, a battle won) plus a
 * small per-device memory: whether the guide started, whether a battle was
 * started, and whether it was finished or skipped. It pays nothing of its
 * own: the first-steps checklist already rewards these actions.
 */

export const FIRST_VISIT_STAGES = ['pack', 'battle', 'market'] as const;
export type FirstVisitStage = (typeof FIRST_VISIT_STAGES)[number];

/** Where a guide strip is shown; each page phrases the current step its own way. */
export type FirstVisitPage = 'pack' | 'battle' | 'auctions';

export interface FirstVisitMemory {
  started?: boolean;
  battled?: boolean;
  done?: boolean;
}

export interface FirstVisitInput {
  /** The first-steps checklist is on offer (a newcomer who did not hide it). */
  newcomer: boolean;
  hasCard: boolean;
  wonBattle: boolean;
  /** Any first step other than opening a pack is done, or any reward was collected. */
  pastFirstPack: boolean;
  memory: FirstVisitMemory;
}

export function firstVisitStage(input: FirstVisitInput): FirstVisitStage | null {
  const { memory } = input;
  if (memory.done) return null;
  if (!memory.started && (input.pastFirstPack || !input.newcomer)) return null;
  if (!input.hasCard) return 'pack';
  if (!memory.battled && !input.wonBattle) return 'battle';
  return 'market';
}

export function firstVisitStep(stage: FirstVisitStage): number {
  return FIRST_VISIT_STAGES.indexOf(stage) + 1;
}

export interface FirstVisitCopy {
  title: string;
  /** For a phone, where the button leaves room for a word or two and says the rest itself. */
  shortTitle?: string;
  body: string;
  /** A link to the page where the step happens, or a button that ends the guide. */
  action: { kind: 'link'; href: string; label: string } | { kind: 'finish'; label: string } | null;
  /** `data-guide-target` of the control the step is about, highlighted on this page. */
  target: string | null;
}

export function firstVisitCopy(stage: FirstVisitStage, page: FirstVisitPage): FirstVisitCopy {
  if (stage === 'pack') {
    return {
      title: 'Welcome! Open your first pack',
      ...(page === 'pack' ? {} : { shortTitle: 'Welcome!' }),
      body:
        page === 'pack'
          ? 'Every card is a real Wikipedia article, and the most-read ones are the rarest. Tap the pack to open it.'
          : 'Every card is a real Wikipedia article. Your free packs are waiting.',
      action: page === 'pack' ? null : { kind: 'link', href: '/pack', label: 'Open a pack' },
      target: page === 'pack' ? 'open-pack' : null,
    };
  }
  if (stage === 'battle') {
    return {
      title: 'Put your new cards to the test',
      ...(page === 'battle' ? {} : { shortTitle: 'Next step' }),
      body:
        page === 'battle'
          ? 'Tap Quick match to play right away against a player run by the game.'
          : 'A quick match takes a few minutes: answer questions about the articles on the cards.',
      action:
        page === 'battle' ? null : { kind: 'link', href: '/battle', label: 'Play a quick match' },
      target: page === 'battle' ? 'quick-match' : null,
    };
  }
  return {
    title: page === 'auctions' ? 'This is the Auction House' : 'Find the cards you are missing',
    ...(page === 'auctions' ? {} : { shortTitle: 'Next step' }),
    body:
      page === 'auctions'
        ? 'Bid on any auction: the highest bid when the timer ends wins. To sell, use Sell or open a card in your Collection.'
        : 'Players buy and sell cards at auction.',
    action:
      page === 'auctions'
        ? { kind: 'finish', label: 'Got it' }
        : { kind: 'link', href: '/auctions', label: 'Visit the Auction House' },
    target: null,
  };
}

export function firstVisitStorageKey(userId: string): string {
  return `wikidecks:first-visit:${userId}`;
}

export function parseFirstVisitMemory(raw: string | null): FirstVisitMemory {
  if (!raw) return {};
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) return {};
    const record = value as Record<string, unknown>;
    return {
      started: record.started === true,
      battled: record.battled === true,
      done: record.done === true,
    };
  } catch {
    return {};
  }
}
