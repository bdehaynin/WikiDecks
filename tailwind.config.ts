import type { Config } from 'tailwindcss';
import plugin from 'tailwindcss/plugin';

/**
 * Rarity is the single most important visual signal in this game, so each tier has its own
 * token. The hues follow the card faces (green, blue, violet, pink, orange, gold), and
 * `globals.css` gives each theme a shade that can be read as text on its panels.
 */
const RARITY_TOKENS = ['common', 'pc', 'rare', 'super-rare', 'ultra-rare', 'legendary'] as const;

/**
 * The new accent is a single sky-blue family (Tailwind's own stock `sky`
 * scale - the handoff's literal hex values, #0284C7/#0369a1/#7dd3fc/...,
 * are exactly sky-600/700/300/...), used in both themes without change.
 * `blue` was already the app's brand-accent alias; `emerald` carried it too
 * in many components, so both point here now - the emerald accent and the
 * near-black green palette it sat on are gone.
 */
const accentScale = {
  50: '#f0f9ff',
  100: '#e0f2fe',
  200: '#bae6fd',
  300: '#7dd3fc',
  400: '#38bdf8',
  500: '#0ea5e9',
  600: '#0284c7',
  700: '#0369a1',
  800: '#075985',
  900: '#0c4a6e',
  950: '#082f49',
} as const;

/**
 * Tailwind's own stock slate scale, literal and the same in both themes.
 * `bg-slate-900`, `border-slate-700` and friends are mostly fixed-dark
 * decoration (scrims, overlay chips, tooltips sitting on card art) that
 * looks the same regardless of site theme, so backgrounds/borders/rings
 * keep this literal palette. Copy on themed panels uses `text-ink-*`.
 */
const slateLiteral = {
  50: '#f8fafc',
  100: '#f1f5f9',
  200: '#e2e8f0',
  300: '#cbd5e1',
  400: '#94a3b8',
  500: '#64748b',
  600: '#475569',
  700: '#334155',
  800: '#1e293b',
  900: '#0f172a',
  950: '#020617',
} as const;

/**
 * A theme variable that also works with an opacity (`bg-surface-raised/60`).
 * Tailwind cannot add one to a plain `var()` and silently drops the class.
 */
function themed(color: string): string {
  const withOpacity = ({ opacityValue }: { opacityValue?: string | number }) =>
    opacityValue === undefined || String(opacityValue).startsWith('var(')
      ? color
      : `color-mix(in srgb, ${color} calc(${opacityValue} * 100%), transparent)`;
  // Tailwind accepts a function here; its types only know strings.
  return withOpacity as unknown as string;
}

const config: Config = {
  content: ['./src/**/*.{ts,tsx,mdx}'],
  // A phone keeps the last tapped spot "hovered": the next question seemed to have an answer
  // picked already. Hover styles are for a mouse only.
  future: { hoverOnlyWhenSupported: true },
  // Class-based dark mode: the `dark` class is managed by ThemeProvider.
  // Light is the default (`:root` in globals.css); `html.dark` overrides
  // every token, so the same classNames repaint for both themes without
  // `dark:` variants anywhere.
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        rarity: Object.fromEntries(
          RARITY_TOKENS.map((tier) => [tier, themed(`var(--rarity-${tier})`)]),
        ),
        surface: {
          DEFAULT: themed('var(--surface)'),
          raised: themed('var(--panel-solid)'),
          sunken: themed('var(--well)'),
          border: themed('var(--border)'),
        },
        /**
         * Explicitly theme-aware text. `text-white`/`text-slate-100` etc
         * stay literal (both colours are also used for white-on-colour
         * pairings - button labels, badges, card scrims - that must NOT
         * flip with the theme), so a component whose copy needs to read on
         * the page's own panel opts in by name instead: `text-ink` for
         * headings, `text-ink-body`/`-secondary`/`-muted` for copy,
         * `text-ink-accent` for links.
         */
        ink: {
          DEFAULT: themed('var(--ink)'),
          body: themed('var(--text)'),
          secondary: themed('var(--text2)'),
          muted: themed('var(--muted)'),
          accent: themed('var(--accent-text)'),
        },
        // bg-slate-*/border-slate-*/ring-slate-*: literal, theme-invariant
        // (see `slateLiteral` above). text-slate-* is literal too, so copy on
        // the page's own panels uses the theme-aware `text-ink-*` names.
        slate: slateLiteral,
        // "blue" was already the brand-accent alias; it now carries the new
        // sky accent directly (see `accentScale` above).
        blue: accentScale,
        // The emerald accent is retired; emerald-* classNames (buttons,
        // focus rings, active states) now resolve to the same sky accent
        // rather than being hunted down one component at a time.
        emerald: accentScale,
      },
      fontFamily: {
        // Body copy. Self-hosted via next/font (see `src/app/layout.tsx`).
        sans: ['var(--font-dm-sans)', 'ui-sans-serif', 'system-ui', '-apple-system', 'sans-serif'],
        // Headings and titles.
        display: [
          'var(--font-outfit)',
          'var(--font-dm-sans)',
          'ui-sans-serif',
          'system-ui',
          'sans-serif',
        ],
        // Numbers, counters, prices.
        mono: [
          'var(--font-jetbrains-mono)',
          'ui-monospace',
          'SFMono-Regular',
          'Menlo',
          'monospace',
        ],
        // The "WikiDecks" wordmark only (weight 900).
        wordmark: ['var(--font-nunito)', 'ui-sans-serif', 'system-ui', 'sans-serif'],
      },
      boxShadow: {
        // Card face shadow: a top-left highlight plus a soft drop, matching
        // the new light model (`WikiCard.dc.html`). Per-rarity glow is added
        // alongside this at the call site, not baked in here.
        card: 'inset 1px 1px 0 rgba(255,255,255,.7), 8px 10px 22px -10px rgba(55,65,130,.38)',
        'card-hover':
          'inset 1px 1px 0 rgba(255,255,255,.7), 10px 14px 28px -12px rgba(55,65,130,.45)',
      },
      keyframes: {
        // The right answer of a battle question gives a small jump.
        'answer-pop': {
          '0%': { transform: 'scale(1)' },
          '45%': { transform: 'scale(1.035)' },
          '100%': { transform: 'scale(1)' },
        },
        // Album "Complete" stamp: lands slightly rotated, like a rubber stamp.
        'stamp-in': {
          '0%': { transform: 'rotate(-12deg) scale(1.8)', opacity: '0' },
          '60%': { transform: 'rotate(-12deg) scale(0.92)', opacity: '1' },
          '100%': { transform: 'rotate(-12deg) scale(1)', opacity: '1' },
        },
        // The winner's trophy at the end of a battle: drops in, upright.
        'trophy-land': {
          '0%': { transform: 'scale(1.9)', opacity: '0' },
          '60%': { transform: 'scale(0.9)', opacity: '1' },
          '100%': { transform: 'scale(1)', opacity: '1' },
        },
        'reveal-card': {
          '0%': {
            transform: 'scale(0.9)',
            opacity: '0',
          },
          '60%': {
            transform: 'scale(1.03)',
            opacity: '1',
          },
          '100%': {
            transform: 'scale(1)',
            opacity: '1',
          },
        },
        'float-slow': {
          '0%, 100%': {
            transform: 'translateY(0)',
          },
          '50%': {
            transform: 'translateY(-8px)',
          },
        },
        // Holographic foil sweep for shiny printings: a diagonal sheen
        // travelling across the frame. Background-position animates so no
        // JS is involved and `prefers-reduced-motion` still applies via
        // the shared `motion-safe` variant at the call site.
        //
        // These endpoints only loop seamlessly paired with `bg-[length:200%_100%]`
        // at the call site: with background-size S (as a multiple of the
        // element's width) and position moving by delta percentage points,
        // the total pixel shift is (delta/100)*(1-S)*width, and for the
        // looped background tiling (`background-repeat` defaults to `repeat`)
        // to land back on an identical frame, that shift must equal a whole
        // multiple of the tile width S*width. At S=2 (200%) a swing from
        // -100% to 100% (delta=200) gives (200/100)*(1-2) = -2, which is
        // exactly one tile (-2 = -1 * S) - a clean loop. The previous
        // -200%/200% pair at a 250% size didn't satisfy that (it lands 0.4
        // tiles short), which is why the sweep visibly cut mid-loop instead
        // of restarting smoothly.
        foil: {
          '0%': { backgroundPosition: '-100% 0' },
          '100%': { backgroundPosition: '100% 0' },
        },
        // Pack-opening automatics: the laser line crossing the seal and
        // cards sliding up out of the sleeve. One-shot (`both` fill at the
        // call site); reduced-motion players skip them via `motion-reduce`.
        'cut-laser': {
          '0%': { transform: 'translateX(-120%)', opacity: '0' },
          '15%': { opacity: '1' },
          '85%': { opacity: '1' },
          '100%': { transform: 'translateX(320%)', opacity: '0' },
        },
        'peek-up': {
          '0%': { transform: 'translateY(70%)', opacity: '0' },
          '100%': { transform: 'translateY(0)', opacity: '1' },
        },
        // Golden anticipation particles for SR+ pulls: twinkling motes.
        'sparkle-twinkle': {
          '0%, 100%': { transform: 'scale(0.4)', opacity: '0.25' },
          '50%': { transform: 'scale(1.15)', opacity: '1' },
        },
        // Legendary reveal drama: a barely-there stage shiver while the
        // golden card waits face-down, and a slow breathing pulse for the
        // aura ring. Both run behind `motion-safe` at the call site, so
        // reduced-motion players get the static golden stage instead.
        'legendary-shake': {
          '0%, 100%': { transform: 'translate(0, 0)' },
          '25%': { transform: 'translate(1.5px, -1.5px)' },
          '50%': { transform: 'translate(-1.5px, 1px)' },
          '75%': { transform: 'translate(1px, 1.5px)' },
        },
        'legendary-pulse': {
          '0%, 100%': { transform: 'translateX(-50%) scale(1)', opacity: '0.7' },
          '50%': { transform: 'translateX(-50%) scale(1.12)', opacity: '1' },
        },
        // One-shot (`both` fill at the call site); `motion-safe` gates it
        // for reduced-motion players.
        // Reveal turn, matched to the Wiki Masters capture: the incoming
        // card starts nearly edge-on (~72deg) and dark, swings round to face
        // the player with no sideways travel, and brightens as it turns.
        // The call site's parent supplies the perspective.
        'stack-in-right': {
          '0%': { transform: 'rotateY(72deg)', filter: 'brightness(0.35)' },
          '100%': { transform: 'rotateY(0deg)', filter: 'brightness(1)' },
        },
        'stack-in-left': {
          '0%': { transform: 'rotateY(-72deg)', filter: 'brightness(0.35)' },
          '100%': { transform: 'rotateY(0deg)', filter: 'brightness(1)' },
        },
        // Favourite star: a short pop when a copy is starred, with a thin gold
        // ring widening behind it. `motion-safe` gates both at the call site.
        'favorite-pop': {
          '0%': { transform: 'scale(1)' },
          '35%': { transform: 'scale(1.32)' },
          '65%': { transform: 'scale(0.92)' },
          '100%': { transform: 'scale(1)' },
        },
        'favorite-burst': {
          '0%': { transform: 'scale(0.4)', opacity: '0.9' },
          '100%': { transform: 'scale(1.5)', opacity: '0' },
        },
        'badge-pop': {
          '0%': { transform: 'translate(-50%, 6px) scale(0.6)', opacity: '0' },
          '70%': { transform: 'translate(-50%, -2px) scale(1.08)', opacity: '1' },
          '100%': { transform: 'translate(-50%, 0) scale(1)', opacity: '1' },
        },
        // The same pop for an element that is not centered with a transform.
        'pop-in': {
          '0%': { transform: 'translateY(6px) scale(0.6)', opacity: '0' },
          '70%': { transform: 'translateY(-2px) scale(1.08)', opacity: '1' },
          '100%': { transform: 'none', opacity: '1' },
        },
        // Season recap: lines rise into place one after the other (delay at
        // the call site), soft colour orbs drift behind the slide, a halo
        // turns behind the best pull and confetti falls on the summary.
        // All run behind `motion-safe` at the call site.
        'rise-in': {
          '0%': { transform: 'translateY(14px)', opacity: '0' },
          '100%': { transform: 'none', opacity: '1' },
        },
        'orb-drift': {
          '0%, 100%': { transform: 'translate(0, 0) scale(1)' },
          '33%': { transform: 'translate(8%, -6%) scale(1.08)' },
          '66%': { transform: 'translate(-6%, 5%) scale(0.95)' },
        },
        'halo-spin': {
          '0%': { transform: 'rotate(0deg)' },
          '100%': { transform: 'rotate(360deg)' },
        },
        'confetti-fall': {
          '0%': { transform: 'translate3d(0, -10%, 0) rotate(0deg)', opacity: '1' },
          '85%': { opacity: '1' },
          '100%': {
            transform: 'translate3d(var(--drift, 0px), 110vh, 0) rotate(540deg)',
            opacity: '0',
          },
        },
        // Packs a new player just unlocked slide in from the edges of the carousel. `translate`
        // adds to the place `transform` gives each pack; the end is wherever that is.
        'pack-arrive': {
          '0%': { translate: 'var(--arrive-from) 0', opacity: '0' },
        },
        'reward-float': {
          '0%': { transform: 'translate(-50%, 0) scale(0.8)', opacity: '0' },
          '20%': { transform: 'translate(-50%, -6px) scale(1.05)', opacity: '1' },
          '100%': { transform: 'translate(-50%, -34px) scale(1)', opacity: '0' },
        },
      },
      animation: {
        'answer-pop': 'answer-pop 320ms ease-out',
        'trophy-land': 'trophy-land 520ms 120ms cubic-bezier(0.22, 1, 0.36, 1) both',
        'stamp-in': 'stamp-in 520ms 120ms cubic-bezier(0.22, 1, 0.36, 1) both',
        'reveal-card': 'reveal-card 700ms cubic-bezier(0.22, 1, 0.36, 1) both',
        'float-slow': 'float-slow 6s ease-in-out infinite',
        foil: 'foil 3.5s linear infinite',
        'cut-laser': 'cut-laser 0.75s ease-in-out both',
        'peek-up': 'peek-up 0.9s cubic-bezier(0.22, 1, 0.36, 1) both',
        'sparkle-twinkle': 'sparkle-twinkle 1.8s ease-in-out infinite',
        'legendary-shake': 'legendary-shake 0.6s ease-in-out infinite',
        'legendary-pulse': 'legendary-pulse 2.2s ease-in-out infinite',
        'stack-in-right': 'stack-in-right 480ms cubic-bezier(0.22, 1, 0.36, 1) both',
        'stack-in-left': 'stack-in-left 480ms cubic-bezier(0.22, 1, 0.36, 1) both',
        'favorite-pop': 'favorite-pop 420ms cubic-bezier(0.22, 1, 0.36, 1) both',
        'favorite-burst': 'favorite-burst 520ms ease-out both',
        'pop-in': 'pop-in 420ms 260ms cubic-bezier(0.22, 1, 0.36, 1) backwards',
        'badge-pop': 'badge-pop 420ms 260ms cubic-bezier(0.22, 1, 0.36, 1) both',
        'reward-float': 'reward-float 1.1s cubic-bezier(0.22, 1, 0.36, 1) both',
        'rise-in': 'rise-in 600ms cubic-bezier(0.22, 1, 0.36, 1) both',
        'pack-arrive': 'pack-arrive 900ms 350ms cubic-bezier(0.22, 1, 0.36, 1) backwards',
        'orb-drift': 'orb-drift 14s ease-in-out infinite',
        'halo-spin': 'halo-spin 9s linear infinite',
        'confetti-fall': 'confetti-fall 2.6s cubic-bezier(0.25, 0.6, 0.4, 1) both',
      },
    },
  },
  plugins: [
    // A tablet held upright, or a tall window: room for larger packs.
    plugin(({ addVariant }) =>
      addVariant('tall', '@media (min-width: 640px) and (min-height: 950px)'),
    ),
    // A phone held sideways.
    plugin(({ addVariant }) => addVariant('short', '@media (max-height: 500px)')),
  ],
};

export default config;
