import type { ReactNode } from 'react';

import { cardSkin } from '@/components/wiki-card';
import { tacticalQuestionsForRarity } from '@/lib/battles';
import {
  PAID_BATTLES_PER_DAY,
  PAID_BATTLES_PER_PAIR,
  REDUCED_BATTLES_PER_PAIR,
} from '@/lib/fair-play';
import { TIER_LIMITS } from '@/lib/pro';
import { RARITY_LABELS, RARITY_TIERS } from '@/lib/scoring';
import { WIKI_BATTLE_LOSS_COINS, WIKI_BATTLE_WIN_COINS } from '@/lib/wiki-battle';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="font-semibold text-ink">{title}</h3>
      {children}
    </section>
  );
}

function Points({ children }: { children: ReactNode }) {
  return <ul className="list-disc space-y-1.5 pl-5">{children}</ul>;
}

/** What a player needs for a first battle, short; the finer rules stay folded below. */
/** `quickMatch`: false while no player run by the game is there to play one. */
export function BattleRules({ quickMatch = true }: { quickMatch?: boolean }) {
  return (
    <div className="space-y-5 text-sm text-ink-secondary">
      <Section title="The battle">
        <Points>
          <li>Each player picks three cards. Your HP is the sum of their DEF.</li>
          <li>
            Take turns attacking with a card. The other player answers questions about its Wikipedia
            article, 20 seconds each.
          </li>
          <li>Each wrong answer lets part of the ATK through. No mistakes, no damage.</li>
          <li>Bring the other player to 0 HP, or have the larger share left after six attacks.</li>
        </Points>
      </Section>
      <Section title="Questions per card">
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {RARITY_TIERS.map((tier) => (
            <li
              key={tier}
              className="flex items-center justify-between gap-2 rounded-lg bg-surface-sunken px-2.5 py-2"
            >
              <span
                className={`truncate rounded-md px-1.5 py-0.5 text-[11px] font-bold ${cardSkin(tier).pill}`}
              >
                {RARITY_LABELS[tier]}
              </span>
              <span className="font-semibold tabular-nums text-ink">
                {tacticalQuestionsForRarity(tier)}
              </span>
            </li>
          ))}
        </ul>
      </Section>
      <Section title="Time and rewards">
        <Points>
          <li>You have 24 hours for each move. Run out of time and you lose.</li>
          <li>
            The winner earns {WIKI_BATTLE_WIN_COINS} WikiCoins, the loser {WIKI_BATTLE_LOSS_COINS}.
            A player who forfeits or runs out of time earns nothing.
          </li>
          <li>
            Your first {PAID_BATTLES_PER_PAIR} battles a day against the same player pay in full and
            score. The next {REDUCED_BATTLES_PER_PAIR} pay a quarter of the coins, and later ones
            are for fun. At most {PAID_BATTLES_PER_DAY} battles a day pay in full.
          </li>
        </Points>
      </Section>
      {quickMatch ? (
        <Section title="Quick match">
          <Points>
            <li>You play at once against a player run by the game.</li>
            <li>It never uses up a daily challenge.</li>
            <li>
              Your first {TIER_LIMITS.FREE.dailyPaidBotBattles} each day pay WikiCoins (
              {TIER_LIMITS.PRO.dailyPaidBotBattles} with PRO), and a win scores 100 points for your
              guild instead of 500. With PRO, wins keep scoring up to {TIER_LIMITS.PRO.dailyDuels}{' '}
              battles a day. The rest are practice.
            </li>
          </Points>
        </Section>
      ) : null}
      <Section title="Group battle">
        <Points>
          <li>3 to 300 players answer up to 15 shared questions, 15 seconds each.</li>
          <li>
            A correct answer earns 10 points, 20 if at most half got it, 30 if fewer than 10% did.
          </li>
          <li>Just for fun: no WikiCoins, no ranking.</li>
        </Points>
      </Section>
      <details className="rounded-lg bg-surface-sunken p-3">
        <summary className="cursor-pointer font-medium text-ink">The finer rules</summary>
        <div className="mt-3">
          <Points>
            <li>The three cards must be about three different articles. Each attacks once.</li>
            <li>Damage = ATK × wrong answers ÷ questions, rounded.</li>
            <li>
              After six attacks, the higher percentage of HP left wins, then the higher HP. An exact
              tie goes to the last defender.
            </li>
            <li>A forfeit before the first attack is answered pays no one.</li>
            <li>
              If the clock runs out before anyone has attacked, the battle is a draw with no reward.
              An invitation not accepted within 24 hours is cancelled.
            </li>
            <li>
              You can challenge a friend, or any player from their profile if they accept
              challenges.
            </li>
          </Points>
        </div>
      </details>
      <Section title="Players run by the game">
        <p>
          WikiDecks includes some, so there is always someone to play or trade with. They accept
          friend requests, battle challenges and trade offers that are fair to them. They never send
          messages, never appear in rankings, never bid on a lot you bid on, and never bid above the
          fair price.
        </p>
      </Section>
    </div>
  );
}
