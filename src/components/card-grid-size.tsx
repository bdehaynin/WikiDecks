'use client';

import { useCallback, useEffect, useState } from 'react';
import { cn } from '@/lib/cn';

export type CardGridSize = 'small' | 'medium' | 'large';

const STORAGE_KEY = 'wikidecks:card-grid-size:v2';

const GRID_CLASSES: Record<CardGridSize, string> = {
  small: 'grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 xl:grid-cols-7',
  medium: 'grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6',
  large: 'grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5',
};

const OPTIONS: CardGridSize[] = ['small', 'medium', 'large'];
const GRID_DENSITY: Record<CardGridSize, number> = { small: 4, medium: 3, large: 2 };

function readSavedSize(): CardGridSize {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    return saved === 'small' || saved === 'medium' || saved === 'large' ? saved : 'medium';
  } catch {
    return 'medium';
  }
}

export function useCardGridSize(): [CardGridSize, (size: CardGridSize) => void] {
  const [size, setSizeState] = useState<CardGridSize>('medium');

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

/** Small faces stay concise; medium and large faces use the available room for article text. */
export function cardContentSize(size: CardGridSize): 'md' | 'lg' {
  return size === 'small' ? 'md' : 'lg';
}

export function CardGridSizeControl({
  size,
  onChange,
}: {
  size: CardGridSize;
  onChange: (size: CardGridSize) => void;
}) {
  return (
    <div className="flex items-center" role="group" aria-label="Card size">
      <div className="inline-flex rounded-md border border-surface-border bg-surface-sunken p-0.5">
        {OPTIONS.map((option) => (
          <button
            key={option}
            type="button"
            onClick={() => onChange(option)}
            aria-pressed={size === option}
            aria-label={`${option.charAt(0).toUpperCase()}${option.slice(1)} card view`}
            title={`${option.charAt(0).toUpperCase()}${option.slice(1)} card view`}
            className={cn(
              'grid size-7 place-items-center rounded border transition-colors',
              size === option
                ? 'border-emerald-300/70 bg-emerald-400 text-slate-950 shadow-sm'
                : 'border-transparent text-slate-400 hover:border-surface-border hover:text-slate-100',
            )}
          >
            <svg aria-hidden="true" viewBox="0 0 18 18" className="size-4 fill-current">
              {Array.from({ length: (GRID_DENSITY[option] ?? 3) ** 2 }, (_, index) => {
                const count = GRID_DENSITY[option] ?? 3;
                const gap = 1.5;
                const cellSize = (18 - 2 - gap * (count - 1)) / count;
                const column = index % count;
                const row = Math.floor(index / count);

                return (
                  <rect
                    key={index}
                    x={1 + column * (cellSize + gap)}
                    y={1 + row * (cellSize + gap)}
                    width={cellSize}
                    height={cellSize}
                    rx="0.6"
                  />
                );
              })}
            </svg>
          </button>
        ))}
      </div>
    </div>
  );
}
