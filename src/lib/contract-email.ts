/**
 * lib/contract-email.ts
 * ---------------------------------------------------------------------------
 * The emailed copy of the contract sent after each real-money purchase.
 *
 * Section 7 of the Terms of Sale promises, within 15 days of a purchase, a
 * copy of the contract "(what you bought, the price, the date and these
 * terms) by email". British Columbia's Business Practices and Consumer
 * Protection Act also lets a consumer cancel when no copy was sent. This
 * module only builds the message; `lib/server/purchase-receipts.ts` sends it
 * once per Checkout Session from the Stripe webhook.
 *
 * The terms are taken from the /legal/terms page itself (see
 * `lib/legal-text.ts`), so the email always carries the same words.
 */

import TermsPage from '@/app/legal/terms/page';
import { legalBlocks, legalBlocksToHtml, legalBlocksToText, escapeHtml } from '@/lib/legal-text';
import { SALES_TERMS_VERSION, SELLER, sellerField } from '@/lib/legal';
import { giftDurationLabel } from '@/lib/pro-gifts';
import {
  getCoinBundle,
  PACK_RECHARGE_LABEL,
  PACK_RECHARGE_PACKS,
  PACK_RECHARGE_PRO_PACKS,
} from '@/lib/products';
import { emailDocument } from '@/lib/email-document';

export type PurchaseKind = 'coins' | 'packs' | 'cosmetic' | 'pro' | 'pro_gift';

export interface ContractEmailInput {
  kind: PurchaseKind;
  username: string;
  /** `checkout.session.id`, shown as the order reference. */
  orderReference: string;
  /** Stripe metadata, read for the coin bundle and accepted terms version. */
  metadata: Record<string, string>;
  /** Name of the cosmetic item, for `kind: 'cosmetic'`. */
  cosmeticName?: string | null;
  /** Coins really credited, for `kind: 'coins'`: more than the bundle on a first purchase. */
  coinsCredited?: number | null;
  /** Amount charged and tax, in the currency's smallest unit. */
  amountTotal: number;
  amountTax: number;
  currency: string;
  /** When Stripe confirmed the payment: the date of the contract. */
  paidAt: Date;
  /** Origin of the site, e.g. https://wiki-decks.com */
  appUrl: string;
}

export interface ContractEmail {
  subject: string;
  text: string;
  html: string;
}

/** Format an amount given in the currency's smallest unit (cents, yen...). */
export function formatMinor(amount: number, currency: string): string {
  const code = currency.toUpperCase();
  let formatter: Intl.NumberFormat;
  try {
    formatter = new Intl.NumberFormat('en-US', { style: 'currency', currency: code });
  } catch {
    return `${(amount / 100).toFixed(2)} ${code}`;
  }
  const digits = formatter.resolvedOptions().maximumFractionDigits ?? 2;
  return `${formatter.format(amount / 10 ** digits)} ${code}`;
}

export function formatContractDate(date: Date): string {
  return `${new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'UTC',
  }).format(date)} UTC`;
}

/** Plain description of what the player bought. */
export function describePurchase(input: ContractEmailInput): string {
  switch (input.kind) {
    case 'coins': {
      const bundle = getCoinBundle(input.metadata.bundleId ?? '');
      const coins = bundle?.coins ?? Number.parseInt(input.metadata.coins ?? '', 10);
      if (!Number.isInteger(coins) || coins <= 0) return 'WikiCoins';
      const label = `${coins.toLocaleString('en-US')} WikiCoins`;
      const bonus = (input.coinsCredited ?? coins) - coins;
      return bonus > 0 ? `${label} + ${bonus.toLocaleString('en-US')} first purchase bonus` : label;
    }
    case 'packs':
      return `${PACK_RECHARGE_LABEL} (${PACK_RECHARGE_PACKS} standard boosters + ${PACK_RECHARGE_PRO_PACKS} PRO pack)`;
    case 'cosmetic':
      return input.cosmeticName ? `Cosmetic item: ${input.cosmeticName}` : 'Cosmetic item';
    case 'pro':
      return 'WikiDecks PRO, monthly subscription';
    case 'pro_gift': {
      const months = Number.parseInt(input.metadata.months ?? '', 10);
      const length = Number.isInteger(months) && months > 0 ? giftDurationLabel(months) : 'PRO';
      return `WikiDecks PRO gift, ${length} for a friend (one-time payment, never renewed)`;
    }
  }
}

export function buildContractEmail(input: ContractEmailInput): ContractEmail {
  const item = describePurchase(input);
  const price = formatMinor(input.amountTotal, input.currency);
  const termsVersion = input.metadata.termsVersion || SALES_TERMS_VERSION;
  const termsUrl = `${input.appUrl}/legal/terms`;

  const order: Array<[string, string]> = [
    ['What you bought', item],
    ['Price paid', price],
    ...(input.amountTax > 0
      ? ([['Sales tax included', formatMinor(input.amountTax, input.currency)]] as Array<
          [string, string]
        >)
      : []),
    ['Date of the contract', formatContractDate(input.paidAt)],
    ['Order reference', input.orderReference],
    ['Terms of Sale version', termsVersion],
  ];
  if (input.kind === 'pro') {
    order.push([
      'Renewal',
      `Renews every month at ${price} until you cancel in Settings (Manage subscription).`,
    ]);
  }

  const seller: Array<[string, string]> = [
    ['Seller', sellerField(SELLER.legalName)],
    ['Address', sellerField(SELLER.address)],
    ['Registration', sellerField(SELLER.registration)],
    ['Contact', sellerField(SELLER.contactEmail)],
  ];

  const intro =
    'Thank you for your purchase. This email is your copy of the contract: what you bought, the price, the date and the Terms of Sale that apply. Please keep it.';
  // A gift goes to the friend's account, not the buyer's.
  const delivered =
    input.kind === 'pro_gift'
      ? "Your gift was delivered to your friend's WikiDecks account"
      : 'Your purchase was delivered to your WikiDecks account';
  const delivery = `${delivered} when the payment was confirmed. If anything is missing, or if you have a question about this purchase, write to the contact address below.`;

  const terms = legalBlocks(TermsPage());

  const text = [
    `Hi ${input.username},`,
    '',
    intro,
    '',
    'YOUR ORDER',
    ...order.map(([label, value]) => `${label}: ${value}`),
    '',
    delivery,
    '',
    'SELLER',
    ...seller.map(([label, value]) => `${label}: ${value}`),
    '',
    `The terms below are also published at ${termsUrl}`,
    '',
    legalBlocksToText(terms),
  ].join('\n');

  const rows = (entries: Array<[string, string]>) =>
    entries
      .map(
        ([label, value]) =>
          `<tr><td style="padding:4px 12px 4px 0;color:#94a3b8;vertical-align:top;white-space:nowrap">${escapeHtml(label)}</td><td style="padding:4px 0;overflow-wrap:anywhere;word-break:break-word">${escapeHtml(value)}</td></tr>`,
      )
      .join('');

  const html = emailDocument(
    600,
    `<p style="font-size:18px;font-weight:700;margin:0 0 24px">WikiDecks</p>
<p style="margin:0 0 12px">Hi ${escapeHtml(input.username)},</p>
<p style="margin:0 0 24px">${escapeHtml(intro)}</p>
<h1 style="font-size:16px;margin:0 0 8px">Your order</h1>
<table style="border-collapse:collapse;margin:0 0 16px">${rows(order)}</table>
<p style="margin:0 0 24px">${escapeHtml(delivery)}</p>
<h1 style="font-size:16px;margin:0 0 8px">Seller</h1>
<table style="border-collapse:collapse;margin:0 0 24px">${rows(seller)}</table>
<p style="margin:0 0 16px">The terms below are also published at <a href="${escapeHtml(termsUrl)}" style="color:#60a5fa">${escapeHtml(termsUrl)}</a>.</p>
<div style="border-top:1px solid #334155;padding-top:16px;font-size:13px;color:#cbd5e1">
${legalBlocksToHtml(terms)}
</div>`,
    'font-size:14px;line-height:1.6',
  );

  return {
    subject: `Your WikiDecks purchase: ${item}`,
    text,
    html,
  };
}
