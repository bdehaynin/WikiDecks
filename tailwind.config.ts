import type { Config } from 'tailwindcss';

/**
 * Rarity is the single most important visual signal in this game, so each tier
 * gets a dedicated token pair (`*-base` / `*-glow`) instead of being assembled
 * ad-hoc in components. The palette runs cool -> hot as rarity climbs.
 *
 * These values are mirrored by the `RARITY_*` constants in `src/lib/scoring.ts`,
 * which is the source of truth for tier names and ordering.
 */
const rarityPalette = {
  common: {
    base: '#64748b', // slate-500
    glow: 'rgba(100, 116, 139, 0.35)',
  },
  pc: {
    base: '#10b981', // emerald-500
    glow: 'rgba(16, 185, 129, 0.35)',
  },
  rare: {
    base: '#3b82f6', // blue-500
    glow: 'rgba(59, 130, 246, 0.4)',
  },
  'super-rare': {
    base: '#8b5cf6', // violet-500
    glow: 'rgba(139, 92, 246, 0.45)',
  },
  'ultra-rare': {
    base: '#ec4899', // pink-500
    glow: 'rgba(236, 72, 153, 0.5)',
  },
  legendary: {
    base: '#f59e0b', // amber-500
    glow: 'rgba(245, 158, 11, 0.55)',
  },
} as const;

const config: Config = {
  content: ['./src/**/*.{ts,tsx,mdx}'],
  // Class-based dark mode: the `dark` class is managed by ThemeProvider.
  // No `dark:` variants exist yet (the UI is dark-first), so this changes
  // nothing visually today — it is the switch a future light theme flips.
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        rarity: Object.fromEntries(
          Object.entries(rarityPalette).map(([tier, colors]) => [
            tier,
            { DEFAULT: colors.base, glow: colors.glow },
          ]),
        ),
        surface: {
          DEFAULT: '#0c0d0c',
          raised: '#131615',
          sunken: '#090a09',
          border: '#2e3431',
        },
        // Neutral scale re-tinted to the 1a ink palette (same keys => every
        // text-slate-*/bg-slate-* usage across the app follows automatically).
        slate: {
          50: '#f6f8f7',
          100: '#f2f4f3',
          200: '#e1e5e3',
          300: '#c3cac6',
          400: '#9aa39e',
          500: '#7c8680',
          600: '#4f5753',
          700: '#2e3431',
          800: '#1b1f1d',
          900: '#131615',
          950: '#0c0d0c',
        },
        // "blue" was the brand accent; it becomes 1a's emerald.
        blue: {
          50: '#ecfdf5',
          100: '#d1fae5',
          200: '#a7f3d0',
          300: '#6ee7b7',
          400: '#34d399',
          500: '#34d399',
          600: '#34d399',
          700: '#10b981',
          800: '#047857',
          900: '#064e3b',
          950: '#022c22',
        },
      },
      fontFamily: {
        sans: ['Inter', 'ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
        display: ['Outfit', 'Inter', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      boxShadow: {
        card: '0 10px 30px -12px rgba(0, 0, 0, 0.8)',
        'card-hover': '0 20px 50px -15px rgba(0, 0, 0, 0.9), 0 0 0 1px rgba(52, 211, 153, 0.2)',
      },
      keyframes: {
        'reveal-card': {
          '0%': {
            transform: 'rotateY(90deg) scale(0.9)',
            opacity: '0',
          },
          '60%': {
            transform: 'rotateY(-8deg) scale(1.03)',
            opacity: '1',
          },
          '100%': {
            transform: 'rotateY(0deg) scale(1)',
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
        foil: {
          '0%': { backgroundPosition: '-200% 0' },
          '100%': { backgroundPosition: '200% 0' },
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
        // Pocket-style rise: pulled cards glide up from below with a
        // stagger, each landing in place. One-shot (`both` fill at the
        // call site); `motion-safe` gates it for reduced-motion players.
        'rise-in': {
          '0%': { transform: 'translateY(56px)', opacity: '0' },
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
        // Stacked reveal stepping: the incoming card glides in from the
        // travel direction with a short fade. One-shot (`both` fill at the
        // call site); `motion-safe` gates it for reduced-motion players.
        'stack-in-right': {
          '0%': { transform: 'translateX(32px) rotateY(0deg)', opacity: '0' },
          '72%': { transform: 'translateX(0) rotateY(0deg)', opacity: '1' },
          '88%': { transform: 'translateX(0) rotateY(-7deg)', opacity: '1' },
          '100%': { transform: 'translateX(0) rotateY(0deg)', opacity: '1' },
        },
        'stack-in-left': {
          '0%': { transform: 'translateX(-32px) rotateY(0deg)', opacity: '0' },
          '72%': { transform: 'translateX(0) rotateY(0deg)', opacity: '1' },
          '88%': { transform: 'translateX(0) rotateY(7deg)', opacity: '1' },
          '100%': { transform: 'translateX(0) rotateY(0deg)', opacity: '1' },
        },
        // Border ripple: the rarity band around the face drifts slowly
        // (ping-pong, so the pattern never jumps a seam). Borders are the
        // only moving surface dressing - face foils stay static.
        'border-drift': {
          '0%': { backgroundPosition: '0 0' },
          '100%': { backgroundPosition: '56px 0' },
        },
        // Legendary undulation: an oversized marble layer pans behind the
        // face, so big soft features crawl visibly around the border band.
        // Transform-based (compositor-friendly) with wide travel so the
        // motion reads immediately.
        'marble-pan': {
          '0%': { transform: 'translate(-7%, -5%)' },
          '100%': { transform: 'translate(7%, 6%)' },
        },
      },
      animation: {
        'reveal-card': 'reveal-card 700ms cubic-bezier(0.22, 1, 0.36, 1) both',
        'float-slow': 'float-slow 6s ease-in-out infinite',
        foil: 'foil 3.5s linear infinite',
        'cut-laser': 'cut-laser 0.75s ease-in-out both',
        'rise-in': 'rise-in 450ms cubic-bezier(0.22, 1, 0.36, 1) both',
        'sparkle-twinkle': 'sparkle-twinkle 1.8s ease-in-out infinite',
        'legendary-shake': 'legendary-shake 0.6s ease-in-out infinite',
        'legendary-pulse': 'legendary-pulse 2.2s ease-in-out infinite',
        'stack-in-right': 'stack-in-right 520ms cubic-bezier(0.22, 1, 0.36, 1) both',
        'stack-in-left': 'stack-in-left 520ms cubic-bezier(0.22, 1, 0.36, 1) both',
        'border-drift': 'border-drift 7s ease-in-out infinite alternate',
        'marble-pan': 'marble-pan 7s ease-in-out infinite alternate',
      },
    },
  },
  plugins: [],
};

export default config;
