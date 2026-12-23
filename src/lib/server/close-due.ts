import 'server-only';

import { settleDueAuctions, type SettledAuction } from './auctions';
import { settleExpiredBattles } from './wiki-battles';

/** Time a job may spend here, leaving the rest to what it does next. */
const CLOSE_BUDGET_MS = 120_000;

/**
 * Closes every lot and every battle whose clock ran out. One call to the settlers handles a capped
 * batch, so this goes on until nothing is due: a day without visitors leaves no closed lot (and no
 * bidder's coins) waiting. Both midnight jobs call it before paying the week's prizes, or a sale or
 * a win of Sunday night would miss the week it belongs to. Closing twice at once is safe.
 */
export async function closeEverythingDue(): Promise<{
  settled: SettledAuction[];
  failures: string[];
}> {
  const failures: string[] = [];
  const settled: SettledAuction[] = [];
  const stopAt = Date.now() + CLOSE_BUDGET_MS;
  let batch: number;
  let failedLots: number;
  // A batch that settles nothing ends it, so a lot that fails is not retried forever.
  do {
    const next = await settleDueAuctions(new Date());
    batch = next.settled.length;
    // A lot that failed is tried again with each batch: only the last count holds.
    failedLots = next.failed;
    settled.push(...next.settled);
  } while (batch > 0 && Date.now() < stopAt);
  if (failedLots > 0) failures.push('auctions');
  try {
    let last = { closed: 0, failed: 0 };
    do last = await settleExpiredBattles({ take: 50 });
    while (last.closed > 0 && Date.now() < stopAt);
    if (last.failed > 0) failures.push('battles');
  } catch (error) {
    console.error('[close-due] closing battles failed:', error);
    failures.push('battles');
  }
  return { settled, failures };
}
