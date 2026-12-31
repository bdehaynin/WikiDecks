import { describe, expect, it } from 'vitest';

import TermsPage from '@/app/legal/terms/page';
import {
  buildContractEmail,
  describePurchase,
  formatMinor,
  type ContractEmailInput,
} from '@/lib/contract-email';
import { legalBlocks, legalBlocksToHtml } from '@/lib/legal-text';
import { SALES_TERMS_VERSION, SELLER } from '@/lib/legal';

function input(overrides: Partial<ContractEmailInput> = {}): ContractEmailInput {
  return {
    kind: 'coins',
    username: 'ada',
    orderReference: 'cs_test_123',
    metadata: { bundleId: 'coins-2500', coins: '2500', termsVersion: SALES_TERMS_VERSION },
    amountTotal: 349,
    amountTax: 0,
    currency: 'usd',
    paidAt: new Date('2026-12-16T04:30:00Z'),
    appUrl: 'https://wiki-decks.com',
    ...overrides,
  };
}

describe('terms extraction', () => {
  const blocks = legalBlocks(TermsPage());

  it('keeps the page title, every numbered section and its text', () => {
    expect(blocks[0]).toEqual({ kind: 'title', text: 'Terms of Use and Sale' });
    const headings = blocks.filter((block) => block.kind === 'heading').map((block) => block.text);
    expect(headings).toContain('7. Payment and delivery');
    expect(headings).toContain('9. Cancellation and refunds');
    const all = blocks.map((block) => block.text).join('\n');
    expect(all).toContain('Within 15 days of your purchase we send you a copy of your contract');
    expect(all).toContain(SELLER.contactEmail);
  });

  it('reads inline links and bullet items as plain words', () => {
    const all = blocks.map((block) => block.text).join('\n');
    expect(all).toContain('Full details are in the legal notice.');
    expect(blocks.some((block) => block.kind === 'bullet' && block.text.includes('Settings'))).toBe(
      true,
    );
    expect(all).not.toMatch(/\s{2,}/);
  });

  it('leaves out the links between legal pages and the banner', () => {
    expect(blocks.some((block) => block.text === 'Privacy Policy')).toBe(false);
    expect(blocks.some((block) => block.text.includes('free personal project'))).toBe(false);
  });

  it('escapes text in the HTML version', () => {
    expect(legalBlocksToHtml([{ kind: 'paragraph', text: '<b>&' }])).toBe('<p>&lt;b&gt;&amp;</p>');
  });
});

describe('contract email', () => {
  it('formats minor units per currency', () => {
    expect(formatMinor(349, 'usd')).toBe('$3.49 USD');
    expect(formatMinor(500, 'jpy')).toBe('¥500 JPY');
  });

  it('describes each kind of purchase', () => {
    expect(describePurchase(input())).toBe('2,500 WikiCoins');
    expect(describePurchase(input({ coinsCredited: 5000 }))).toBe(
      '2,500 WikiCoins + 2,500 first purchase bonus',
    );
    expect(describePurchase(input({ metadata: { coins: '7000' } }))).toBe('7,000 WikiCoins');
    expect(describePurchase(input({ kind: 'packs' }))).toBe(
      'Booster Recharge (10 standard boosters + 1 PRO pack)',
    );
    expect(describePurchase(input({ kind: 'cosmetic', cosmeticName: 'Gold mat' }))).toBe(
      'Cosmetic item: Gold mat',
    );
    expect(describePurchase(input({ kind: 'pro' }))).toBe('WikiDecks PRO, monthly subscription');
  });

  it('carries what was bought, the price, the date, the reference and the terms', () => {
    const email = buildContractEmail(input());
    expect(email.subject).toBe('Your WikiDecks purchase: 2,500 WikiCoins');
    for (const part of [email.text, email.html]) {
      expect(part).toContain('2,500 WikiCoins');
      expect(part).toContain('$3.49 USD');
      expect(part).toContain('16 December 2026');
      expect(part).toContain('cs_test_123');
      expect(part).toContain(SALES_TERMS_VERSION);
      expect(part).toContain('https://wiki-decks.com/legal/terms');
      expect(part).toContain('7. Payment and delivery');
      expect(part).toContain(SELLER.contactEmail);
    }
    expect(email.text).not.toContain('Sales tax included');
  });

  it('shows tax when Stripe collected it, and the renewal for PRO', () => {
    const email = buildContractEmail(input({ kind: 'pro', amountTotal: 895, amountTax: 96 }));
    expect(email.text).toContain('Sales tax included: $0.96 USD');
    expect(email.text).toContain('Renews every month');
  });

  it('says a gift went to the friend, not to the buyer', () => {
    const gift = buildContractEmail(input({ kind: 'pro_gift', metadata: { months: '3' } }));
    expect(gift.text).toContain("Your gift was delivered to your friend's WikiDecks account");
    expect(buildContractEmail(input()).text).toContain(
      'Your purchase was delivered to your WikiDecks account',
    );
  });

  it('escapes the username in the HTML', () => {
    const email = buildContractEmail(input({ username: '<script>x</script>' }));
    expect(email.html).not.toContain('<script>x');
    expect(email.html).toContain('&lt;script&gt;');
  });
});
