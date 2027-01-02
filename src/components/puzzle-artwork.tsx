import { cn } from '@/lib/cn';
import { PUZZLE_PIECE } from '@/lib/puzzle-piece';

/**
 * The puzzle piece a card shows in place of a picture, in the current text
 * colour. The letter is cut out of it, or filled when `letter` names a colour.
 */
export function PuzzleArtwork({ className, letter }: { className?: string; letter?: string }) {
  const { piece, letter: shape, viewBox } = PUZZLE_PIECE;
  return (
    <svg
      aria-hidden
      data-testid="artwork-puzzle"
      viewBox={viewBox}
      className={cn('h-14 w-14', className)}
    >
      <path d={letter ? piece : piece + shape} fill="currentColor" fillRule="evenodd" />
      {letter ? <path d={shape} fill={letter} /> : null}
    </svg>
  );
}
