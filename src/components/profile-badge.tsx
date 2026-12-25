import {
  ArrowLeftRight,
  Coins,
  Gavel,
  Globe,
  Layers,
  Star,
  Swords,
  Users,
  type LucideIcon,
} from 'lucide-react';

import { cn } from '@/lib/cn';
import { formatNumber } from '@/lib/format';
import { badgeInfo, type BadgeKind, type PinnedBadge } from '@/lib/profile-customization';

/** Fixed deep colours: the white icon reads on them in both themes. */
const LOOK: Record<BadgeKind, { icon: LucideIcon; color: string }> = {
  world_first: { icon: Globe, color: '#0369a1' },
  legendary: { icon: Star, color: '#8a5600' },
  collection: { icon: Layers, color: '#a31b68' },
  trading: { icon: ArrowLeftRight, color: '#1f7349' },
  battles: { icon: Swords, color: '#b91c1c' },
  auctions: { icon: Gavel, color: '#4f33d8' },
  wealth: { icon: Coins, color: '#a1460b' },
  guild: { icon: Users, color: '#334155' },
};

export function BadgeMedal({ kind, className }: { kind: BadgeKind; className?: string }) {
  const { icon: Icon, color } = LOOK[kind];
  return (
    <span
      aria-hidden
      style={{ backgroundColor: color }}
      className={cn(
        'flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-white ring-2 ring-white/70',
        className,
      )}
    >
      <Icon className="h-[55%] w-[55%]" />
    </span>
  );
}

/** The pinned badges under a player's name. */
export function ProfileBadges({ badges }: { badges: readonly PinnedBadge[] }) {
  const shown = badges.flatMap((badge) => {
    const info = badgeInfo(badge.code);
    return info ? [{ ...info, count: badge.count ?? 0 }] : [];
  });
  if (shown.length === 0) return null;
  return (
    <ul aria-label="Badges" className="flex flex-wrap gap-2">
      {shown.map((badge) => (
        <li
          key={badge.code}
          title={badge.description}
          className="flex items-center gap-2 rounded-full bg-surface-sunken py-1 pl-1 pr-3 text-sm font-semibold text-ink ring-1 ring-inset ring-surface-border"
        >
          <BadgeMedal kind={badge.kind} />
          {badge.name}
          {badge.count > 1 ? (
            <span className="font-mono text-xs tabular-nums text-ink-muted">
              ×{formatNumber(badge.count)}
            </span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
