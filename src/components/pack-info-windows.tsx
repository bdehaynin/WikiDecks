'use client';

/**
 * components/pack-info-windows.tsx
 * ---------------------------------------------------------------------------
 * What the "?" bubble shows under the Standard Booster, a monthly edition
 * and the PRO pack: a few plain facts and the chance for each card. (A
 * themed pack builds its own, richer window: see `themed-packs-panel.tsx`.)
 */

import { CalendarDays, Clock, Gift, Layers, ShieldCheck, Sparkles } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

import { BOOSTER_CAP } from '@/lib/boosters';
import {
  getPack,
  OFFICIAL_DROP_WEIGHTS,
  STANDARD_BOOSTER_CARD_COUNT,
  STANDARD_BOOSTER_GUARANTEED_MINIMUM,
} from '@/lib/packs';
import { MONTHLY_PACK_CARD_COUNT, type MonthlyEdition } from '@/lib/packs/monthly';
import { TIER_LIMITS } from '@/lib/pro';
import { RARITY_LABELS } from '@/lib/scoring';

import { PackInfoButton, PackInfoSection, RarityRates, ratesFromWeights } from './pack-info-button';

const minutes = (ms: number) => ms / 60_000;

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

export function StandardPackInfoButton() {
  const minimum = RARITY_LABELS[STANDARD_BOOSTER_GUARANTEED_MINIMUM];
  return (
    <PackInfoButton packName="Standard Booster">
      {() => (
        <>
          <PackInfoSection title="What's inside">
            <Facts
              facts={[
                { Icon: Layers, text: `${STANDARD_BOOSTER_CARD_COUNT} cards per pack, free.` },
                { Icon: ShieldCheck, text: `Every pack has at least one ${minimum} or better.` },
                {
                  Icon: Clock,
                  text: `You hold up to ${BOOSTER_CAP} packs. A new one comes every ${minutes(TIER_LIMITS.FREE.freePackCooldownMs)} minutes (${minutes(TIER_LIMITS.PRO.freePackCooldownMs)} with PRO).`,
                },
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
    </PackInfoButton>
  );
}

export function MonthlyPackInfoButton({ edition }: { edition: MonthlyEdition }) {
  return (
    <PackInfoButton packName={`${edition.name} Booster`}>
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
    </PackInfoButton>
  );
}

export function ProPackInfoButton() {
  const premium = getPack('encyclopedic-vault');
  return (
    <PackInfoButton packName="PRO pack">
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
    </PackInfoButton>
  );
}
