import { describe, expect, it } from 'vitest';

import { discordInvite } from './community';

describe('discordInvite', () => {
  it('keeps an invite to Discord', () => {
    expect(discordInvite(' https://discord.gg/aBc-12 ')).toBe('https://discord.gg/aBc-12');
    expect(discordInvite('https://discord.com/invite/wikidecks')).toBe(
      'https://discord.com/invite/wikidecks',
    );
  });

  it('shows nothing until the invite is set, or when it is not one', () => {
    for (const raw of [undefined, '', 'soon', 'https://discord.example/abc', 'javascript:alert(1)'])
      expect(discordInvite(raw)).toBeNull();
  });
});
