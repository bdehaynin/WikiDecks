import { redirect } from 'next/navigation';

/**
 * The auction house moved to `/auctions` (Phase 3). This keeps old bookmarks,
 * in-app links and the pre-rebrand name working with a server-side redirect
 * rather than a duplicate page.
 */
export default function MarketplaceRedirect() {
  redirect('/auctions');
}
