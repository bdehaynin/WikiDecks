import { formatWikicoins } from '@/lib/format';
import { prisma } from '@/lib/prisma';
import { auctionLotPath, soldNoticeParts } from '@/lib/sale-notice';
import { afterResponse } from './after-response';
import { emailAuctionNotice, outbidEmail } from './email-notices';
import { sendWebPush } from './web-push';

/** Tell the previous leader, by push and email, once the new bid's response is out. */
export async function notifyOutbid(
  userId: string,
  auctionId: string,
  amount: number,
): Promise<void> {
  await afterResponse('outbid-notice', async () => {
    const lot = await prisma.auction.findUnique({
      where: { id: auctionId },
      select: { card: { select: { displayTitle: true } } },
    });
    const cardTitle = lot?.card.displayTitle ?? null;
    const { card } = soldNoticeParts({ buyerName: null, cardTitle });
    await sendWebPush(
      userId,
      {
        title: 'You were outbid',
        body: `The bid on ${cardTitle ? card : 'a card you wanted'} is now ${formatWikicoins(amount)}.`,
        url: auctionLotPath(auctionId),
        tag: `outbid:${auctionId}:${amount}`,
      },
      // The price moves on: an old one is no news.
      300,
    );
    await emailAuctionNotice(
      userId,
      'OUTBID',
      auctionId,
      outbidEmail({ auctionId, cardTitle, amount }),
    );
  });
}
