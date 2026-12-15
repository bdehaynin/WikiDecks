import type { Metadata } from 'next';
import Link from 'next/link';

import { Bullets, LegalPage, Mail, Section } from '@/components/legal/legal-page';
import { HOST, SELLER, sellerField } from '@/lib/legal';

export const metadata: Metadata = {
  title: 'Privacy Policy',
  description: 'What personal data WikiDecks keeps, why, and how to exercise your rights.',
};

const linkClass = 'text-blue-400 underline underline-offset-2';

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy Policy" current="/legal/privacy">
      <Section title="1. Who is responsible">
        <p>
          The controller of your personal data is {sellerField(SELLER.legalName)},{' '}
          {sellerField(SELLER.address)}. For any question about your data, write to{' '}
          <Mail address={SELLER.contactEmail} />.
        </p>
      </Section>

      <Section title="2. What we keep and why">
        <Bullets
          items={[
            <>
              <strong>Account:</strong> your email address, username and password (stored only as a
              salted hash we cannot read back). If you sign in with Google, the name and profile
              picture Google shares. We need these to run your account (contract).
            </>,
            <>
              <strong>Game data:</strong> your collection, decks, matches, trades, guild membership,
              WikiCoins and when you were last active. This is the service itself (contract).
            </>,
            <>
              <strong>Messages:</strong> direct messages and guild messages you send, so that the
              people you write to can read them (contract).
            </>,
            <>
              <strong>Public profile:</strong> your username, showcase and stats are visible to
              other players unless you make your profile private in Settings.
            </>,
            <>
              <strong>Purchases:</strong> what you bought, when, and the Stripe customer reference.
              Stripe holds your payment details; we never see your card number (contract, and
              accounting obligations).
            </>,
            <>
              <strong>Notifications:</strong> if you turn on push notifications, the push address
              your browser gives us, until you turn them off (consent).
            </>,
            <>
              <strong>Security:</strong> to stop abuse we count requests per IP address, but we only
              store a one-way hash of the address, and these counters expire within an hour. A
              bot check from Cloudflare runs on signup and sign-in (legitimate interest).
            </>,
            <>
              <strong>Emails:</strong> we email you to confirm your address and to reset your
              password. We do not send marketing emails.
            </>,
          ]}
        />
      </Section>

      <Section title="3. Who processes it for us">
        <p>We share data only with the providers that run the service, and only what they need:</p>
        <Bullets
          items={[
            `${HOST.name} (United States): hosting.`,
            'Neon (database hosting).',
            'Stripe (payments, refunds and fraud checks).',
            'Cloudflare (bot check on signup and sign-in).',
            'Google (only if you choose to sign in with Google).',
            'Resend (sending account emails).',
            'Anthropic (generates card trivia from Wikipedia content; it receives no personal data).',
            'Your browser vendor’s push service (only if you turn on notifications).',
          ]}
        />
        <p>
          Some of these providers are in the United States. Transfers rely on the EU-US Data
          Privacy Framework or the European Commission’s standard contractual clauses. We never sell
          your data.
        </p>
      </Section>

      <Section title="4. How long we keep it">
        <p>
          We keep your account data while your account exists. When you delete your account in{' '}
          <Link href="/settings" className={linkClass}>
            Settings
          </Link>
          , we erase it from our database, purchase history included. Stripe keeps its own record
          of your payments for as long as financial law requires. Single-use email links expire
          within 48 hours and are deleted soon after.
        </p>
      </Section>

      <Section title="5. Cookies and local storage">
        <p>
          We only use what the site needs to work: a session cookie that keeps you signed in, a
          security cookie against forged requests, and Cloudflare’s bot check. Your display settings
          (theme, currency, grid size, wishlist) stay in your browser’s local storage. There is no
          advertising or analytics tracking, so we do not ask for cookie consent.
        </p>
      </Section>

      <Section title="6. Your rights">
        <p>
          You can ask to see, correct, export or erase your data, to restrict or object to its use,
          and withdraw any consent at any time. Write to <Mail address={SELLER.contactEmail} />; we
          answer within one month. You can also complain to your data protection authority (in
          France, the CNIL).
        </p>
      </Section>

      <Section title="7. Changes">
        <p>
          If we change this policy, we update the date at the top of this page.
        </p>
      </Section>
    </LegalPage>
  );
}
