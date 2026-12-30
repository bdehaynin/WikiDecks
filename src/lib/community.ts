/**
 * The Discord invite, set per deployment. Until it is, no page mentions Discord.
 * Only an address on Discord counts, so a typing mistake cannot send players elsewhere.
 */
export function discordInvite(raw: string | undefined): string | null {
  const url = raw?.trim() ?? '';
  return /^https:\/\/(discord\.gg|discord\.com\/invite)\/[\w-]+$/.test(url) ? url : null;
}

export const DISCORD_URL = discordInvite(process.env.NEXT_PUBLIC_DISCORD_INVITE_URL);
