'use client';

import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentType,
  type KeyboardEvent,
} from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/cn';

export type SelectMenuOption<T extends string> = {
  value: T;
  label: string;
  /** Shorter text for the closed field, where the full label would not fit on a phone. */
  shortLabel?: string;
};

/**
 * A styled single-choice dropdown that replaces a native `<select>` where the
 * phone's own picker would cover the screen. It follows the ARIA "select-only
 * combobox" pattern: focus stays on the button, the arrow keys move a
 * highlight through the list and Enter or Space picks it.
 */
export function SelectMenu<T extends string>({
  label,
  value,
  options,
  onChange,
  icon: Icon,
  className,
}: {
  /** Accessible name of the control (the visible text is the current choice). */
  label: string;
  value: T;
  options: SelectMenuOption<T>[];
  onChange: (value: T) => void;
  /** Small leading icon that says what kind of control this is (sort, filter). */
  icon?: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
  className?: string;
}) {
  const id = useId();
  const buttonId = `${id}-button`;
  const listId = `${id}-list`;
  const optionId = (index: number) => `${id}-option-${index}`;
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [alignEnd, setAlignEnd] = useState(false);
  const typed = useRef({ text: '', at: 0 });

  const selectedIndex = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  );
  const selected = options[selectedIndex];

  function openList(index = selectedIndex) {
    setActive(index);
    setOpen(true);
  }

  function choose(index: number) {
    const option = options[index];
    setOpen(false);
    if (option && option.value !== value) onChange(option.value);
  }

  // The dialog around this control closes on Escape in the capture phase, so
  // an open list has to catch Escape first, at the window, to close only itself.
  useEffect(() => {
    if (!open) return;
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setOpen(false);
    };
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && root.current?.contains(event.target)) return;
      setOpen(false);
    };
    window.addEventListener('keydown', escape, true);
    document.addEventListener('pointerdown', outside);
    return () => {
      window.removeEventListener('keydown', escape, true);
      document.removeEventListener('pointerdown', outside);
    };
  }, [open]);

  // Opens under the left edge of the field, and flips to its right edge when
  // that would run past the dialog (or the screen) on a phone.
  useLayoutEffect(() => {
    if (!open || !list.current || !root.current) {
      setAlignEnd(false);
      return;
    }
    const boundary =
      root.current.closest('[role="dialog"]')?.getBoundingClientRect().right ?? window.innerWidth;
    const field = root.current.getBoundingClientRect();
    setAlignEnd(field.left + list.current.offsetWidth > boundary - 8);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    document.getElementById(optionId(active))?.scrollIntoView?.({ block: 'nearest' });
    // optionId only depends on the stable id.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, active]);

  function typeahead(key: string) {
    const now = Date.now();
    const text = (now - typed.current.at > 700 ? '' : typed.current.text) + key.toLowerCase();
    typed.current = { text, at: now };
    const start = open ? active : selectedIndex;
    const order = [...options.keys()].map((offset) => (start + offset + 1) % options.length);
    const match =
      order.find((index) => options[index]?.label.toLowerCase().startsWith(text)) ??
      order.find((index) => options[index]?.label.toLowerCase().startsWith(key.toLowerCase()));
    if (match === undefined) return;
    if (open) setActive(match);
    else openList(match);
  }

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    const last = options.length - 1;
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        if (!open) openList();
        else setActive((index) => Math.min(last, index + 1));
        break;
      case 'ArrowUp':
        event.preventDefault();
        if (!open) openList();
        else setActive((index) => Math.max(0, index - 1));
        break;
      case 'Home':
        if (!open) return;
        event.preventDefault();
        setActive(0);
        break;
      case 'End':
        if (!open) return;
        event.preventDefault();
        setActive(last);
        break;
      case 'Enter':
      case ' ':
        event.preventDefault();
        if (open) choose(active);
        else openList();
        break;
      case 'Tab':
        if (open) choose(active);
        break;
      default:
        if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
          typeahead(event.key);
        }
    }
  }

  return (
    <div ref={root} className={cn('relative min-w-0', className)}>
      <button
        id={buttonId}
        type="button"
        role="combobox"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open ? optionId(active) : undefined}
        onClick={() => (open ? setOpen(false) : openList())}
        onKeyDown={onKeyDown}
        onBlur={(event) => {
          if (!root.current?.contains(event.relatedTarget as Node | null)) setOpen(false);
        }}
        className={cn(
          'flex min-h-11 w-full items-center justify-between gap-1.5 rounded-xl border bg-surface-sunken px-3 py-2 text-left text-sm text-ink-body transition-colors hover:text-ink focus:outline-none focus-visible:border-emerald-400 focus-visible:ring-1 focus-visible:ring-emerald-400',
          open ? 'border-emerald-400 text-ink ring-1 ring-emerald-400' : 'border-surface-border',
        )}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          {Icon ? <Icon aria-hidden className="h-3.5 w-3.5 shrink-0 text-ink-muted" /> : null}
          <span className="min-w-0 truncate">{selected?.shortLabel ?? selected?.label}</span>
        </span>
        <ChevronDown
          aria-hidden
          className={cn(
            'h-4 w-4 shrink-0 text-ink-muted transition-transform motion-reduce:transition-none',
            open && 'rotate-180',
          )}
        />
      </button>
      <ul
        ref={list}
        id={listId}
        role="listbox"
        aria-labelledby={buttonId}
        hidden={!open}
        className={cn(
          'absolute top-full z-40 mt-1.5 max-h-72 w-max min-w-full max-w-[min(18rem,calc(100vw-3rem))] overflow-y-auto overscroll-contain rounded-xl border border-surface-border bg-surface-raised p-1 shadow-2xl shadow-black/40 motion-safe:animate-[select-menu-in_120ms_ease-out]',
          alignEnd ? 'right-0' : 'left-0',
        )}
      >
        {options.map((option, index) => {
          const isSelected = index === selectedIndex;
          return (
            <li
              key={option.value}
              id={optionId(index)}
              role="option"
              aria-selected={isSelected}
              // Keeps focus on the button so the list is not closed by its blur.
              onPointerDown={(event) => event.preventDefault()}
              onPointerEnter={() => setActive(index)}
              onClick={() => choose(index)}
              className={cn(
                'flex cursor-pointer select-none items-center justify-between gap-3 rounded-lg px-3 py-2.5 text-sm',
                isSelected
                  ? 'bg-emerald-400/15 font-semibold text-ink'
                  : index === active
                    ? 'bg-black/5 text-ink dark:bg-white/10'
                    : 'text-ink-body',
                isSelected && index === active && 'bg-emerald-400/25',
              )}
            >
              <span className="min-w-0 truncate">{option.label}</span>
              {isSelected ? (
                <Check aria-hidden className="h-4 w-4 shrink-0 text-emerald-500" />
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
