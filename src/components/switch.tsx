'use client';

/**
 * components/switch.tsx
 * ---------------------------------------------------------------------------
 * The sliding pill toggle already used for the profile's public/private
 * switch (`profile-view.tsx`), pulled out so every on/off setting in the app
 * shares one control instead of each screen rolling its own checkbox.
 *
 * A real `<button role="switch">`, not a styled `<input type="checkbox">`:
 * keyboard and screen-reader behaviour comes from the ARIA switch pattern,
 * not browser checkbox semantics.
 */

import { cn } from '@/lib/cn';

export function Switch({
  checked,
  onChange,
  disabled = false,
  label,
  className,
  onTrackClassName = 'bg-emerald-500',
  offTrackClassName = 'bg-slate-700',
}: {
  checked: boolean;
  onChange: () => void;
  disabled?: boolean;
  /** Accessible name; the row's own visible label rarely doubles as one. */
  label: string;
  className?: string;
  /** Track colour when on/off - pick the accent that fits the setting. */
  onTrackClassName?: string;
  offTrackClassName?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={onChange}
      className={cn(
        'relative inline-flex h-7 w-12 shrink-0 items-center rounded-full p-1 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:ring-offset-2 focus-visible:ring-offset-surface disabled:cursor-not-allowed disabled:opacity-60',
        checked ? onTrackClassName : offTrackClassName,
        className,
      )}
    >
      <span
        aria-hidden
        className={cn(
          'h-5 w-5 rounded-full bg-white shadow transition-transform',
          checked ? 'translate-x-5' : 'translate-x-0',
        )}
      />
    </button>
  );
}
