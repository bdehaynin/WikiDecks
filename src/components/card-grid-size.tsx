'use client';

import { useCallback, useEffect, useState } from 'react';
import { cn } from '@/lib/cn';

export type CardGridSize = 'small' | 'medium' | 'large';

const STORAGE_KEY = 'wikidecks:card-grid-size:v1';

const GRID_CLASSES: Record<CardGridSize, string> = {
  small: 'grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6',
  medium: 'grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5',
  large: 'grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4',
};

const OPTIONS: CardGridSize[] = ['small', 'medium', 'large'];

function readSavedSize(): CardGridSize {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    return saved === 'small' || saved === 'medium' || saved === 'large' ? saved : 'large';
  } catch {
    return 'large';
  }
}

export function useCardGridSize(): [CardGridSize, (size: CardGridSize) => void] {
  const [size, setSizeState] = useState<CardGridSize>('large');

  useEffect(() => {
    setSizeState(readSavedSize());
  }, []);

  const setSize = useCallback((nextSize: CardGridSize) => {
    setSizeState(nextSize);
    try {
      window.localStorage.setItem(STORAGE_KEY, nextSize);
    } catch {
      // The view still changes for this visit if storage is unavailable.
    }
  }, []);

  return [size, setSize];
}

export function cardGridClassName(size: CardGridSize, className?: string): string {
  return cn(GRID_CLASSES[size], className);
}

export function CardGridSizeControl({
  size,
  onChange,
}: {
  size: CardGridSize;
  onChange: (size: CardGridSize) => void;
}) {
  return (
    <div className="flex items-center justify-end gap-2" role="group" aria-label="Card size">
      <span className="text-xs text-slate-400">Card size</span>
      <div className="inline-flex rounded-lg border border-surface-border bg-surface-sunken p-1">
        {OPTIONS.map((option) => (
          <button
            key={option}
            type="button"
            onClick={() => onChange(option)}
            aria-pressed={size === option}
            className={cn(
              'rounded-md px-2.5 py-1 text-xs font-medium capitalize transition-colors',
              size === option
                ? 'bg-emerald-400 text-slate-950'
                : 'text-slate-400 hover:text-slate-100',
            )}
          >
            {option}
          </button>
        ))}
      </div>
    </div>
  );
}
