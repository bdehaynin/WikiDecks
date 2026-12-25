import Link from 'next/link';

/** Beside every "not enough WikiCoins": the page whose quests and daily reward pay them. */
export function EarnCoinsLink() {
  return (
    <Link
      href="/achievements"
      className="whitespace-nowrap font-semibold text-ink-accent underline"
    >
      Earn WikiCoins
    </Link>
  );
}
