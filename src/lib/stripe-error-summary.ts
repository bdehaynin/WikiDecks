/** Safe billing diagnostics: never log raw SDK errors, headers, bodies or payment objects. */
export function stripeErrorSummary(error: unknown): Record<string, string | number> {
  if (typeof error !== 'object' || error === null) return { name: 'UnknownError' };
  const source = error as Record<string, unknown>;
  const summary: Record<string, string | number> = {};
  for (const field of ['name', 'type', 'code', 'param', 'requestId']) {
    const value = source[field];
    if (typeof value === 'string')
      summary[field] = value
        .replace(/(?:[sr]k_(?:live|test)_|whsec_)[A-Za-z0-9]+/g, '[redacted]')
        .slice(0, 160);
  }
  if (typeof source.statusCode === 'number') summary.statusCode = source.statusCode;
  // Workbench links identify a mode/account mismatch without exposing the
  // secret API key used by the request or the rest of the SDK error object.
  if (typeof source.request_log_url === 'string') {
    try {
      const link = new URL(source.request_log_url);
      const account = /^\/(acct_[A-Za-z0-9]+)\/(?:test\/)?workbench\/logs$/.exec(
        link.pathname,
      )?.[1];
      if (link.origin === 'https://dashboard.stripe.com' && account) summary.accountId = account;
    } catch {
      /* Nonstandard diagnostics are omitted. */
    }
  }
  return summary;
}
