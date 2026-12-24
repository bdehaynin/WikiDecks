/**
 * components/search-palette.tsx
 * ---------------------------------------------------------------------------
 * Global command-menu search: people, cards and collection sets in one
 * overlay, opened with `/` or Cmd/Ctrl+K from anywhere in the app.
 *
 * Results combine the existing directory endpoints (no new API): username
 * matches from `/api/users/search`, catalogue cards from `/api/catalog`,
 * and set names from `/api/collections/sets` filtered client-side. Enter
 * navigates (profile, catalogue search, set shelves), arrows move, Esc
 * closes - the footer names the keys.
 */

'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  BookOpen,
  CornerDownLeft,
  Loader2,
  RectangleVertical,
  Search,
  UserRound,
} from 'lucide-react';

import {
  getCatalogue,
  listCollectionSets,
  searchPlayers,
  type PlayerSearchMatch,
  type PurchasedCard,
} from '@/lib/api-client';
import { plainText } from '@/lib/search-text';
import { formatCount } from '@/lib/format';
import { cn } from '@/lib/cn';
import { useDebouncedValue } from '@/lib/use-debounced-value';
import { useBackToClose } from './use-back-to-close';

/** Window event that opens the palette (sidebar buttons use this too). */
export const OPEN_SEARCH_EVENT = 'wikidecks:open-search';

export function openSearchPalette(): void {
  window.dispatchEvent(new CustomEvent(OPEN_SEARCH_EVENT));
}

const MAX_PER_SECTION = 5;

type Suggestion =
  | { kind: 'person'; id: string; label: string; detail: string; match: PlayerSearchMatch }
  | { kind: 'card'; id: string; label: string; detail: string; card: PurchasedCard }
  | { kind: 'collection'; id: string; label: string; detail: string };

export function SearchPalette() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const debounced = useDebouncedValue(query, 250);
  const [people, setPeople] = useState<PlayerSearchMatch[]>([]);
  const [cards, setCards] = useState<PurchasedCard[]>([]);
  const [collections, setCollections] = useState<
    Array<{ category: string; owned: number; total: number }>
  >([]);
  const [isSearching, setIsSearching] = useState(false);
  const [active, setActive] = useState(0);
  /** The text the suggestions on screen answer. */
  const [answered, setAnswered] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onOpen = () => setOpen(true);
    window.addEventListener(OPEN_SEARCH_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_SEARCH_EVENT, onOpen);
  }, []);

  useBackToClose(open, () => setOpen(false));

  // `/` or Cmd/Ctrl+K opens from anywhere - except while typing in a field
  // (`/` there must keep typing; Cmd+K still opens).
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const mod = event.metaKey || event.ctrlKey;
      if (mod && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setOpen(true);
        return;
      }
      if (event.key === '/' && !mod) {
        const target = event.target as HTMLElement | null;
        const typing =
          target !== null &&
          (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
        if (!typing) {
          event.preventDefault();
          setOpen(true);
        }
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setActive(0);
      return;
    }
    const opener = document.activeElement;
    inputRef.current?.focus();
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected)
        opener.focus({ preventScroll: true });
    };
  }, [open]);

  useEffect(() => {
    if (!open || debounced.length < 2) {
      setPeople([]);
      setCards([]);
      setCollections([]);
      setIsSearching(false);
      return;
    }
    let cancelled = false;
    setIsSearching(true);
    setActive(0);
    void Promise.allSettled([
      searchPlayers(debounced),
      getCatalogue({ q: debounced, limit: MAX_PER_SECTION, suggest: false }),
      listCollectionSets(),
    ]).then(([players, catalogue, sets]) => {
      if (cancelled) return;
      if (players.status === 'fulfilled')
        setPeople(players.value.players.slice(0, MAX_PER_SECTION));
      if (catalogue.status === 'fulfilled')
        setCards(catalogue.value.cards.slice(0, MAX_PER_SECTION));
      if (sets.status === 'fulfilled') {
        const needle = plainText(debounced);
        setCollections(
          sets.value.sets
            .filter((entry) => plainText(entry.category).includes(needle))
            .slice(0, MAX_PER_SECTION)
            .map((entry) => ({ category: entry.category, owned: entry.owned, total: entry.total })),
        );
      }
      setAnswered(debounced);
      setIsSearching(false);
    });
    return () => {
      cancelled = true;
    };
  }, [open, debounced]);

  const suggestions: Suggestion[] = useMemo(
    () => [
      ...people.map((match): Suggestion => ({
        kind: 'person',
        id: `person:${match.id}`,
        label: match.username,
        detail: match.cards === null ? 'Private profile' : formatCount(match.cards, 'card'),
        match,
      })),
      ...cards.map((card): Suggestion => ({
        kind: 'card',
        id: `card:${card.id}`,
        label: card.displayTitle,
        detail: card.rarityLabel,
        card,
      })),
      ...collections.map((entry): Suggestion => ({
        kind: 'collection',
        id: `collection:${entry.category}`,
        label: entry.category,
        detail: `${entry.owned}/${entry.total} collected`,
      })),
    ],
    [people, cards, collections],
  );

  const go = useCallback(
    (suggestion: Suggestion) => {
      setOpen(false);
      if (suggestion.kind === 'person') router.push(`/profile?userId=${suggestion.match.id}`);
      else if (suggestion.kind === 'card')
        router.push(`/catalog?q=${encodeURIComponent(suggestion.card.displayTitle)}`);
      else {
        const href = `/collection/sets?category=${encodeURIComponent(suggestion.label)}`;
        // The sets page reads its address when it loads its sets, so from
        // that page itself the set needs a fresh load.
        if (window.location.pathname === '/collection/sets') window.location.assign(href);
        else router.push(href);
      }
    },
    [router],
  );

  function onInputKey(event: React.KeyboardEvent) {
    if (event.key === 'Escape') {
      setOpen(false);
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive((index) => (suggestions.length === 0 ? 0 : (index + 1) % suggestions.length));
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((index) =>
        suggestions.length === 0 ? 0 : (index - 1 + suggestions.length) % suggestions.length,
      );
      return;
    }
    if (event.key === 'Enter') {
      // Closing gives the focus back to the search button, which this same key would press.
      event.preventDefault();
      const current = answered.trim() === query.trim() ? suggestions[active] : undefined;
      if (current) go(current);
      else if (query.trim().length >= 2) {
        // Pressed before the suggestions came: the catalog answers instead.
        setOpen(false);
        router.push(`/catalog?q=${encodeURIComponent(query.trim())}`);
      }
    }
  }

  if (!open) return null;

  const showResults = debounced.length >= 2;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/70 p-4 pt-[12vh]"
      onClick={() => setOpen(false)}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Search people, cards and sets"
        className="w-full max-w-lg overflow-hidden rounded-2xl border border-[var(--border2)] bg-[var(--panel-solid)] shadow-[var(--shadow-raised-lg)]"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-[var(--border)] px-4">
          <Search className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onInputKey}
            placeholder="Search people, cards, sets…"
            aria-label="Search people, cards and sets"
            aria-expanded={showResults}
            aria-controls="search-palette-list"
            aria-activedescendant={suggestions[active] ? suggestions[active].id : undefined}
            role="combobox"
            aria-autocomplete="list"
            className="w-full bg-transparent py-3.5 text-sm text-ink placeholder:text-ink-muted focus-visible:!ring-0"
          />
          {isSearching ? (
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-ink-muted" aria-hidden />
          ) : null}
        </div>

        {showResults ? (
          suggestions.length > 0 ? (
            <ul
              id="search-palette-list"
              role="listbox"
              aria-label="Suggestions"
              className="max-h-80 overflow-y-auto p-2"
            >
              {suggestions.map((suggestion, index) => (
                <li
                  key={suggestion.id}
                  id={suggestion.id}
                  role="option"
                  aria-selected={index === active}
                >
                  <button
                    type="button"
                    onMouseEnter={() => setActive(index)}
                    onClick={() => go(suggestion)}
                    className={cn(
                      'flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left transition-colors',
                      index === active ? 'bg-black/5 dark:bg-white/10' : 'bg-transparent',
                    )}
                  >
                    <span aria-hidden className="text-ink-muted">
                      {suggestion.kind === 'person' ? (
                        <UserRound className="h-4 w-4" />
                      ) : suggestion.kind === 'card' ? (
                        <RectangleVertical className="h-4 w-4" />
                      ) : (
                        <BookOpen className="h-4 w-4" />
                      )}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-sm text-ink">
                      {suggestion.label}
                      <span className="ml-2 truncate text-xs text-ink-muted">
                        {suggestion.detail}
                      </span>
                    </span>
                    <span className="shrink-0 text-xs capitalize text-ink-muted">
                      {suggestion.kind}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : !isSearching ? (
            <p className="px-4 py-6 text-center text-sm text-ink-muted">
              No matches for “{debounced}”.
            </p>
          ) : null
        ) : (
          <p className="px-4 py-6 text-center text-sm text-ink-muted">
            Enter at least two characters to search.
          </p>
        )}

        <p className="hidden border-t border-[var(--border)] px-4 py-2.5 text-xs text-ink-muted sm:block">
          ↑↓ move · Enter go · Esc close · / or ⌘K opens this anywhere
        </p>
      </div>
      <span className="sr-only">
        <CornerDownLeft className="h-4 w-4" aria-hidden />
      </span>
    </div>
  );
}
