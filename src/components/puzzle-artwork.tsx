import { Puzzle } from 'lucide-react';

import { cn } from '@/lib/cn';

/** The puzzle piece a card shows in place of a picture. Kept apart from the card for small views. */
export function PuzzleArtwork({ className }: { className?: string }) {
  return (
    <Puzzle
      aria-hidden
      data-testid="artwork-puzzle"
      className={cn('h-9 w-9', className)}
      strokeWidth={1.5}
    />
  );
}
