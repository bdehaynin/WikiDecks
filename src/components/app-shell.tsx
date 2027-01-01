'use client';

/**
 * components/app-shell.tsx
 * ---------------------------------------------------------------------------
 * Application frame: fixed left sidebar on desktop, compact top bar on
 * mobile, coin balance pinned top-right of the content area.
 *
 * ## Layout contract
 *
 * - Desktop (`xl:` and up): `w-60` sidebar fixed to the viewport edge on a
 *   near-black background; content is offset with `xl:pl-[16.5rem]`.
 * - Mobile: a slim top bar (logo, coins) sits above the content. A fixed
 *   bottom tab bar (Packs, Battle, Collection, Auctions, More) gives thumbs
 *   one-tap travel; More opens a compact menu for everything else.
 * - Tablet: the same frame, with nine destinations in the bottom bar.
 *
 * Session and balance state come from the existing providers, so this file
 * owns no data fetching - it only arranges what `useSession` and
 * `usePlayer` already provide.
 */

import Link from 'next/link';
import { NOT_AFFILIATED, SELLER } from '@/lib/legal';
import { usePathname } from 'next/navigation';
import { useSession } from 'next-auth/react';
import {
  Fragment,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import {
  ArrowLeftRight,
  BookMarked,
  BookOpen,
  Crown,
  Loader2,
  MessageCircle,
  MessageSquarePlus,
  MoreHorizontal,
  PackageOpen,
  Search,
  Settings,
  Store,
  Swords,
  Trophy,
  UserPlus,
  UserRound,
  Users,
} from 'lucide-react';

import { askOnTap, askOnTapFor } from '@/lib/ask-on-tap';
import { cn } from '@/lib/cn';
import { DISCORD_URL } from '@/lib/community';
import { GUEST_PACK_PATH } from '@/lib/guest-pack';
import { formatCompact, formatNumber } from '@/lib/format';
import { bottomBarPin } from '@/lib/visual-viewport-pin';

import { KeepFocus } from '@/components/keep-focus';
import { useBackScroll } from '@/components/use-kept-place';
import { usePlayer } from './player-provider';
import { useEarly } from './early-link';
import { Logo } from './logo';
import { ThemeIconButton } from './theme-provider';
import { NotificationBell } from './notification-bell';
import { MobileInstallBanner } from './mobile-install-banner';
import { NotificationPrompt } from './notification-prompt';
import { WelcomeNameBubble } from './welcome-name-bubble';
import { WikicoinIcon } from './wikicoin-icon';
import { WikicoinStoreModal } from './wikicoin-store-modal';
import { SearchPalette, openSearchPalette } from './search-palette';
import { SalesTermsConsentHost } from './sales-terms-consent-host';
import { FeedbackHost, openFeedback } from './feedback-dialog';
import { SeasonalDecorations, SeasonalGarland } from './seasonal-decorations';
import { useUnreadMessages } from './use-unread-messages';
import { useBackToClose } from './use-back-to-close';
import { useReadyRewards } from './use-ready-rewards';

/**
 * Sidebar destinations, grouped so the list reads as a few short sections
 * instead of one long column. Order inside each group is by how often a
 * player goes there.
 */
const NAV_ITEMS = [
  { href: '/pack', label: 'Packs', icon: PackageOpen, group: 'Play' },
  { href: '/battle', label: 'Battle', icon: Swords, group: 'Play' },
  { href: '/rewards', label: 'Rewards', icon: Trophy, group: 'Play' },
  { href: '/collection', label: 'Collection', icon: BookMarked, group: 'Collection' },
  { href: '/catalog', label: 'Catalog', icon: BookOpen, group: 'Collection' },
  { href: '/trades', label: 'Trades', icon: ArrowLeftRight, group: 'Market' },
  { href: '/auctions', label: 'Auctions', icon: Store, group: 'Market' },
  { href: '/guilds', label: 'Guilds', icon: Users, group: 'Social' },
  { href: '/friends', label: 'Friends', icon: UserPlus, group: 'Social' },
  { href: '/messages', label: 'Messages', icon: MessageCircle, group: 'Social' },
  { href: '/profile', label: 'Profile', icon: UserRound, group: 'You' },
  { href: '/settings', label: 'Settings', icon: Settings, group: 'You' },
] as const;

/** Thumb-reach travel for mobile: four top destinations plus a More menu. */
const BOTTOM_NAV_ITEMS = [
  { href: '/pack', label: 'Packs', icon: PackageOpen },
  { href: '/battle', label: 'Battle', icon: Swords },
  { href: '/collection', label: 'Collection', icon: BookMarked },
  { href: '/auctions', label: 'Auctions', icon: Store },
] as const;

/** A tablet has room for most destinations, in the order of the computer's side menu. */
const TABLET_NAV_HREFS: ReadonlySet<string> = new Set([
  '/pack',
  '/battle',
  '/rewards',
  '/collection',
  '/catalog',
  '/trades',
  '/auctions',
  '/guilds',
  '/friends',
  '/messages',
]);
const TABLET_NAV_ITEMS = NAV_ITEMS.filter((item) => TABLET_NAV_HREFS.has(item.href));

type TabItem = { href: string; label: string; icon: typeof PackageOpen };

function tabItemsFor(tablet: boolean): readonly TabItem[] {
  return tablet ? TABLET_NAV_ITEMS : BOTTOM_NAV_ITEMS;
}

/**
 * `/` only sends a signed-in player on to their packs: linking there directly
 * saves the server three requests on every page load.
 */
function homeHrefFor(status: 'authenticated' | 'loading' | 'unauthenticated') {
  return status === 'unauthenticated' ? '/' : '/pack';
}

function matchesNavHref(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(`${href}/`);
}

/**
 * True when the page is one the More menu leads to (every sidebar destination
 * without its own bottom tab, plus Go Pro), so the More tab can carry the
 * highlight instead of leaving the bar with no active item.
 */
function isMoreNavPath(pathname: string, tabs: readonly TabItem[]) {
  if (tabs.some((item) => matchesNavHref(pathname, item.href))) return false;
  return (
    matchesNavHref(pathname, '/pro') ||
    NAV_ITEMS.some((item) => matchesNavHref(pathname, item.href))
  );
}

const DESKTOP_LAYOUT = '(min-width: 1280px)';
/** Not a phone held sideways, which is as wide but has no height to spare. */
const TABLET_LAYOUT = '(min-width: 768px) and (min-height: 501px)';

const noSubscription = () => () => undefined;

function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    useCallback(
      (onChange: () => void) => {
        if (typeof window.matchMedia !== 'function') return () => {};
        const media = window.matchMedia(query);
        media.addEventListener('change', onChange);
        return () => media.removeEventListener('change', onChange);
      },
      [query],
    ),
    () => typeof window.matchMedia === 'function' && window.matchMedia(query).matches,
    () => false,
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  useBackScroll(pathname);
  const { status } = useSession();
  const homeHref = homeHrefFor(status);
  useEffect(() => askOnTapFor(status === 'authenticated'), [status]);
  const [drawerOpen, setDrawerOpen] = useState(false);
  useEffect(() => {
    if (!drawerOpen) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setDrawerOpen(false);
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [drawerOpen]);
  useBackToClose(drawerOpen, () => setDrawerOpen(false));
  const desktopLayout = useMediaQuery(DESKTOP_LAYOUT);
  // The server cannot know the screen, so it sends the side menu to all (CSS hides it on phones):
  // on a computer the menu is there, and works, before the page's code runs.
  const hydrated = useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  );
  const tabs = tabItemsFor(useMediaQuery(TABLET_LAYOUT));
  const readyRewards = useReadyRewards(pathname, status === 'authenticated');
  const unreadMessages = useUnreadMessages();

  // Signed-out marketing page: full-bleed landing with its own sticky
  // signup panel, no sidebar or top bars. Signed-in visitors never land
  // here (`/` redirects to `/pack`), so the chromeless frame only
  // ever wraps signed-out content.
  // A season recap opened from a shared link is the same: a visitor without
  // an account has no use for the game's menus, so the page brings its own
  // small header instead.
  const sharedRecap = pathname.startsWith('/recap/');
  if (
    (['/', '/welcome', GUEST_PACK_PATH, '/login', '/register'].includes(pathname) || sharedRecap) &&
    status !== 'authenticated'
  ) {
    return (
      <div className="min-h-screen">
        {children}
        <SeasonalDecorations />
      </div>
    );
  }

  return (
    <div className="min-h-screen">
      <KeepFocus />
      <a
        href="#content"
        onClick={(event) => {
          // Not a real jump: pages read the address's # for their own tabs.
          event.preventDefault();
          document.getElementById('content')?.focus();
        }}
        className="btn-primary sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100]"
      >
        Skip to content
      </a>
      <SeasonalDecorations layout="shell" />

      {/* Desktop sidebar: a floating glass panel, inset from the viewport
          edge, per the theme handoff (every other surface in the shell sits
          flush against its edge). */}
      <aside className="fixed inset-y-4 left-4 z-40 hidden w-60 flex-col rounded-xl border border-[var(--border)] bg-[var(--panel)] p-3 backdrop-blur-xl [box-shadow:var(--shadow-raised-lg)] xl:flex">
        {desktopLayout || !hydrated ? (
          <SidebarBody
            onNavigate={() => undefined}
            readyRewards={readyRewards}
            unreadMessages={unreadMessages}
          />
        ) : null}
      </aside>

      {/* Mobile top bar. Navigation lives in the bottom tabs and More menu. */}
      <div className="phone-top-bar sticky top-0 z-40 flex items-center gap-3 border-b border-[var(--border)] bg-[var(--panel)] px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top,0px))] backdrop-blur-md xl:hidden">
        <Logo size={32} wordFrom="sm" href={homeHref} className="phone-top-bar-logo" />
        <ThemeIconButton className="phone-top-bar-theme" />
        {!desktopLayout ? <NotificationBell /> : null}
        <div className="ml-auto flex items-center gap-1">
          <SearchButton />
          <TopCoins />
          {status === 'unauthenticated' ? (
            <>
              <Link href="/login" className="btn-ghost whitespace-nowrap px-3 py-1.5 text-sm">
                Sign in
              </Link>
              <Link href="/register" className="btn-primary whitespace-nowrap px-3 py-1.5 text-sm">
                Sign up
              </Link>
            </>
          ) : null}
        </div>
        {!desktopLayout ? <SeasonalGarland className="inset-x-0 top-[calc(100%-6px)]" /> : null}
      </div>

      {/* Compact mobile More menu, positioned above its bottom-right tab. */}
      {drawerOpen && !desktopLayout ? (
        <div
          className="fixed inset-0 z-50 xl:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="More navigation"
        >
          <div className="absolute inset-0" onClick={() => setDrawerOpen(false)} aria-hidden />
          <div className="absolute bottom-[calc(4.5rem+env(safe-area-inset-bottom))] right-2 z-10 max-h-[calc(100dvh-6rem-env(safe-area-inset-bottom))] w-[min(16rem,calc(100vw-1rem))] overflow-y-auto rounded-xl border border-[var(--border2)] bg-[var(--panel-solid)] p-2 [box-shadow:var(--shadow-raised-lg)]">
            <SidebarBody
              onNavigate={() => setDrawerOpen(false)}
              showBrand={false}
              sheet
              mobileMore
              tabs={tabs}
              readyRewards={readyRewards}
              unreadMessages={unreadMessages}
            />
          </div>
        </div>
      ) : null}

      {/* Content: offset for the desktop sidebar, coins pinned top-right. */}
      <div className="xl:pl-[16.5rem]">
        {/* As tall as the window, so the footer of a short page sits at the bottom. */}
        <div className="mx-auto flex min-h-[calc(100dvh-4rem)] w-full max-w-7xl flex-col px-4 sm:px-6 lg:px-8 xl:min-h-dvh">
          <div className="hidden items-center justify-end gap-2 pt-5 xl:flex">
            <SearchButton />
            <TopCoins />
          </div>

          <main
            id="content"
            tabIndex={-1}
            className="pb-16 pt-4 outline-none xl:pt-2 max-xl:[html[data-season]_&]:pt-6"
          >
            <WelcomeNameBubble />
            {/*
              Never straight inside <main>: when the page's content arrives a moment late, the
              React inside Next.js 15.5 starts <main> again, takes its first child for it, and
              draws the whole site again (error 418). React 19.3 has this fixed.
            */}
            <Fragment>{children}</Fragment>
          </main>

          <footer
            className={cn(
              'app-footer mt-auto border-t border-[var(--border)] pt-8 xl:pb-8',
              // The bottom bar only exists for signed-in players.
              status === 'unauthenticated'
                ? 'pb-[calc(2rem+env(safe-area-inset-bottom))]'
                : 'pb-[calc(5.5rem+env(safe-area-inset-bottom))]',
            )}
          >
            <p className="mb-2 text-xs text-[var(--text2)]">{NOT_AFFILIATED}</p>
            <p className="text-xs text-[var(--muted)]">
              Card data derived from{' '}
              <a
                href="https://en.wikipedia.org"
                target="_blank"
                rel="noopener noreferrer"
                className="text-[var(--text2)] underline underline-offset-2 hover:text-[var(--accent-text)]"
              >
                English Wikipedia
              </a>{' '}
              via the Wikimedia APIs. Wikipedia article text is available under CC BY-SA 4.0; images
              may have separate author credits and license terms on their source pages.
            </p>
            <nav aria-label="Legal" className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs">
              <Link
                href="/legal/terms"
                prefetch={false}
                className="text-[var(--text2)] hover:text-[var(--accent-text)]"
              >
                Terms
              </Link>
              <Link
                href="/legal/privacy"
                prefetch={false}
                className="text-[var(--text2)] hover:text-[var(--accent-text)]"
              >
                Privacy
              </Link>
              <Link
                href="/legal/notice"
                prefetch={false}
                className="text-[var(--text2)] hover:text-[var(--accent-text)]"
              >
                Legal notice
              </Link>
              <a
                href={`mailto:${SELLER.contactEmail}`}
                className="text-[var(--text2)] hover:text-[var(--accent-text)]"
              >
                Contact
              </a>
              {DISCORD_URL ? (
                <a
                  href={DISCORD_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[var(--text2)] hover:text-[var(--accent-text)]"
                >
                  Discord
                </a>
              ) : null}
            </nav>
          </footer>
        </div>
      </div>

      {/* Post-login mobile install sheet (self-gates on session + viewport). */}
      <MobileInstallBanner />
      {/* Once installed to the home screen: offer to turn on push notifications. */}
      <NotificationPrompt />
      {/* Global command-menu search (people, cards, collections). */}
      <SearchPalette />
      {/* Terms of Sale consent before a first real-money checkout. */}
      <SalesTermsConsentHost />
      <FeedbackHost />
      {/* Thumb travel for signed-in mobile players (desktop has the sidebar). */}
      {status === 'authenticated' ? (
        <BottomNav
          tabs={tabs}
          onMore={() => setDrawerOpen(true)}
          readyRewards={readyRewards}
          unreadMessages={unreadMessages}
        />
      ) : null}
    </div>
  );
}

/**
 * Fixed bottom tab bar, mobile only. Four destinations ride as links with
 * the active one highlighted; More opens a compact menu for everything else
 * (guilds, duels, settings, …). The `main` bottom padding clears it; the
 * safe-area inset keeps it off the home indicator.
 */
function BottomNav({
  tabs,
  onMore,
  readyRewards,
  unreadMessages,
}: {
  tabs: readonly TabItem[];
  onMore: () => void;
  readyRewards: number;
  unreadMessages: number;
}) {
  const pathname = usePathname();
  const moreActive = isMoreNavPath(pathname, tabs);
  // Rewards and unread messages mark their own tab where they have one.
  const rewardsTab = tabs.some((item) => item.href === '/rewards');
  const messagesTab = tabs.some((item) => item.href === '/messages');
  const moreDot = (!rewardsTab && readyRewards > 0) || (!messagesTab && unreadMessages > 0);
  const { navRef, probeRef } = usePinnedToVisualViewport();
  return (
    <>
      {/* Measures the layout viewport that `fixed` uses; see usePinnedToVisualViewport. */}
      <div ref={probeRef} aria-hidden className="pointer-events-none invisible fixed inset-0" />
      <nav
        ref={navRef}
        aria-label="Primary"
        data-bottom-nav=""
        className="fixed inset-x-0 bottom-0 z-40 origin-bottom-left border-t border-[var(--border)] bg-[var(--panel)] backdrop-blur-md xl:hidden [@media(max-height:500px)]:[body:has([data-pack-reveal])_&]:hidden"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      >
        <div className="grid auto-cols-fr grid-flow-col">
          {tabs.map((item) => {
            const Icon = item.icon;
            const isActive = matchesNavHref(pathname, item.href);
            return (
              // Fetched whole and at once: these are opened all the time, and a tap has no hover.
              <Link
                key={item.href}
                href={item.href}
                prefetch
                onNavigate={() => askOnTap(item.href)}
                aria-current={isActive ? 'page' : undefined}
                className={cn(
                  'flex min-h-11 flex-col items-center gap-0.5 px-1 pb-2 pt-2.5 text-[10px] font-medium transition-colors md:text-[11px] [@media(max-height:500px)]:min-h-9 [@media(max-height:500px)]:flex-row [@media(max-height:500px)]:justify-center [@media(max-height:500px)]:gap-1.5 [@media(max-height:500px)]:py-1',
                  isActive
                    ? 'text-[var(--accent-text)]'
                    : 'text-[var(--muted)] hover:text-[var(--text2)]',
                )}
              >
                <span className="relative">
                  <Icon className="h-5 w-5" aria-hidden strokeWidth={isActive ? 2.1 : 1.75} />
                  {(item.href === '/rewards' && readyRewards > 0) ||
                  (item.href === '/messages' && unreadMessages > 0) ? (
                    <TabDot />
                  ) : null}
                </span>
                {item.label}
              </Link>
            );
          })}
          <button
            type="button"
            onClick={onMore}
            aria-label="More navigation"
            data-active={moreActive ? 'true' : undefined}
            className={cn(
              'flex min-h-11 flex-col items-center gap-0.5 px-1 pb-2 pt-2.5 text-[10px] font-medium transition-colors md:text-[11px] [@media(max-height:500px)]:min-h-9 [@media(max-height:500px)]:flex-row [@media(max-height:500px)]:justify-center [@media(max-height:500px)]:gap-1.5 [@media(max-height:500px)]:py-1',
              moreActive
                ? 'text-[var(--accent-text)]'
                : 'text-[var(--muted)] hover:text-[var(--text2)]',
            )}
          >
            <span className="relative">
              <MoreHorizontal
                className="h-5 w-5"
                aria-hidden
                strokeWidth={moreActive ? 2.1 : 1.75}
              />
              {moreDot ? <TabDot testId="more-rewards-dot" /> : null}
            </span>
            More
          </button>
        </div>
      </nav>
    </>
  );
}

function TabDot({ testId }: { testId?: string }) {
  return (
    <span
      data-testid={testId}
      aria-hidden
      className="absolute -right-1 -top-0.5 h-2.5 w-2.5 rounded-full bg-amber-400 ring-2 ring-[var(--panel-solid)]"
    />
  );
}

/**
 * Keeps the bottom bar on screen after a pinch zoom, or when a page is wider
 * than the phone and the browser has widened (and lengthened) the layout
 * viewport: a plain `bottom: 0` bar then only shows once the player scrolls to
 * the very end. Writes the style directly to skip a React render per frame.
 */
function usePinnedToVisualViewport() {
  const navRef = useRef<HTMLElement>(null);
  const probeRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const viewport = window.visualViewport;
    const nav = navRef.current;
    const probe = probeRef.current;
    if (!viewport || !nav || !probe) return;
    let frame = 0;
    const place = () => {
      frame = 0;
      const layout = probe.getBoundingClientRect();
      const pin = bottomBarPin({
        visual: viewport,
        layout: { width: layout.width, height: layout.height },
      });
      nav.style.transform = pin?.transform ?? '';
      nav.style.width = pin?.width ?? '';
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(place);
    };
    place();
    viewport.addEventListener('resize', schedule);
    viewport.addEventListener('scroll', schedule);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      viewport.removeEventListener('resize', schedule);
      viewport.removeEventListener('scroll', schedule);
    };
  }, []);
  return { navRef, probeRef };
}

/** Magnifier button opening the global search palette. */
function SearchButton() {
  return (
    <button
      type="button"
      onClick={() => openSearchPalette()}
      aria-label="Search cards, players and sets"
      title="Search (/ or Ctrl+K)"
      className="rounded-lg p-1.5 text-[var(--text2)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--ink)]"
    >
      <Search className="h-5 w-5" aria-hidden />
    </button>
  );
}

function SidebarBody({
  onNavigate,
  showBrand = true,
  sheet = false,
  mobileMore = false,
  tabs = BOTTOM_NAV_ITEMS,
  readyRewards = 0,
  unreadMessages = 0,
}: {
  onNavigate: () => void;
  showBrand?: boolean;
  /** Compact mobile menu with the remaining destinations and account actions. */
  sheet?: boolean;
  /** Show only destinations not already present in the mobile tab bar. */
  mobileMore?: boolean;
  /** The destinations that tab bar holds on this screen. */
  tabs?: readonly TabItem[];
  /** Rewards waiting on the Rewards page, shown as a badge on its link. */
  readyRewards?: number;
  /** Players with messages waiting to be read, shown on the Messages link. */
  unreadMessages?: number;
}) {
  const pathname = usePathname();
  const { data: session, status } = useSession();
  // The menu shows every link at once. Fetching them all with each page made up a third of a
  // visit's requests.
  const early = useEarly();
  const badgeClass = cn(
    'ml-auto rounded-full bg-amber-400 px-1.5 font-bold text-amber-950',
    mobileMore ? 'text-[10px] leading-4' : 'text-[0.8em] leading-[1.6]',
  );
  const homeHref = homeHrefFor(status);
  const { isPro, coins } = usePlayer();
  // Until the account is read, only "Pro": a member should not be asked to go PRO on every page.
  const sellsPro = !isPro && (coins !== null || status === 'unauthenticated');
  const proLinkSize = mobileMore
    ? 'w-full py-2 text-xs'
    : 'py-[clamp(8px,calc(4vh-19px),12px)] text-[clamp(12px,1.9vh,14px)]';
  const proLink = (
    <Link
      href="/pro"
      {...early('/pro')}
      onClick={onNavigate}
      className={cn(
        'relative flex items-center justify-center gap-1.5 overflow-hidden rounded-lg px-3 font-bold uppercase tracking-wider transition-transform hover:scale-[1.02]',
        proLinkSize,
        isPro
          ? 'bg-gradient-to-r from-amber-400 to-yellow-500 text-black shadow-card'
          : // Same holo-foil idea in both themes, but the base tone flips: a
            // dark "special card" reads as premium on the dark theme, while
            // that same dark pill looked like a mismatched island dropped
            // onto the light theme, so light mode gets a pearly amber/violet
            // tint instead of a black box.
            'border border-amber-500/40 bg-gradient-to-br from-amber-100 via-rose-50 to-violet-100 text-[var(--ink)] shadow-[0_6px_16px_-10px_rgba(109,40,217,.3)] hover:border-amber-500/70 dark:border-amber-400/30 dark:from-[#1b1530] dark:via-[#241a3d] dark:to-[#120f22] dark:shadow-[0_6px_16px_-8px_rgba(0,0,0,.6)] dark:hover:border-amber-400/60',
      )}
      title={
        isPro
          ? 'WikiDecks PRO - manage subscription'
          : sellsPro
            ? 'Get WikiDecks PRO'
            : 'WikiDecks PRO'
      }
    >
      {/* Same foil-sweep recipe as the PRO upsell card, tuned lighter for the
          light-mode tint so it still reads on white instead of washing out. */}
      {!isPro ? (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-0 bg-[linear-gradient(115deg,transparent_30%,rgba(217,119,6,.18)_45%,rgba(124,58,237,.18)_50%,rgba(217,119,6,.18)_55%,transparent_70%)] bg-[length:200%_100%] motion-safe:animate-foil dark:bg-[linear-gradient(115deg,transparent_30%,rgba(252,211,77,.18)_45%,rgba(196,181,253,.22)_50%,rgba(252,211,77,.18)_55%,transparent_70%)]"
        />
      ) : null}
      <Crown
        className={cn(
          'relative',
          mobileMore ? 'h-3.5 w-3.5' : 'h-[1.15em] w-[1.15em]',
          isPro ? 'text-black' : 'text-amber-600 dark:text-amber-300',
        )}
        aria-hidden
      />
      <span className="relative">{sellsPro ? 'Go Pro' : 'Pro'}</span>
    </Link>
  );
  const feedbackButton = (
    <button
      type="button"
      onClick={() => {
        onNavigate();
        openFeedback();
      }}
      // A short laptop window keeps its height for the links above.
      className={cn(
        'flex w-full items-center justify-center gap-1.5 rounded-lg text-xs font-medium text-[var(--text2)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--ink)]',
        mobileMore ? 'min-h-11' : 'py-1.5 [@media(max-height:620px)]:hidden',
      )}
    >
      <MessageSquarePlus className="h-3.5 w-3.5" aria-hidden />
      Send feedback
    </button>
  );
  return (
    <>
      {showBrand ? (
        <div className="flex items-center gap-2 px-2 pb-3.5 pt-1.5">
          <Logo size={34} href={homeHref} />
          <ThemeIconButton className="ml-auto" />
          <NotificationBell />
        </div>
      ) : null}

      <nav
        aria-label="Main"
        className={cn(
          mobileMore
            ? 'flex flex-col space-y-0.5 py-1'
            : // On a computer the rows share the height of the window (up to a limit), and
              // the text grows with it. The smallest sizes let a short laptop window show
              // every link without scrolling.
              'flex min-h-0 flex-1 flex-col gap-[clamp(0px,calc(1vh-7px),2px)] overflow-y-auto px-0.5 py-1',
        )}
      >
        {NAV_ITEMS.filter((item) => !mobileMore || !tabs.some((tab) => tab.href === item.href)).map(
          (item, index, items) => {
            const Icon = item.icon;
            const isActive = pathname.startsWith(item.href);
            const startsGroup = index === 0 || items[index - 1]?.group !== item.group;

            return (
              <Fragment key={`${item.href}-${item.label}`}>
                {/* The phone's menu is too short to need headings: most would name one link. */}
                {startsGroup && !mobileMore ? (
                  <p className="shrink-0 px-2.5 pt-[clamp(6px,calc(3vh-14px),14px)] text-[clamp(10.5px,1.6vh,12.5px)] font-semibold uppercase tracking-[0.08em] text-[var(--muted)] first:pt-0.5">
                    {item.group}
                  </p>
                ) : null}
                <Link
                  href={item.href}
                  {...early(item.href)}
                  onClick={onNavigate}
                  aria-current={isActive ? 'page' : undefined}
                  className={cn(
                    cn(
                      'flex items-center whitespace-nowrap rounded-lg border border-transparent transition-colors',
                      mobileMore
                        ? 'min-h-11 gap-3 px-2.5 py-1 text-sm'
                        : 'max-h-[46px] min-h-7 flex-1 gap-3 px-2.5 text-[clamp(13.5px,2.3vh,17px)]',
                    ),
                    isActive
                      ? 'font-semibold text-[var(--accent-text)]'
                      : 'font-medium text-[var(--text2)] hover:bg-[var(--surface-hover)] hover:text-[var(--ink)]',
                  )}
                  style={
                    isActive
                      ? {
                          background: 'var(--nav-active-bg)',
                          borderColor: 'var(--nav-active-border)',
                          boxShadow: 'var(--nav-active-shadow)',
                        }
                      : undefined
                  }
                >
                  <Icon
                    className={cn('shrink-0', mobileMore ? 'h-5 w-5' : 'h-[1.3em] w-[1.3em]')}
                    aria-hidden
                    strokeWidth={isActive ? 2 : 1.75}
                  />
                  {item.label}
                  {item.href === '/rewards' && readyRewards > 0 ? (
                    <>
                      <span aria-hidden className={badgeClass}>
                        {readyRewards}
                      </span>
                      <span className="sr-only">
                        {`, ${readyRewards} ${readyRewards === 1 ? 'reward' : 'rewards'} ready`}
                      </span>
                    </>
                  ) : null}
                  {item.href === '/messages' && unreadMessages > 0 ? (
                    <>
                      <span aria-hidden className={badgeClass}>
                        {unreadMessages}
                      </span>
                      <span className="sr-only">, unread</span>
                    </>
                  ) : null}
                </Link>
              </Fragment>
            );
          },
        )}
      </nav>

      <div
        className={cn(
          'space-y-2 border-t pt-2.5',
          sheet ? 'mt-2 border-[var(--border)]' : 'mt-2 border-[var(--border)] p-0.5 pt-2.5',
        )}
      >
        {status === 'loading' ? (
          // As tall as the PRO button that takes its place, or the menu above it moves.
          <div
            className={cn(
              'animate-pulse rounded-lg border border-transparent bg-[var(--surface-hover)]',
              proLinkSize,
            )}
            aria-hidden
          >
            &nbsp;
          </div>
        ) : session?.user ? (
          sheet ? (
            <>
              {proLink}
              {feedbackButton}
              {!mobileMore ? (
                <p className="pt-1 text-[11.5px] leading-relaxed text-[var(--muted)]">
                  Card data derived from{' '}
                  <a
                    href="https://en.wikipedia.org"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[var(--text2)] underline underline-offset-2 hover:text-[var(--accent-text)]"
                  >
                    English Wikipedia
                  </a>{' '}
                  via the Wikimedia APIs. Wikipedia article text is available under CC BY-SA 4.0;
                  images may have separate author credits and license terms on their source pages.
                </p>
              ) : null}
            </>
          ) : (
            <>
              {proLink}
              {feedbackButton}
            </>
          )
        ) : (
          <>
            <Link href="/register" onClick={onNavigate} className="btn-primary flex w-full">
              Create account
            </Link>
            <Link href="/login" onClick={onNavigate} className="btn-ghost flex w-full">
              Sign in
            </Link>
          </>
        )}
      </div>
    </>
  );
}

/**
 * Live wikicoin balance, pinned top-right of the content area.
 *
 * Renders an em dash rather than `0` while the value is unknown, so a player
 * is never briefly told they are broke during a page load. Balances come
 * from `PlayerProvider` (the database, never the JWT) for the same reason.
 */
function TopCoins() {
  const { data: session, status } = useSession();
  const { coins, isLoading } = usePlayer();
  const [storeOpen, setStoreOpen] = useState(false);

  if (status === 'loading' || !session?.user) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => setStoreOpen(true)}
        aria-haspopup="dialog"
        data-coin-balance
        className="inline-flex items-center gap-1.5 rounded-lg bg-surface-raised px-3 py-1.5 text-sm text-ink-secondary ring-1 ring-surface-border transition-colors hover:ring-slate-500"
        title="WikiCoin balance - open the store"
      >
        <WikicoinIcon />
        {isLoading && coins === null ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin text-ink-muted" aria-hidden />
        ) : (
          <span className="font-mono tabular-nums text-ink">
            {coins === null ? (
              '-'
            ) : coins < 1_000_000 ? (
              formatNumber(coins)
            ) : (
              // Seven digits and more do not fit beside the phone's buttons.
              <>
                <span className="max-sm:hidden">{formatNumber(coins)}</span>
                <span className="sm:hidden">{formatCompact(coins)}</span>
              </>
            )}
          </span>
        )}
        <span className="sr-only">WikiCoins, open the store</span>
      </button>
      {storeOpen ? <WikicoinStoreModal onClose={() => setStoreOpen(false)} /> : null}
    </>
  );
}
