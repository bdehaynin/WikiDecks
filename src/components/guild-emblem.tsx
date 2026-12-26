/**
 * components/guild-emblem.tsx
 * ---------------------------------------------------------------------------
 * A guild's crest when it has no uploaded icon: a shield in one of a few
 * colour pairs with a symbol, both picked from the guild's name, so the
 * same guild always wears the same crest and two guilds rarely match. It
 * replaces the plain first-letter tile.
 */

import {
  BookOpen,
  Castle,
  Compass,
  Crown,
  Feather,
  Flame,
  Gem,
  Landmark,
  Mountain,
  Rocket,
  Star,
  Swords,
  type LucideIcon,
} from 'lucide-react';

import { cn } from '@/lib/cn';

const SYMBOLS: readonly LucideIcon[] = [
  BookOpen,
  Castle,
  Compass,
  Crown,
  Feather,
  Flame,
  Gem,
  Landmark,
  Mountain,
  Rocket,
  Star,
  Swords,
];

/** [top, bottom] of the shield's gradient. */
const COLOURS: readonly [string, string][] = [
  ['#3b82f6', '#6d28d9'],
  ['#10b981', '#0f766e'],
  ['#f59e0b', '#b45309'],
  ['#ef4444', '#9f1239'],
  ['#8b5cf6', '#4338ca'],
  ['#06b6d4', '#1d4ed8'],
  ['#ec4899', '#7e22ce'],
  ['#64748b', '#1e293b'],
];

function hash(text: string): number {
  let value = 2166136261;
  for (const char of text.toLocaleLowerCase()) {
    value ^= char.codePointAt(0) ?? 0;
    value = Math.imul(value, 16777619);
  }
  return value >>> 0;
}

export function guildEmblemFor(name: string): { symbol: LucideIcon; colours: [string, string] } {
  const value = hash(name.trim() || 'guild');
  return {
    symbol: SYMBOLS[value % SYMBOLS.length]!,
    colours: COLOURS[Math.floor(value / SYMBOLS.length) % COLOURS.length]!,
  };
}

export function GuildEmblem({ name, className }: { name: string; className?: string }) {
  const { symbol: Glyph, colours } = guildEmblemFor(name);
  const id = `crest-${hash(name).toString(36)}`;
  return (
    <span
      aria-hidden
      data-guild-emblem=""
      className={cn('relative inline-grid h-10 w-10 shrink-0 place-items-center', className)}
    >
      <svg viewBox="0 0 40 44" className="absolute inset-0 h-full w-full drop-shadow-sm">
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={colours[0]} />
            <stop offset="1" stopColor={colours[1]} />
          </linearGradient>
        </defs>
        <path
          d="M20 2 L36 7 V21 C36 31 29 38 20 42 C11 38 4 31 4 21 V7 Z"
          fill={`url(#${id})`}
          stroke="rgba(255,255,255,0.55)"
          strokeWidth="1.5"
        />
        <path
          d="M20 6 L32 9.8 V21 C32 28.6 27 34 20 37.4"
          fill="none"
          stroke="rgba(255,255,255,0.18)"
          strokeWidth="3"
        />
      </svg>
      <Glyph className="relative -mt-0.5 h-[45%] w-[45%] text-white" strokeWidth={2} />
    </span>
  );
}
