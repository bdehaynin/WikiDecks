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
import { ArrowRight, BookOpen, CornerDownLeft, Loader2, Search } from 'lucide-react';

import {
  getCatalogue,
  listCollectionSets,
  searchPlayers,
  type PlayerSearchMatch,
  type PurchasedCard,
} from '@/lib/api-client';
import { matchNames } from '@/lib/search-rank';
import { formatCount } from '@/lib/format';
import { cn } from '@/lib/cn';
import { isComposing } from '@/lib/typing';
import { useDebouncedValue } from '@/lib/use-debounced-value';
import { RARITY_COLORS, RARITY_TEXT } from '@/lib/rarity-styles';
import { useBackToClose } from './use-back-to-close';
import { UserAvatar } from './user-avatar';

/** Window event that opens the palette (sidebar buttons use this too). */
export const OPEN_SEARCH_EVENT = 'wikidecks:open-search';

export function openSearchPalette(): void {
  window.dispatchEvent(new CustomEvent(OPEN_SEARCH_EVENT));
}

const MAX_PER_SECTION = 5;

/** The names of cards and sets hold spaces, which an id cannot. */
const optionId = (index: number) => `search-palette-option-${index}`;

/** The pages a player may type the name of, with the other names they go by. */
const PAGES: ReadonlyArray<{ href: string; label: string; also?: string }> = [
  { href: '/pack', label: 'Packs', also: 'boosters' },
  { href: '/battle', label: 'Battle', also: 'quick match duel' },
  { href: '/rewards', label: 'Rewards', also: 'quests achievements' },
  { href: '/rewards/rankings', label: 'Rankings', also: 'leaderboard ladder' },
  { href: '/collection', label: 'Collection', also: 'my cards' },
  { href: '/collection/wishlist', label: 'Wishlist' },
  { href: '/collection/sets', label: 'Sets' },
  { href: '/collection/trade-up', label: 'Trade up' },
  { href: '/catalog', label: 'Catalog' },
  { href: '/trades', label: 'Trades' },
  { href: '/auctions', label: 'Auctions', also: 'auction house market' },
  { href: '/guilds', label: 'Guilds' },
  { href: '/friends', label: 'Friends' },
  { href: '/messages', label: 'Messages' },
  { href: '/notifications', label: 'Notifications' },
  { href: '/profile', label: 'Profile' },
  { href: '/settings', label: 'Settings', also: 'password email account theme' },
];

/** The pages whose name starts with what was typed, two at most: the search is for cards first. */
function pagesNamed(typed: string) {
  const wanted = typed.trim().toLowerCase();
  if (wanted.length < 3) return [];
  return PAGES.filter(({ label, also = '' }) =>
    [label.toLowerCase(), also, ...also.split(' ')].some((name) => name.startsWith(wanted)),
  ).slice(0, 2);
}

type Suggestion =
  | { kind: 'page'; id: string; label: string; detail: string; href: string }
  | { kind: 'player'; id: string; label: string; detail: string; match: PlayerSearchMatch }
  | { kind: 'card'; id: string; label: string; detail: string; card: PurchasedCard }
  | { kind: 'set'; id: string; label: string; detail: string };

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
  /** Every set at once, whatever is typed: read once each time the search opens. */
  const allSets = useRef<ReturnType<typeof listCollectionSets> | null>(null);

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
      setAnswered('');
      setActive(0);
      allSets.current = null;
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
    const reading = (allSets.current ??= listCollectionSets());
    reading.catch(() => {
      // The next word typed asks again.
      if (allSets.current === reading) allSets.current = null;
    });
    void Promise.allSettled([
      searchPlayers(debounced),
      getCatalogue({ q: debounced, sort: 'best', limit: MAX_PER_SECTION, suggest: false }),
      reading,
    ]).then(([players, catalogue, sets]) => {
      if (cancelled) return;
      // A part that failed shows nothing: Enter would open an answer to the previous search.
      setPeople(
        players.status === 'fulfilled' ? players.value.players.slice(0, MAX_PER_SECTION) : [],
      );
      setCards(
        catalogue.status === 'fulfilled' ? catalogue.value.cards.slice(0, MAX_PER_SECTION) : [],
      );
      setCollections(
        sets.status === 'fulfilled'
          ? matchNames(sets.value.sets, debounced, (entry) => entry.category)
              .slice(0, MAX_PER_SECTION)
              .map((entry) => ({
                category: entry.category,
                owned: entry.owned,
                total: entry.total,
              }))
          : [],
      );
      setAnswered(debounced);
      setIsSearching(false);
    });
    return () => {
      cancelled = true;
    };
  }, [open, debounced]);

  function moveTo(index: number) {
    setActive(index);
    document.getElementById(optionId(index))?.scrollIntoView?.({ block: 'nearest' });
  }

  const suggestions: Suggestion[] = useMemo(() => {
    const players = people.map((match): Suggestion => ({
      kind: 'player',
      id: `player:${match.id}`,
      label: match.username,
      detail: match.cards === null ? 'Private profile' : formatCount(match.cards, 'card'),
      match,
    }));
    const pages = pagesNamed(answered).map(({ href, label }): Suggestion => ({
      kind: 'page',
      id: `page:${href}`,
      label,
      detail: '',
      href,
    }));
    // Cards come first: most names contain the first letters of something. A page or a player
    // whose whole name was typed is the one looked for, so that one stays on top.
    const wanted = answered.trim().toLowerCase();
    const named = (entry: Suggestion) => entry.label.toLowerCase() === wanted;
    return [
      ...pages.filter(named),
      ...players.filter(named),
      ...cards.map((card): Suggestion => ({
        kind: 'card',
        id: `card:${card.id}`,
        label: card.displayTitle,
        detail: card.rarityLabel,
        card,
      })),
      ...pages.filter((entry) => !named(entry)),
      ...players.filter((entry) => !named(entry)),
      ...collections.map((entry): Suggestion => ({
        kind: 'set',
        id: `set:${entry.category}`,
        label: entry.category,
        detail: `${entry.owned}/${entry.total} collected`,
      })),
    ];
  }, [people, cards, collections, answered]);

  const go = useCallback(
    (suggestion: Suggestion) => {
      setOpen(false);
      if (suggestion.kind === 'page') router.push(suggestion.href);
      else if (suggestion.kind === 'player') router.push(`/profile?userId=${suggestion.match.id}`);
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
    if (isComposing(event)) return;
    if (event.key === 'Escape') {
      setOpen(false);
      return;
    }
    if (event.key === 'Tab') {
      // The field is the window's only stop: Tab would reach the page behind.
      event.preventDefault();
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (suggestions.length > 0) moveTo((active + 1) % suggestions.length);
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (suggestions.length > 0) moveTo((active - 1 + suggestions.length) % suggestions.length);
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
  const listed = showResults && suggestions.length > 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/70 p-4 pt-[12dvh]"
      onClick={() => setOpen(false)}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Search cards, players and sets"
        className="w-full max-w-lg overflow-hidden rounded-2xl border border-[var(--border2)] bg-[var(--panel-solid)] [box-shadow:var(--shadow-raised-lg)]"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-[var(--border)] px-4">
          <Search className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onInputKey}
            placeholder="Search cards, players, sets…"
            aria-label="Search cards, players and sets"
            aria-expanded={listed}
            aria-controls={listed ? 'search-palette-list' : undefined}
            aria-activedescendant={listed && suggestions[active] ? optionId(active) : undefined}
            role="combobox"
            aria-autocomplete="list"
            className="w-full bg-transparent py-3.5 text-sm text-ink placeholder:text-ink-muted focus-visible:outline-none"
          />
          {isSearching ? (
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-ink-muted" aria-hidden />
          ) : null}
        </div>

        {showResults ? (
          listed ? (
            <ul
              id="search-palette-list"
              role="listbox"
              aria-label="Suggestions"
              className="max-h-[min(26rem,60dvh)] overflow-y-auto p-2"
            >
              {suggestions.map((suggestion, index) => (
                <li
                  key={suggestion.id}
                  id={optionId(index)}
                  role="option"
                  aria-selected={index === active}
                  // Keeps the focus in the field.
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseMove={() => setActive(index)}
                  onClick={() => go(suggestion)}
                  className={cn(
                    'flex cursor-pointer select-none items-center gap-3 rounded-xl px-3 py-2 transition-colors',
                    index === active ? 'bg-black/5 dark:bg-white/10' : 'bg-transparent',
                  )}
                >
                  <span aria-hidden className="shrink-0">
                    {suggestion.kind === 'player' ? (
                      <UserAvatar
                        username={suggestion.match.username}
                        src={suggestion.match.avatar}
                        avatarCard={suggestion.match.avatarCard}
                        size={36}
                        textClassName="text-sm"
                      />
                    ) : suggestion.kind === 'card' ? (
                      <span
                        className="block rounded-lg border-2"
                        style={{ borderColor: RARITY_COLORS[suggestion.card.rarity].base }}
                      >
                        <UserAvatar
                          username={suggestion.card.displayTitle}
                          avatarCard={
                            suggestion.card.imageUrl
                              ? {
                                  ...suggestion.card,
                                  imageUrl: suggestion.card.imageUrl,
                                  cardId: suggestion.card.id,
                                  focalX: 50,
                                  focalY: 30,
                                }
                              : null
                          }
                          size={32}
                          roundedClass="rounded-md"
                          textClassName="text-sm"
                        />
                      </span>
                    ) : (
                      <span className="grid h-9 w-9 place-items-center rounded-lg bg-surface-sunken text-ink-muted">
                        {suggestion.kind === 'page' ? (
                          <ArrowRight className="h-4 w-4" />
                        ) : (
                          <BookOpen className="h-4 w-4" />
                        )}
                      </span>
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm text-ink">{suggestion.label}</span>
                    {suggestion.detail ? (
                      <span
                        className={cn(
                          'block truncate text-xs',
                          suggestion.kind === 'card'
                            ? RARITY_TEXT[suggestion.card.rarity]
                            : 'text-ink-muted',
                        )}
                      >
                        {suggestion.detail}
                      </span>
                    ) : null}
                  </span>
                  <span className="shrink-0 text-xs capitalize text-ink-muted">
                    {suggestion.kind}
                  </span>
                </li>
              ))}
            </ul>
          ) : !isSearching && answered === debounced ? (
            <p className="px-4 py-6 text-center text-sm text-ink-muted">
              No matches for “{debounced}”.
            </p>
          ) : null
        ) : (
          <p className="px-4 py-6 text-center text-sm text-ink-muted">
            Enter at least two characters to search.
          </p>
        )}

        <p className="hidden border-t border-[var(--border)] px-4 py-2.5 text-xs text-ink-muted sm:block [@media(pointer:coarse)]:hidden">
          ↑↓ move · Enter go · Esc close · / or ⌘K opens this anywhere
        </p>
      </div>
      <span className="sr-only">
        <CornerDownLeft className="h-4 w-4" aria-hidden />
      </span>
    </div>
  );
}
