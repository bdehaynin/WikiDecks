'use client';

/**
 * components/pack-info-windows.tsx
 * ---------------------------------------------------------------------------
 * What the "How does it work?" window says about the Standard Booster, a
 * monthly edition and the PRO pack when one sits in the middle of the
 * carousel: a few plain facts and the chance for each card. (A themed pack
 * builds its own, richer part: see `themed-packs-panel.tsx`.)
 */

import { CalendarDays, Clock, Gift, Layers, ShieldCheck, Sparkles } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

import {
  getPack,
  OFFICIAL_DROP_WEIGHTS,
  STANDARD_BOOSTER_CARD_COUNT,
  STANDARD_BOOSTER_GUARANTEED_MINIMUM,
} from '@/lib/packs';
import { MONTHLY_PACK_CARD_COUNT, type MonthlyEdition } from '@/lib/packs/monthly';
import { TIER_LIMITS } from '@/lib/pro';
import { RARITY_LABELS } from '@/lib/scoring';

import { PackInfoSection, RarityRates, ratesFromWeights } from './pack-info-button';
import { PackHelpContent } from './pack-help-context';

function Facts({ facts }: { facts: Array<{ Icon: LucideIcon; text: ReactNode }> }) {
  return (
    <ul className="space-y-1.5 text-sm text-ink-secondary">
      {facts.map(({ Icon, text }, index) => (
        <li key={index} className="flex items-start gap-2">
          <Icon className="mt-0.5 h-4 w-4 shrink-0 text-ink-muted" aria-hidden />
          <span>{text}</span>
        </li>
      ))}
    </ul>
  );
}

export function StandardPackHelp() {
  const minimum = RARITY_LABELS[STANDARD_BOOSTER_GUARANTEED_MINIMUM];
  return (
    <PackHelpContent name="Standard Booster">
      {() => (
        <>
          <PackInfoSection title="What's inside">
            <Facts
              facts={[
                { Icon: Layers, text: `${STANDARD_BOOSTER_CARD_COUNT} cards per pack, free.` },
                { Icon: ShieldCheck, text: `Every pack has at least one ${minimum} or better.` },
              ]}
            />
          </PackInfoSection>
          <PackInfoSection title="Chance for each card">
            <RarityRates rates={ratesFromWeights(OFFICIAL_DROP_WEIGHTS)} />
            <p className="text-xs text-ink-muted">
              Before the {minimum}-or-better guarantee, which upgrades one card if needed.
            </p>
          </PackInfoSection>
        </>
      )}
    </PackHelpContent>
  );
}

export function MonthlyPackHelp({ edition }: { edition: MonthlyEdition }) {
  return (
    <PackHelpContent name={`${edition.name} Booster`}>
      {() => (
        <PackInfoSection title="What's inside">
          <Facts
            facts={[
              {
                Icon: CalendarDays,
                text: `${MONTHLY_PACK_CARD_COUNT} cards from Wikipedia articles created in ${edition.name}.`,
              },
              {
                Icon: Sparkles,
                text: 'A card is as rare as its article is read, so this pack has no fixed odds.',
              },
              { Icon: Clock, text: 'Each edition stays on sale for three months.' },
            ]}
          />
        </PackInfoSection>
      )}
    </PackHelpContent>
  );
}

export function ProPackHelp() {
  const premium = getPack('encyclopedic-vault');
  return (
    <PackHelpContent name="PRO pack">
      {() => (
        <>
          <PackInfoSection title="What's inside">
            <Facts
              facts={[
                {
                  Icon: Layers,
                  text: `${TIER_LIMITS.PRO.proDailyPackSize} cards with boosted rarity odds.`,
                },
                { Icon: Gift, text: 'Free once every 24 hours with an active PRO membership.' },
              ]}
            />
          </PackInfoSection>
          <PackInfoSection title="Chance for each card">
            <RarityRates rates={ratesFromWeights(premium.weights)} />
          </PackInfoSection>
        </>
      )}
    </PackHelpContent>
  );
}
