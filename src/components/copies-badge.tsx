/** The "+6" on a pile of copies in a card grid. */
export function CopiesBadge({ copies }: { copies: number }) {
  if (copies < 2) return null;
  return (
    <span
      aria-label={`${copies} copies`}
      title={`${copies} copies`}
      className="absolute right-2 top-[45%] z-30 -translate-y-[calc(100%+4px)] rounded-md bg-black/70 px-1.5 py-0.5 font-mono text-[11px] font-bold tabular-nums text-white ring-1 ring-white/30"
    >
      +{copies - 1}
    </span>
  );
}
