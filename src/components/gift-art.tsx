/**
 * components/gift-art.tsx
 * ---------------------------------------------------------------------------
 * Original WikiDecks artwork for gifted PRO: a gold gift box tied with a
 * violet ribbon (the PRO amber/violet pairing of `ProCard`), collectible
 * cards fanned out of the lid, falling snow, and a gift tag ("3 months PRO,
 * for: your friend"). Pure SVG, no assets. The background is transparent:
 * the holographic PRO panel behind it carries the theme.
 */

export function GiftArt({
  months = 3,
  forLabel = 'your friend',
  className,
}: {
  months?: number;
  forLabel?: string;
  className?: string;
}) {
  const duration = months === 12 ? '1 year' : `${months} month${months === 1 ? '' : 's'}`;
  const snow = [
    [34, 30, 2.2],
    [70, 96, 1.6],
    [120, 22, 1.8],
    [300, 34, 2.4],
    [352, 70, 1.6],
    [392, 26, 2],
    [404, 120, 1.4],
    [20, 150, 1.8],
    [256, 18, 1.4],
    [380, 168, 2.2],
  ] as const;
  return (
    <svg
      viewBox="0 0 420 230"
      role="img"
      aria-label={`A gift box with a tag: ${duration} of PRO, for ${forLabel}`}
      className={className}
    >
      <defs>
        <radialGradient id="gift-glow" cx="50%" cy="52%" r="44%">
          <stop offset="0%" stopColor="#fbbf24" stopOpacity="0.4" />
          <stop offset="100%" stopColor="#fbbf24" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="gift-box" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#fde68a" />
          <stop offset="100%" stopColor="#f59e0b" />
        </linearGradient>
        <linearGradient id="gift-lid" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#fef3c7" />
          <stop offset="100%" stopColor="#fbbf24" />
        </linearGradient>
        <linearGradient id="gift-ribbon" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#a78bfa" />
          <stop offset="100%" stopColor="#7c3aed" />
        </linearGradient>
        <linearGradient id="gift-chip" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#f59e0b" />
          <stop offset="100%" stopColor="#7c3aed" />
        </linearGradient>
      </defs>

      <rect width="420" height="230" fill="url(#gift-glow)" />
      {snow.map(([x, y, r]) => (
        <circle
          key={`${x}-${y}`}
          cx={x}
          cy={y}
          r={r}
          className="fill-violet-400/50 dark:fill-white/70"
        />
      ))}

      {/* Cards fanned out of the box. */}
      <g transform="translate(150 70) rotate(-16)">
        <rect width="46" height="64" rx="6" fill="#f8fafc" stroke="#cbd5e1" />
        <rect x="5" y="5" width="36" height="30" rx="3" fill="#fda4af" />
        <rect x="5" y="40" width="28" height="4" rx="2" fill="#94a3b8" />
        <rect x="5" y="48" width="20" height="4" rx="2" fill="#cbd5e1" />
      </g>
      <g transform="translate(188 52) rotate(4)">
        <rect width="46" height="64" rx="6" fill="#f8fafc" stroke="#cbd5e1" />
        <rect x="5" y="5" width="36" height="30" rx="3" fill="#c4b5fd" />
        <rect x="5" y="40" width="28" height="4" rx="2" fill="#94a3b8" />
        <rect x="5" y="48" width="20" height="4" rx="2" fill="#cbd5e1" />
      </g>
      <g transform="translate(228 64) rotate(20)">
        <rect width="46" height="64" rx="6" fill="#f8fafc" stroke="#fbbf24" strokeWidth="2" />
        <rect x="5" y="5" width="36" height="30" rx="3" fill="#fcd34d" />
        <path d="M23 12 l4 8 9 1 -7 6 2 9 -8 -5 -8 5 2 -9 -7 -6 9 -1z" fill="#fff" opacity="0.9" />
        <rect x="5" y="40" width="28" height="4" rx="2" fill="#94a3b8" />
      </g>

      {/* Box. */}
      <rect x="128" y="120" width="164" height="96" rx="10" fill="url(#gift-box)" />
      <rect x="120" y="104" width="180" height="26" rx="8" fill="url(#gift-lid)" />
      <rect x="198" y="104" width="24" height="112" fill="url(#gift-ribbon)" />
      <rect x="120" y="112" width="180" height="10" fill="url(#gift-ribbon)" opacity="0.9" />
      {/* Bow. */}
      <path d="M210 106 C188 80 160 86 172 104 C178 112 196 110 210 106z" fill="#8b5cf6" />
      <path d="M210 106 C232 80 260 86 248 104 C242 112 224 110 210 106z" fill="#7c3aed" />
      <circle cx="210" cy="106" r="8" fill="#a78bfa" />

      {/* Tag on a string. */}
      <path
        d="M262 132 C280 138 290 144 296 152"
        className="stroke-violet-400 dark:stroke-violet-200"
        strokeWidth="1.5"
        fill="none"
      />
      <g transform="translate(284 136) rotate(7)">
        <rect width="108" height="70" rx="10" fill="#fffbeb" stroke="#f59e0b" strokeWidth="1.5" />
        <circle cx="12" cy="14" r="4" fill="#4c1d95" />
        <rect x="58" y="8" width="40" height="18" rx="9" fill="url(#gift-chip)" />
        <text
          x="78"
          y="21"
          textAnchor="middle"
          fontSize="11"
          fontWeight="800"
          fill="#fff"
          fontFamily="inherit"
        >
          PRO
        </text>
        <text
          x="12"
          y="44"
          fontSize="16"
          fontWeight="900"
          fill="#1e1b4b"
          fontFamily="var(--font-outfit), inherit"
        >
          {duration}
        </text>
        <text x="12" y="60" fontSize="10" fill="#475569" fontFamily="inherit">
          For: {forLabel}
        </text>
      </g>
    </svg>
  );
}

/**
 * The PRO "special printing" treatment from `ProCard` (standard-boosters-
 * panel.tsx), shared by the gift popups so they read as the same product:
 * pearly amber/violet on the light theme, deep violet on the dark theme.
 */
export const PRO_HOLO_SURFACE =
  'bg-gradient-to-br from-amber-100 via-rose-50 to-violet-100 dark:from-[#1b1530] dark:via-[#241a3d] dark:to-[#120f22]';

/** The foil sweep laid over a PRO holo surface. */
export const PRO_FOIL =
  'pointer-events-none absolute inset-0 !mt-0 bg-[linear-gradient(115deg,transparent_30%,rgba(217,119,6,.18)_45%,rgba(124,58,237,.18)_50%,rgba(217,119,6,.18)_55%,transparent_70%)] bg-[length:200%_100%] motion-safe:animate-foil dark:bg-[linear-gradient(115deg,transparent_30%,rgba(252,211,77,.18)_45%,rgba(196,181,253,.22)_50%,rgba(252,211,77,.18)_55%,transparent_70%)]';

/** The PRO call to action ("Subscribe to PRO" in `ProCard`). */
export const PRO_CTA =
  'relative flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-amber-500 to-violet-600 px-4 py-3.5 text-center text-base font-bold text-white transition-transform hover:scale-[1.01] disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:scale-100';

/** Small amber/violet pill (badges, discounts). */
export const PRO_PILL =
  'inline-flex items-center gap-1.5 rounded-full bg-gradient-to-r from-amber-400/20 to-violet-500/20 font-semibold text-amber-800 ring-1 ring-inset ring-amber-500/40 dark:text-amber-200 dark:ring-amber-300/30';
