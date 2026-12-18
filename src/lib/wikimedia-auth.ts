/**
 * Wikimedia's API rate limits are set per client: an identified (logged-in) client gets the
 * limit of its account. When `WIKIMEDIA_ACCESS_TOKEN` holds an OAuth 2 owner-only access
 * token, Wikimedia requests carry it as a bearer token. Only the catalogue worker sets it;
 * with no token the requests stay anonymous, as before.
 */
export function wikimediaAuthHeaders(
  env: Record<string, string | undefined> = process.env,
): Record<string, string> {
  const token = env.WIKIMEDIA_ACCESS_TOKEN?.trim();
  return token ? { Authorization: `Bearer ${token}` } : {};
}
