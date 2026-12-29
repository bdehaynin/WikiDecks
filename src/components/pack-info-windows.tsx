'use client';

/**
 * components/pack-info-windows.tsx
 * ---------------------------------------------------------------------------
 * What the "How does it work?" window says about the Standard Booster, a
 * monthly edition and the PRO pack when one sits in the middle of the
 * carousel: a few plain facts and the chance for each card. (A themed pack
 * builds its own, richer part: see `themed-packs-panel.tsx`.)
 */

import {
  CalendarDays,
  Clock,
  Crown,
  Gift,
  Layers,
  PackagePlus,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';

import { getCatalogue } from '@/lib/api-client';

import {
  getPack,
  OFFICIAL_DROP_WEIGHTS,
  STANDARD_BOOSTER_CARD_COUNT,
  STANDARD_BOOSTER_GUARANTEED_MINIMUM,
} from '@/lib/packs';
import { MONTHLY_PACK_CARD_COUNT, type MonthlyEdition } from '@/lib/packs/monthly';
import { TIER_LIMITS } from '@/lib/pro';
import { PACK_RECHARGE_PRO_PACKS } from '@/lib/products';
import { RARITY_LABELS } from '@/lib/scoring';

import {
  PackInfoSection,
  RarityRates,
  ratesFromWeights,
  TopPulls,
  type PreviewCard,
} from './pack-info-button';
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

/** How many Legendary cards the window shows. */
const LEGENDARY_PREVIEW = 3;
/** Cards read around a random spot of the catalogue to pick them from. */
const LEGENDARY_WINDOW = 24;

/**
 * A few Legendary cards the PRO pack can hold (it draws from the whole
 * catalogue), picked at random so the window changes from one
 * visit to the next. Cards without a picture, or blurred as sensitive, are
 * left out. The first read gives the Legendary count; the second reads a
 * random stretch of it.
 */
function LegendaryPreview() {
  const [cards, setCards] = useState<PreviewCard[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const first = await getCatalogue({ rarity: 'LEGENDARY', limit: LEGENDARY_WINDOW });
      const count = first.countByRarity.LEGENDARY ?? first.totalCount;
      const offset = Math.floor(Math.random() * Math.max(0, count - LEGENDARY_WINDOW));
      const page =
        offset > 0
          ? await getCatalogue({ rarity: 'LEGENDARY', limit: LEGENDARY_WINDOW, offset })
          : first;
      const pool = page.cards.filter((card) => !card.isSensitive && card.imageUrl);
      for (let index = pool.length - 1; index > 0; index -= 1) {
        const target = Math.floor(Math.random() * (index + 1));
        [pool[index], pool[target]] = [pool[target]!, pool[index]!];
      }
      return pool.slice(0, LEGENDARY_PREVIEW);
    })()
      .then((picked) => {
        if (!cancelled) setCards(picked);
      })
      .catch(() => {
        // The window still tells the odds without the preview.
        if (!cancelled) setCards([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);
  if (!cards || cards.length === 0) return null;
  return (
    <PackInfoSection
      title="Legendary cards"
      icon={<Crown className="h-4 w-4 text-amber-500" aria-hidden />}
    >
      <TopPulls cards={cards} />
    </PackInfoSection>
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
          <LegendaryPreview />
          <PackInfoSection title="What's inside">
            <Facts
              facts={[
                {
                  Icon: Layers,
                  text: `${TIER_LIMITS.PRO.proDailyPackSize} cards with boosted rarity odds.`,
                },
                { Icon: Gift, text: 'Free once every 24 hours with an active PRO membership.' },
                {
                  Icon: PackagePlus,
                  text: `${PACK_RECHARGE_PRO_PACKS} comes with every Booster Recharge, with or without PRO.`,
                },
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
