import { cn } from '@/lib/cn';
import { PUZZLE_PIECE } from '@/lib/puzzle-piece';

/** The puzzle piece a card shows in place of a picture, in the current text colour. */
export function PuzzleArtwork({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden
      data-testid="artwork-puzzle"
      viewBox={PUZZLE_PIECE.viewBox}
      className={cn('h-12 w-12', className)}
    >
      <path
        d={PUZZLE_PIECE.path}
        transform={PUZZLE_PIECE.transform}
        fill="currentColor"
        fillRule="evenodd"
      />
    </svg>
  );
}
