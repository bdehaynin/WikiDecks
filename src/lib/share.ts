/**
 * lib/share.ts
 * ---------------------------------------------------------------------------
 * Profile sharing: URL construction plus clipboard copying with a legacy
 * fallback.
 *
 * Profiles are addressed by user id (`/profile?userId=…` — there is no
 * username route, so the builder takes the id, never the name). Copying
 * prefers the async Clipboard API and falls back to the `execCommand`
 * textarea trick for older browsers; both can fail (permissions, insecure
 * context), so callers branch on the boolean and toast accordingly.
 *
 * No I/O beyond the clipboard — the builder is pure and unit-testable.
 */

/** Direct link to a public profile, or null when inputs are unusable. */
export function buildProfileShareUrl(origin: string, userId: string): string | null {
  const base = origin.trim().replace(/\/+$/, '');
  const id = userId.trim();
  if (!base || !id) return null;
  return `${base}/profile?userId=${encodeURIComponent(id)}`;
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
