'use client';

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentType,
  type CSSProperties,
  type KeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/cn';

export type SelectMenuOption<T extends string> = {
  value: T;
  label: string;
  /** Shorter text for the closed field on phones, where the full label would not fit. */
  shortLabel?: string;
};

const GAP = 6;
const EDGE = 8;
/** Nine choices, and half of the next one to show that the list goes on. */
const MAX_LIST_HEIGHT = 390;

const FIELD_SIZE = {
  md: 'min-h-11 rounded-xl px-3 py-2 text-sm',
  sm: 'min-h-8 rounded-lg px-2.5 py-1 text-xs',
} as const;

/**
 * A styled single-choice dropdown used in place of a native `<select>`, so a
 * phone shows our own list under the field instead of its full-screen picker.
 * It follows the ARIA "select-only combobox" pattern: focus stays on the
 * button, the arrow keys move a highlight through the list and Enter or Space
 * picks it.
 *
 * The list is portalled to `document.body` with fixed positioning, so a
 * scrolling or `overflow-hidden` parent (dialogs, panels) never clips it. It
 * opens below the field, or above it when there is more room there, and moves
 * left to stay on screen.
 */
export function SelectMenu<T extends string>({
  label,
  value,
  options,
  onChange,
  icon: Icon,
  size = 'md',
  id,
  disabled = false,
  autoFocus,
  className,
}: {
  /** Accessible name of the control (the visible text is the current choice). */
  label: string;
  value: T;
  options: SelectMenuOption<T>[];
  onChange: (value: T) => void;
  /** Small leading icon that says what kind of control this is (sort, filter). */
  icon?: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
  /** `sm` for compact toolbars and inline settings. */
  size?: keyof typeof FIELD_SIZE;
  /** Id of the button, for a visible `<label htmlFor>`. */
  id?: string;
  disabled?: boolean;
  autoFocus?: boolean;
  /** Applied to the wrapper: use it for width and flex sizing. */
  className?: string;
}) {
  const autoId = useId();
  const buttonId = id ?? `${autoId}-button`;
  const listId = `${autoId}-list`;
  const optionId = useCallback((index: number) => `${autoId}-option-${index}`, [autoId]);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [place, setPlace] = useState<CSSProperties | null>(null);
  const typed = useRef({ text: '', at: 0 });

  const selectedIndex = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  );
  const selected = options[selectedIndex];

  function openList(index = selectedIndex) {
    if (disabled || options.length === 0) return;
    setActive(index);
    setOpen(true);
  }

  function choose(index: number) {
    const option = options[index];
    setOpen(false);
    if (option && option.value !== value) onChange(option.value);
  }

  const position = useCallback(() => {
    const field = button.current?.getBoundingClientRect();
    if (!field || !list.current) return;
    const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
    const viewportHeight = window.innerHeight;
    const below = viewportHeight - field.bottom - GAP - EDGE;
    const above = field.top - GAP - EDGE;
    const openUp = below < Math.min(MAX_LIST_HEIGHT, list.current.scrollHeight) && above > below;
    const width = Math.max(list.current.offsetWidth, field.width);
    const left = Math.max(
      EDGE,
      field.left + width > viewportWidth - EDGE ? field.right - width : field.left,
    );
    setPlace({
      left,
      minWidth: field.width,
      maxHeight: Math.max(120, Math.min(MAX_LIST_HEIGHT, openUp ? above : below)),
      ...(openUp ? { bottom: viewportHeight - field.top + GAP } : { top: field.bottom + GAP }),
    });
  }, []);

  useLayoutEffect(() => {
    if (!open) {
      setPlace(null);
      return;
    }
    position();
  }, [open, position]);

  useEffect(() => {
    if (!open) return;
    // A dialog around this control closes on Escape in the capture phase, so
    // an open list catches Escape first, at the window, to close only itself.
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setOpen(false);
    };
    const outside = (event: PointerEvent) => {
      const target = event.target;
      if (
        target instanceof Node &&
        (root.current?.contains(target) || list.current?.contains(target))
      ) {
        return;
      }
      setOpen(false);
    };
    const follow = (event: Event) => {
      if (event.target instanceof Node && list.current?.contains(event.target)) return;
      position();
    };
    window.addEventListener('keydown', escape, true);
    document.addEventListener('pointerdown', outside);
    window.addEventListener('resize', follow);
    window.addEventListener('scroll', follow, true);
    return () => {
      window.removeEventListener('keydown', escape, true);
      document.removeEventListener('pointerdown', outside);
      window.removeEventListener('resize', follow);
      window.removeEventListener('scroll', follow, true);
    };
  }, [open, position]);

  useEffect(() => {
    if (!open) return;
    document.getElementById(optionId(active))?.scrollIntoView?.({ block: 'nearest' });
  }, [open, active, optionId, place]);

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

  const listbox = open ? (
    <ul
      ref={list}
      id={listId}
      role="listbox"
      aria-labelledby={buttonId}
      style={place ?? { left: 0, top: 0, visibility: 'hidden' }}
      // Keeps focus on the button, so its blur does not close the list.
      onPointerDown={(event) => event.preventDefault()}
      // Taps inside the list never reach a clickable parent or a dialog's backdrop.
      onClick={(event) => event.stopPropagation()}
      className="fixed z-[70] w-max max-w-[min(20rem,calc(100vw-1rem))] overflow-y-auto overscroll-contain rounded-xl border border-surface-border bg-surface-raised p-1 shadow-2xl shadow-black/40 motion-safe:animate-[select-menu-in_120ms_ease-out]"
    >
      {options.map((option, index) => {
        const isSelected = index === selectedIndex;
        return (
          <li
            key={option.value}
            id={optionId(index)}
            role="option"
            aria-selected={isSelected}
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
  ) : null;

  return (
    <div ref={root} className={cn('relative min-w-0', className)}>
      <button
        ref={button}
        id={buttonId}
        type="button"
        role="combobox"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open ? optionId(active) : undefined}
        disabled={disabled}
        autoFocus={autoFocus}
        onClick={() => (open ? setOpen(false) : openList())}
        onKeyDown={onKeyDown}
        onBlur={() => setOpen(false)}
        className={cn(
          'flex w-full items-center justify-between gap-1.5 border bg-surface-sunken text-left text-ink-body transition-colors hover:text-ink focus:outline-none focus-visible:border-emerald-400 focus-visible:ring-1 focus-visible:ring-emerald-400 disabled:cursor-not-allowed disabled:opacity-60',
          FIELD_SIZE[size],
          open ? 'border-emerald-400 text-ink ring-1 ring-emerald-400' : 'border-surface-border',
        )}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          {Icon ? <Icon aria-hidden className="h-3.5 w-3.5 shrink-0 text-ink-muted" /> : null}
          {selected?.shortLabel ? (
            <>
              <span className="min-w-0 truncate sm:hidden">{selected.shortLabel}</span>
              <span className="min-w-0 truncate max-sm:hidden">{selected.label}</span>
            </>
          ) : (
            <span className="min-w-0 truncate">{selected?.label}</span>
          )}
        </span>
        <ChevronDown
          aria-hidden
          className={cn(
            'h-4 w-4 shrink-0 text-ink-muted transition-transform motion-reduce:transition-none',
            open && 'rotate-180',
          )}
        />
      </button>
      {listbox ? createPortal(listbox, document.body) : null}
    </div>
  );
}
