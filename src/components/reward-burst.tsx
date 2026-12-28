import { formatNumber } from '@/lib/format';

/** The "+N" that floats up from a claimed reward. */
export function RewardBurst({ amount }: { amount: number }) {
  return (
    <span
      aria-hidden
      className="pointer-events-none absolute left-1/2 top-0 animate-reward-float whitespace-nowrap text-sm font-bold text-amber-600 motion-reduce:hidden dark:text-amber-300"
    >
      +{formatNumber(amount)}
    </span>
  );
}
