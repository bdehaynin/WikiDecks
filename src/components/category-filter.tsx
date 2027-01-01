'use client';

import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { Search, X } from 'lucide-react';
import {
  CATEGORY_SUGGESTION_LIMIT,
  matchCategories,
  type CategoryChoice,
  type CategoryOption,
} from '@/lib/category-search';
import { cn } from '@/lib/cn';
import { formatNumber } from '@/lib/format';
import { isComposing } from '@/lib/typing';

/**
 * Type-to-find category filter (ARIA editable combobox). The first suggestion
 * filters by every category containing the typed text, because most categories
 * are too narrow to be worth picking alone.
 *
 * On phones the list spans the nearest positioned ancestor, so the parent row
 * must be `relative` there; from `sm` up it hangs under the field itself.
 */
export function CategoryFilter({
  options,
  value,
  onChange,
  className,
}: {
  options: readonly CategoryOption[];
  value: CategoryChoice | null;
  onChange: (value: CategoryChoice | null) => void;
  className?: string;
}) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(value?.value ?? '');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);

  // "Reset filters" and other outside changes show in the field.
  useEffect(() => setText(value?.value ?? ''), [value]);

  // Reopening on an applied filter offers the largest categories again rather
  // than only the one already chosen.
  const query = text === value?.value ? '' : text.trim();
  const matches = matchCategories(options, query);
  const total = matches.reduce((sum, option) => sum + option.count, 0);
  const shown = matches.slice(0, CATEGORY_SUGGESTION_LIMIT);
  const hidden = matches.length - shown.length;
  const choices: { choice: CategoryChoice; label: string; count: number }[] = [
    ...(query && matches.length > 1
      ? [
          {
            choice: { kind: 'contains' as const, value: query },
            label: `All matching “${query}”`,
            count: total,
          },
        ]
      : []),
    ...shown.map((option) => ({
      choice: { kind: 'exact' as const, value: option.name },
      label: option.name,
      count: option.count,
    })),
  ];
  const highlighted = Math.min(active, choices.length - 1);

  function pick(choice: CategoryChoice) {
    setText(choice.value);
    setOpen(false);
    onChange(choice);
    // Closes the phone keyboard so the filtered cards are visible.
    input.current?.blur();
  }

  function clear() {
    setText('');
    setOpen(false);
    if (value) onChange(null);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (isComposing(event)) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) setOpen(true);
      else {
        const step = event.key === 'ArrowDown' ? 1 : -1;
        setActive(Math.max(0, Math.min(choices.length - 1, highlighted + step)));
      }
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const choice = open ? choices[highlighted] : undefined;
      if (choice) pick(choice.choice);
    } else if (event.key === 'Escape' && open) {
      event.preventDefault();
      setText(value?.value ?? '');
      setOpen(false);
    }
  }

  return (
    <div ref={root} className={cn('min-w-0 scroll-mt-24 sm:relative', className)}>
      <div className="relative">
        <Search
          className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
          aria-hidden
        />
        <input
          ref={input}
          type="text"
          role="combobox"
          aria-label="Category"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={open ? `${id}-list` : undefined}
          aria-activedescendant={open && highlighted >= 0 ? `${id}-${highlighted}` : undefined}
          autoComplete="off"
          enterKeyHint="search"
          placeholder="Type a category…"
          value={text}
          onFocus={(event) => {
            event.target.select();
            setActive(0);
            setOpen(true);
            // Leaves room for the suggestions above a phone's keyboard.
            if (window.matchMedia?.('(max-width: 639px)').matches) {
              root.current?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
            }
          }}
          onClick={() => setOpen(true)}
          onChange={(event) => {
            setText(event.target.value);
            setActive(0);
            setOpen(true);
            if (!event.target.value.trim() && value) onChange(null);
          }}
          onBlur={() => {
            setOpen(false);
            // Text that was never picked is not a filter, so it does not stay.
            setText(value?.value ?? '');
          }}
          onKeyDown={onKeyDown}
          className={cn(
            'min-h-9 w-full rounded-lg border bg-surface-sunken py-1.5 pl-8 text-sm text-ink-body placeholder:text-ink-muted focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500',
            text ? 'pr-9' : 'pr-3',
            value ? 'border-emerald-500/60 text-ink' : 'border-surface-border',
          )}
        />
        {text ? (
          <button
            type="button"
            aria-label="Clear category"
            onPointerDown={(event) => event.preventDefault()}
            onClick={clear}
            className="absolute inset-y-0 right-0 flex w-9 items-center justify-center text-ink-muted hover:text-ink"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        ) : null}
      </div>
      {open ? (
        <div
          // Keeps focus in the field, so its blur does not close the list first.
          onPointerDown={(event) => event.preventDefault()}
          onMouseDown={(event) => event.preventDefault()}
          // Chrome makes a scrolling list a Tab stop of its own.
          tabIndex={-1}
          className="absolute inset-x-0 top-full z-30 mt-1 max-h-72 overflow-y-auto overscroll-contain rounded-xl border border-surface-border bg-surface-raised p-1.5 shadow-xl"
        >
          {choices.length > 0 ? (
            <ul id={`${id}-list`} role="listbox" aria-label="Categories">
              {choices.map((entry, index) => (
                <li
                  key={`${entry.choice.kind}:${entry.choice.value}`}
                  id={`${id}-${index}`}
                  role="option"
                  aria-selected={
                    entry.choice.kind === value?.kind && entry.choice.value === value.value
                  }
                  onPointerMove={(event) => {
                    // Only a real move: the list opening or scrolling under a
                    // still pointer must not change what Enter picks.
                    if (event.movementX || event.movementY) setActive(index);
                  }}
                  onClick={() => pick(entry.choice)}
                  className={cn(
                    'flex cursor-pointer select-none items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-sm text-ink-body',
                    index === highlighted && 'bg-black/5 text-ink dark:bg-white/10',
                    entry.choice.kind === 'contains' && 'font-semibold text-ink',
                  )}
                >
                  <span className="min-w-0 truncate">{entry.label}</span>
                  <span className="shrink-0 font-mono text-xs tabular-nums text-ink-muted">
                    {formatNumber(entry.count)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p id={`${id}-list`} className="px-2.5 py-2 text-sm text-ink-muted" role="status">
              None of your cards are in a category like that.
            </p>
          )}
          {hidden > 0 ? (
            <p className="px-2.5 pb-1 pt-1.5 text-[11px] text-ink-muted">
              {formatNumber(hidden)} more
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
