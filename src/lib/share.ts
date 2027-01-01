/**
 * lib/share.ts
 * ---------------------------------------------------------------------------
 * Profile and card sharing: URL construction, the system share sheet, and
 * clipboard copying with a legacy fallback.
 *
 * Profiles are addressed by user id (`/profile?userId=…` - there is no
 * username route, so the builder takes the id, never the name). Copying
 * prefers the async Clipboard API and falls back to the `execCommand`
 * textarea trick for older browsers; both can fail (permissions, insecure
 * context), so callers branch on the boolean and toast accordingly.
 *
 * No I/O beyond the clipboard - the builder is pure and unit-testable.
 */

/**
 * Direct link to a public profile, or null when inputs are unusable. `invite`
 * is the player's own code: whoever opens the link becomes a friend in one tap.
 */
export function buildProfileShareUrl(
  origin: string,
  userId: string,
  invite: string | null = null,
): string | null {
  const base = origin.trim().replace(/\/+$/, '');
  const id = userId.trim();
  if (!base || !id) return null;
  const code = invite ? `&invite=${encodeURIComponent(invite)}` : '';
  return `${base}/profile?userId=${encodeURIComponent(id)}${code}`;
}

/** The page of the player whose link was pasted, invitation code included, or null. */
export function profilePathIn(text: string): string | null {
  const pasted = new URLSearchParams(/\/profile\?(\S+)/.exec(text)?.[1]);
  const userId = pasted.get('userId');
  if (!userId) return null;
  const params = new URLSearchParams({ userId });
  const invite = pasted.get('invite');
  if (invite) params.set('invite', invite);
  return `/profile?${params}`;
}

/** Copy text, reporting success so the UI can toast honestly. */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (
      typeof navigator !== 'undefined' &&
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === 'function'
    ) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the legacy path.
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'absolute';
    area.style.left = '-9999px';
    document.body.appendChild(area);
    area.select();
    const copied = document.execCommand('copy');
    document.body.removeChild(area);
    return copied;
  } catch {
    return false;
  }
}

/** Catalogue card ids are cuids; catalog-only articles (`source:<pageId>`) have no share page. */
export function isShareableCardId(id: string): boolean {
  return /^[a-z0-9]{20,40}$/i.test(id);
}

/** Public share page for a card (`/card/<id>`, open to signed-out visitors). */
export function buildCardShareUrl(origin: string, cardId: string): string {
  return `${origin.trim().replace(/\/+$/, '')}/card/${encodeURIComponent(cardId)}`;
}

/** Public page for one player's season recap (`/recap/<code>`, open to signed-out visitors). */
export function buildRecapShareUrl(origin: string, shareCode: string): string {
  return `${origin.trim().replace(/\/+$/, '')}/recap/${encodeURIComponent(shareCode)}`;
}

export type ShareOutcome = 'shared' | 'copied' | 'cancelled' | 'failed';

/**
 * The system share sheet on touch devices, or undefined. Desktop Chrome and
 * Safari have a share dialog too, but on a desktop players expect the link
 * to be copied.
 */
export function touchShareSheet(): ((data: ShareData) => Promise<void>) | undefined {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') return undefined;
  if (typeof window === 'undefined' || !window.matchMedia?.('(pointer: coarse)').matches) {
    return undefined;
  }
  return (payload) => navigator.share(payload);
}

/**
 * Opens the share sheet on phones and tablets, otherwise copies the link.
 * Dismissing the share sheet is not an error.
 */
export async function shareLink(
  data: { title: string; text: string; url: string },
  share: ((data: ShareData) => Promise<void>) | undefined = touchShareSheet(),
  copy: (text: string) => Promise<boolean> = copyTextToClipboard,
): Promise<ShareOutcome> {
  if (share) {
    try {
      await share(data);
      return 'shared';
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return 'cancelled';
      // Fall through to copying (e.g. sharing is not allowed in this frame).
    }
  }
  return (await copy(data.url)) ? 'copied' : 'failed';
}
