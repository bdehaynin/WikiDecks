import type { Metadata } from 'next';

import { Bullets, LegalPage, Mail, Section } from '@/components/legal/legal-page';
import { HOST, SELLER, sellerField } from '@/lib/legal';

export const metadata: Metadata = {
  title: 'Legal notice',
  description: 'Who publishes WikiDecks and who hosts it.',
};

export default function LegalNoticePage() {
  return (
    <LegalPage title="Legal notice" current="/legal/notice">
      <Section title="Publisher">
        <Bullets
          items={[
            <>Name: {sellerField(SELLER.legalName)}</>,
            <>
              Status:{' '}
              {SELLER.entityType === 'company'
                ? 'company'
                : SELLER.entityType === 'individual'
                  ? 'sole proprietor'
                  : sellerField(null)}
            </>,
            <>Address: {sellerField(SELLER.address)}</>,
            <>Registration: {sellerField(SELLER.registration)}</>,
            <>Sales tax (GST/HST/PST): {sellerField(SELLER.vat)}</>,
            <>
              Contact: <Mail address={SELLER.contactEmail} />
            </>,
            <>Governing law: {sellerField(SELLER.country)}</>,
          ]}
        />
      </Section>

      <Section title="Hosting">
        <p>
          {HOST.name}, {HOST.address}.{' '}
          <a href={HOST.site} className="text-blue-400 underline underline-offset-2">
            {HOST.site.replace('https://', '')}
          </a>
        </p>
      </Section>

      <Section title="Content and trademarks">
        <p>
          Card texts and images come from English Wikipedia and Wikimedia Commons through the
          Wikimedia APIs. Wikipedia article text is available under the Creative Commons
          Attribution-ShareAlike 4.0 licence; each image keeps the author credits and licence shown
          on its source page. Wikipedia is a trademark of the Wikimedia Foundation, which is not
          affiliated with WikiDecks and does not endorse it.
        </p>
        <p>
          The WikiDecks name, logo, game rules, card layouts and software belong to the publisher,
          except where a licence says otherwise.
        </p>
        <p>
          The emblems on the themed and PRO packs are{' '}
          <a href="https://openmoji.org" className="text-blue-400 underline underline-offset-2">
            OpenMoji
          </a>{' '}
          icons by the OpenMoji project, used under the Creative Commons Attribution-ShareAlike 4.0
          licence; the pack artwork made with them is shared under the same licence. The pack
          lettering uses the Fredoka typeface, under the SIL Open Font License.
        </p>
      </Section>

      <Section title="Reporting content">
        <p>
          To report content that is unlawful or infringes your rights (a card image, a username, a
          message), write to <Mail address={SELLER.contactEmail} /> with the page address and the
          reason. We remove content that is clearly unlawful as soon as we are told about it.
        </p>
      </Section>
    </LegalPage>
  );
}
