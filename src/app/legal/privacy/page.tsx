import type { Metadata } from 'next';
import Link from 'next/link';

import { Bullets, LegalPage, Mail, Section } from '@/components/legal/legal-page';
import { HOST, SELLER, sellerField } from '@/lib/legal';

export const metadata: Metadata = {
  title: 'Privacy Policy',
  description: 'What personal data WikiDecks keeps, why, and how to exercise your rights.',
};

const linkClass = 'text-ink-accent underline underline-offset-2';

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy Policy" current="/legal/privacy">
      <Section title="1. Who is responsible">
        <p>
          {sellerField(SELLER.legalName)}, {sellerField(SELLER.address)}, is responsible for your
          personal information. Our privacy officer, {sellerField(SELLER.privacyOfficer)}, answers
          for how we handle it. For any question about your data, write to{' '}
          <Mail address={SELLER.contactEmail} />. We handle personal information under British
          Columbia’s Personal Information Protection Act and, for players in the European Union or
          the United Kingdom, the GDPR.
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
              the players you block, WikiCoins and each time they move, and when you were last
              active. This is the service itself (contract).
            </>,
            <>
              <strong>Messages:</strong> direct messages and guild messages you send, so that the
              people you write to can read them (contract).
            </>,
            <>
              <strong>Reports and suspensions:</strong> when someone reports a player, a message or
              a guild, we receive the reason, their note and a copy of what they report: the profile
              and trade notes, the last 10 private messages that player sent them, the guild message
              or the guild’s name and description. Only our moderators read it. If we suspend an
              account or remove something, we record why and until when (legitimate interest:
              keeping players safe).
            </>,
            <>
              <strong>Feedback:</strong> what you write to us with Send feedback, with the page you
              were on, your browser and the size of your screen (legitimate interest: fixing and
              improving the game).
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
              store a one-way hash of the address, and these counters expire within an hour. A bot
              check from Cloudflare runs on signup and sign-in (legitimate interest).
            </>,
            <>
              <strong>Errors:</strong> when a page breaks, your browser sends us the error message,
              the page and which browser it is, without your account. It goes in our host’s
              technical log for a short time, so that we can fix it (legitimate interest).
            </>,
            <>
              <strong>Visits:</strong> to know which sites, links and ads bring players, we count
              the visits and first packs that come from each one per day. These are totals and do
              not say who visited. A pack opened before you have an account keeps where you came
              from (for example “Reddit”), and so does your account if you create one, with whether
              you played the next day, within a week and seven days later. We measure this
              ourselves, share it with nobody and do not follow you on other sites (legitimate
              interest). You can object by writing to us.
            </>,
            <>
              <strong>Emails:</strong> we email you to confirm your address, to reset your password
              and to tell you if your account is suspended. We also send game notifications you can
              switch off in Settings or with the unsubscribe link in each one: when you are outbid
              or sell a card (on unless you turn them off), and streak and free-pack reminders (only
              if you turn them on). We do not send marketing emails.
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
            'Resend (sending account and notification emails).',
            'Anthropic (generates card trivia from Wikipedia content; it receives no personal data).',
            'Your browser vendor’s push service (only if you turn on notifications).',
          ]}
        />
        <p>
          Some of these providers are in the United States, so your data may be stored and processed
          outside Canada and may be accessible to authorities there under local law. For players in
          the European Union, transfers rely on the EU-US Data Privacy Framework or the European
          Commission’s standard contractual clauses. We never sell your data.
        </p>
      </Section>

      <Section title="4. How long we keep it">
        <p>
          We keep your account data while your account exists. When you delete your account in{' '}
          <Link href="/settings" className={linkClass}>
            Settings
          </Link>
          , we erase it from our database, purchase history included. One thing stays: your username
          on the cards you were the first player to pull. Write to{' '}
          <Mail address={SELLER.contactEmail} /> if you want it removed too. Stripe keeps its own
          record of your payments for as long as financial law requires. Single-use email links
          expire within 48 hours and are deleted soon after. Reports and feedback are deleted one
          year after we answer them; suspensions stay on record as long as the account exists.
        </p>
      </Section>

      <Section title="5. Cookies and local storage">
        <p>
          We only use what the site needs to work: a session cookie that keeps you signed in, a
          security cookie against forged requests, and Cloudflare’s bot check. If you open a pack
          before creating an account, a cookie remembers it for 30 days so its cards can go to your
          new account. If you join a group battle without an account, a cookie keeps your seat for a
          day, and the name you typed stays in that game’s results. Your display settings (theme,
          currency, grid size, wishlist) stay in your browser’s local storage. We count visits
          without cookies and without storing anything on your device, and there are no advertising
          or third-party analytics tools, so we do not ask for cookie consent.
        </p>
      </Section>

      <Section title="6. Your rights">
        <p>
          You can ask to see, correct, export or erase your data, to restrict or object to its use,
          and withdraw any consent at any time. Write to <Mail address={SELLER.contactEmail} />; we
          answer within 30 days.
        </p>
      </Section>

      <Section title="7. Complaints">
        <p>
          If you are unhappy with how we handled your personal information, write to our privacy
          officer at <Mail address={SELLER.contactEmail} /> and say what happened. We look into
          every complaint, tell you what we found and what we will do, and correct our practices if
          we got something wrong. If you are not satisfied with our answer, you can complain to the
          Office of the Information and Privacy Commissioner for British Columbia (oipc.bc.ca), or,
          in the European Union or the United Kingdom, to your data protection authority.
        </p>
      </Section>

      <Section title="8. Changes">
        <p>If we change this policy, we update the date at the top of this page.</p>
      </Section>
    </LegalPage>
  );
}
