import type { Metadata } from 'next';
import Link from 'next/link';

import { Bullets, LegalPage, Mail, Section } from '@/components/legal/legal-page';
import { SELLER, sellerField } from '@/lib/legal';
import { BOOSTER_CAP } from '@/lib/boosters';
import { PRO_PRICE_USD_MONTHLY, TIER_LIMITS } from '@/lib/pro';
import { giftDurationLabel, PRO_GIFT_OPTIONS } from '@/lib/pro-gifts';
import {
  COIN_BUNDLES,
  FIRST_PURCHASE_BUNDLE_ID,
  firstPurchaseBonus,
  PACK_RECHARGE_PACKS,
  PACK_RECHARGE_PRICE_CENTS,
  PACK_RECHARGE_PRO_PACKS,
} from '@/lib/products';

export const metadata: Metadata = {
  title: 'Terms of Use and Sale',
  description: 'The rules for playing WikiDecks and buying WikiCoins, boosters and PRO.',
};

function usd(cents: number): string {
  return `US$${(cents / 100).toFixed(2)}`;
}

export default function TermsPage() {
  return (
    <LegalPage title="Terms of Use and Sale" current="/legal/terms">
      <Section title="1. Who we are">
        <p>
          WikiDecks (wiki-decks.com) is published by {sellerField(SELLER.legalName)},{' '}
          {sellerField(SELLER.address)} (registration: {sellerField(SELLER.registration)}). You can
          reach us at <Mail address={SELLER.contactEmail} />. Full details are in the{' '}
          <Link href="/legal/notice" className="text-ink-accent underline underline-offset-2">
            legal notice
          </Link>
          .
        </p>
      </Section>

      <Section title="2. These terms">
        <p>
          These terms apply when you create an account, play WikiDecks, or buy digital content on
          it. By creating an account you accept the rules of use (sections 3 to 5). Before your
          first purchase, and whenever the sale terms change, we ask you to accept the sale terms
          (sections 6 to 10) by ticking a box. The version you accepted is the one that applies to
          your purchase.
        </p>
      </Section>

      <Section title="3. Your account">
        <Bullets
          items={[
            'Give a real email address you can read: we use it to confirm your account and to reset your password.',
            'Keep your password to yourself. You are responsible for what happens on your account.',
            'One person, one account. Accounts are personal and may not be sold or transferred.',
            'You must be at least 16 years old to create an account.',
            'If you are a minor where you live, you need the permission of a parent or guardian to create an account and to buy anything.',
            <>
              You can delete your account at any time in{' '}
              <Link href="/settings" className="text-ink-accent underline underline-offset-2">
                Settings
              </Link>
              . Deleting it erases your collection and WikiCoins and cannot be undone.
            </>,
          ]}
        />
      </Section>

      <Section title="4. Fair play">
        <p>You agree not to:</p>
        <Bullets
          items={[
            'use bots, scripts or exploits, or automate play;',
            'create several accounts to collect free rewards or to trade with yourself;',
            'buy, sell or trade WikiDecks accounts, cards or WikiCoins for real money outside the game;',
            'harass other players, or post offensive or unlawful usernames, messages or content;',
            'try to break, overload or get around the security of the service.',
          ]}
        />
        <p>
          If you break these rules we may warn you, remove content, reverse items obtained unfairly,
          or suspend or close the account. Where the law requires it, we tell you why and you can
          answer.
        </p>
      </Section>

      <Section title="5. Cards, WikiCoins and other in-game items">
        <p>
          Cards, WikiCoins, boosters, cosmetics and other in-game items are a licence to use digital
          content inside WikiDecks. They are not money, have no cash value, cannot be refunded or
          exchanged for money (except as section 9 says), and only exist inside the game. Card
          statistics come from live Wikipedia data and may change. We may adjust the game, its
          economy and its rewards over time; we will not take away content you bought without a
          valid reason such as a refund, fraud or a breach of these terms.
        </p>
      </Section>

      <Section title="6. What we sell and at what price">
        <Bullets
          items={[
            ...COIN_BUNDLES.map((bundle) => (
              <>
                {bundle.label}: {usd(bundle.priceCents)}, one-time payment.
                {bundle.id === FIRST_PURCHASE_BUNDLE_ID
                  ? ` If it is your first WikiCoin purchase, you get ${firstPurchaseBonus(bundle.id, bundle.coins, true).toLocaleString('en-US')} more, once per player.`
                  : null}
              </>
            )),
            <>
              Booster recharge ({PACK_RECHARGE_PACKS} boosters and {PACK_RECHARGE_PRO_PACKS} PRO
              pack of {TIER_LIMITS.PRO.proDailyPackSize} cards): {usd(PACK_RECHARGE_PRICE_CENTS)},
              one-time payment. You can hold {BOOSTER_CAP} boosters at most: any above that are not
              added.
            </>,
            <>
              WikiDecks PRO: US${PRO_PRICE_USD_MONTHLY.toFixed(2)} per month, renewed every month
              until you cancel (section 8).
            </>,
            <>
              WikiDecks PRO as a gift for a friend:{' '}
              {PRO_GIFT_OPTIONS.map(
                (option) => `${giftDurationLabel(option.months)} ${usd(option.priceCents)}`,
              ).join(', ')}
              , one-time payment, never renewed (section 8).
            </>,
          ]}
        />
        <p>
          Prices are set in US dollars, not Canadian dollars. If you choose another currency, the
          exact amount in that currency is shown before you pay and is the amount charged. Sales tax
          (GST/HST/PST): {sellerField(SELLER.vat)}. The payment page shows the itemized price, any
          tax and the total before you pay, and that total is what you are charged. There are no
          other fees from us; your bank may charge its own fees for a foreign-currency payment.
        </p>
      </Section>

      <Section title="7. Payment and delivery">
        <p>
          Payments are handled by Stripe. Your card details go to Stripe directly; we never see or
          store them. Your order is complete when Stripe confirms the payment, and that is the date
          of the contract. The content is delivered to your WikiDecks account straight away, usually
          within seconds; this is the supply date. If it has not arrived within an hour, write to{' '}
          <Mail address={SELLER.contactEmail} />.
        </p>
        <p>
          You can review these terms in full before you pay, and you can read or save them on this
          page at any time. Within 15 days of your purchase we send you a copy of your contract
          (what you bought, the price, the date and these terms) by email; you can also ask for one
          at <Mail address={SELLER.contactEmail} />.
        </p>
      </Section>

      <Section title="8. WikiDecks PRO subscription">
        <p>
          PRO starts when the first payment is confirmed and renews automatically every month on the
          same day, at the price shown when you subscribed. If the price changes, we tell you before
          it applies so you can cancel first. You can cancel at any time in Settings (Manage
          billing). Cancelling stops future payments; PRO stays active until the end of the month
          already paid.
        </p>
        <p>
          You can also buy PRO as a gift for a player on your friends list, for 1, 3, 6 or 12
          months. A gift is a single payment and never renews. It starts on your friend&apos;s
          account as soon as the payment is confirmed (after any gift they already have), and cannot
          be gifted to a player who already pays for PRO. The gift belongs to your friend and cannot
          be moved to another account. If the payment is refunded or disputed, the gifted time is
          removed from your friend&apos;s account.
        </p>
      </Section>

      <Section title="9. Cancellation and refunds">
        <p>
          Purchases of digital content are final once the content is delivered, except as this
          section says. You keep your legal rights if the content is faulty or not delivered: write
          to <Mail address={SELLER.contactEmail} /> and we will deliver it again or refund you. We
          may also refund a purchase at our discretion, for example after a payment error.
        </p>
        <p>
          If you are a consumer in British Columbia, the Business Practices and Consumer Protection
          Act gives you rights that these terms cannot take away. For example, you may cancel if we
          did not give you the required information before the sale, did not send you a copy of the
          contract, or did not deliver within 30 days of the supply date. To cancel, write to{' '}
          <Mail address={SELLER.contactEmail} />. After a valid cancellation we refund you in full,
          in the way you paid, within 15 days of your notice.
        </p>
        <p>
          If you are a consumer in the European Union or the United Kingdom, you normally have 14
          days to withdraw from an online purchase. For digital content delivered immediately, this
          right ends once delivery starts, provided you agreed to immediate delivery and
          acknowledged losing the right. Before your first purchase we ask for that agreement with a
          box you tick yourself (Directive 2011/83/EU, art. 16(m)). Without it, we do not take your
          payment.
        </p>
        <p>
          When a payment is refunded or disputed with your bank, we take back what it bought (the
          WikiCoins or boosters still on the account, and any item bought with it). If they were
          already spent, new purchases on the account are paused until the matter is settled.
        </p>
      </Section>

      <Section title="10. Availability and liability">
        <p>
          We work to keep WikiDecks available, but we cannot promise it will always run without
          interruption or error. Nothing in these terms limits liability that the law does not allow
          us to limit, nor your rights as a consumer. Otherwise, our liability for a purchase is
          limited to the amount you paid for it.
        </p>
      </Section>

      <Section title="11. Changes">
        <p>
          We may update these terms, for example when the game changes or the law requires it. We
          show the date of the current version at the top. Changes to the sale terms only apply to
          purchases made after you accept them.
        </p>
      </Section>

      <Section title="12. Law, complaints and disputes">
        <p>
          These terms are governed by the laws of {sellerField(SELLER.country)}, including the
          federal laws of Canada that apply there. If you are a consumer, you also keep the
          protection of the mandatory rules of the province or country where you live. If something
          goes wrong, write to <Mail address={SELLER.contactEmail} /> first: we answer every
          complaint.
          {SELLER.consumerMediator ? (
            <>
              {' '}
              If we cannot settle it together, you can refer it free of charge to our consumer
              mediator: {SELLER.consumerMediator}.
            </>
          ) : null}{' '}
          If you live in British Columbia, you can also contact Consumer Protection BC
          (consumerprotectionbc.ca). You can also go to the competent courts.
        </p>
      </Section>
    </LegalPage>
  );
}
