/**
 * Sent when a player follows a notice in the bell. A notice about the page
 * already open leads nowhere new, so that page reads its list again instead.
 */
export const NOTICE_OPENED_EVENT = 'wikidecks:notice-opened';

/** A trade offer arrived or was answered: an open Trades page reads its lists again. */
export const TRADE_NEWS_EVENT = 'wikidecks:trade-news';

/** The bell read the notices (`detail`): an open Notifications page shows the same ones. */
export const NOTICES_READ_EVENT = 'wikidecks:notices-read';
