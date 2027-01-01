/**
 * lib/app-url.ts
 * ---------------------------------------------------------------------------
 * The site's own address, for links in e-mails and payment redirects. Kept
 * apart from `lib/stripe.ts`: most server routes can send an e-mail, and they
 * should not load the payment library on every cold start just for a link.
 */

/** Canonical app origin for e-mail links and success/cancel redirects. */
export function getAppUrl(requestUrl?: string): string {
  if (process.env.VERCEL_ENV === 'preview') {
    const allowedHosts = [process.env.VERCEL_BRANCH_URL, process.env.VERCEL_URL].filter(Boolean);
    if (requestUrl) {
      try {
        const requested = new URL(requestUrl);
        if (
          requested.protocol === 'https:' &&
          !requested.port &&
          allowedHosts.includes(requested.hostname)
        )
          return requested.origin;
      } catch {
        /* Fall back to Vercel's own assigned origin. */
      }
    }
    const hostname = process.env.VERCEL_BRANCH_URL ?? process.env.VERCEL_URL;
    if (hostname) return `https://${hostname}`;
  }
  return (process.env.NEXTAUTH_URL ?? 'http://localhost:3000').replace(/\/$/, '');
}
