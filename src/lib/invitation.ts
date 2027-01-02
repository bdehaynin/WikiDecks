export type Invitation = 'guild' | 'group' | 'profile';

/**
 * What the link of another player leads to, read from the page it opens (`callbackUrl` of the
 * sign-in form): only members see that page, so a visitor and a link preview get the form.
 */
export function invitationOf(target: string): Invitation | null {
  if (/^\/guilds\?(.*&)?invite=/.test(target)) return 'guild';
  if (/^\/battle\/group\/\w/.test(target)) return 'group';
  if (/^\/profile\?(.*&)?userId=/.test(target)) return 'profile';
  return null;
}

/** How each is announced where the link is posted. */
export const INVITATION_PREVIEW: Record<Invitation, { title: string; description: string }> = {
  guild: {
    title: 'Join my guild on WikiDecks',
    description: 'Collect cards made from Wikipedia articles and play together.',
  },
  group: {
    title: 'Join my group battle on WikiDecks',
    description: 'Play your Wikipedia cards and answer questions about them.',
  },
  profile: {
    title: 'See this player’s cards on WikiDecks',
    description: 'Collect, trade and battle with cards made from Wikipedia articles.',
  },
};
