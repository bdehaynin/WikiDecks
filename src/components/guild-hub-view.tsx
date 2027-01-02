'use client';

import { SECTION_TABS, sectionTab } from '@/components/section-tabs';
import {
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useSession } from 'next-auth/react';
import {
  ArrowUpDown,
  Check,
  Ellipsis,
  Flag,
  Loader2,
  LogOut,
  MessageCircle,
  Pencil,
  QrCode,
  Share2,
  UserPlus,
} from 'lucide-react';
import {
  ApiError,
  sendFriendRequest,
  getGuild,
  getGuildHome,
  manageGuild,
  getCatalogue,
  setGuildWishlist,
  giftWishlistCard,
  joinGuild,
  leaveGuild,
  errorMessage,
  toDisplayCard,
  type GuildHome,
  type MyGuild,
  type PurchasedCard,
} from '@/lib/api-client';
import { keepAnswer, lastAnswer } from '@/lib/last-answer';
import { serverNow } from '@/lib/server-clock';
import { cn } from '@/lib/cn';
import { earnsMedal, formatTimeLeft } from '@/lib/leaderboard-hints';
import { formatCount, formatNumber } from '@/lib/format';
import { RARITY_COLORS, RARITY_TEXT } from '@/lib/rarity-styles';
import { RARITY_LABELS, type RarityTier } from '@/lib/scoring';
import { focusFirstItem, moveInMenu } from '@/components/keyboard-groups';
import { GuildEmblem } from './guild-emblem';
import { useToast } from './toast-provider';
import { timeAgo } from '@/lib/friends-feed';
import { UserAvatar } from './user-avatar';
import { useVisiblePolling } from '@/lib/use-visible-polling';
import { useDebouncedValue } from '@/lib/use-debounced-value';
import { useSearchSort } from '@/lib/use-search-sort';
import { SALE_POINTS_DAILY_LIMIT } from '@/lib/fair-play';
import { WEEKLY_REWARD_MIN_PLAYERS } from '@/lib/guilds';
import { isRunByGame } from '@/lib/house';
import { withNextPage } from '@/lib/next-page';
import { GuildChestPanel } from './guild-chest-panel';
import { HouseBadge } from './house-badge';
import { ConfirmDialog } from './confirm-dialog';
import { ModalShell } from './modal-shell';
import { shareLink } from '@/lib/share';
import { ReportDialog } from './report-dialog';
import { BoardRules, RankRow } from './rank-row';
import { RarityFilters } from './rarity-filters';
import { SelectMenu } from './select-menu';
import { WikiCard } from './wiki-card';
import {
  CardGridSizeControl,
  cardContentSize,
  cardGridClassName,
  useCardGridSize,
} from './card-grid-size';

const QrWindow = dynamic(() => import('./qr-window').then((mod) => mod.QrWindow), { ssr: false });

const CONTROL =
  'w-full rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 text-sm text-ink';
const TABS = ['home', 'chat', 'members', 'leaderboard'] as const;
type GuildWish = NonNullable<GuildHome['home']>['wishlist'][number];
type Tab = (typeof TABS)[number];

/** One line on what a member brings: cards, battle wins and this week's points. */
function memberStats(m: MyGuild['roster'][number]): string {
  return [
    formatCount(m.cardCount, 'card'),
    m.duelsWon > 0 ? formatCount(m.duelsWon, 'win') : null,
    m.score > 0 ? `${formatNumber(m.score)} pts this week`.replaceAll(' ', '\u00a0') : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** Brings the card requests into view for a player who comes from the notice about them. */
function ShowRequests({
  section,
  ready,
}: {
  section: RefObject<HTMLElement | null>;
  ready: boolean;
}) {
  const asked = useSearchParams()?.get('show') === 'requests';
  useEffect(() => {
    if (asked && ready) section.current?.scrollIntoView?.({ block: 'start' });
  }, [asked, ready, section]);
  return null;
}

/** A leader's action on a member, waiting for a yes in the WikiDecks dialog. */
type MemberConfirm = { action: 'transfer' | 'kick'; userId: string; username: string };

export function GuildInvitations({ onChanged }: { onChanged: () => void }) {
  const [data, setData] = useState<GuildHome | null>(null);
  const [link, setLink] = useState<{ guildId: string; name: string } | null>(null);
  const [error, setError] = useState('');
  /** Kept apart from `error`: reading the invitations must not wipe a dead link or a refusal. */
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try {
      setData(await getGuildHome());
      setLoadError('');
    } catch (e) {
      setLoadError(errorMessage(e, 'Couldn’t load guild invitations.'));
    }
  }, []);
  useVisiblePolling(load, 30_000);
  useEffect(() => {
    const guildId = new URLSearchParams(window.location.search).get('invite');
    if (!guildId) return;
    let active = true;
    // The guild's own name, never the link's: anyone can write a link.
    void getGuild(guildId)
      .then(({ guild }) => {
        if (active) setLink({ guildId, name: guild.name });
      })
      .catch(() => {
        if (active) setError('That invite link didn’t open. The guild may no longer exist.');
      });
    return () => {
      active = false;
    };
  }, []);
  async function respond(guildId: string, accept: boolean) {
    setBusy(true);
    setError('');
    try {
      if (accept) await joinGuild(guildId);
      else await manageGuild({ action: 'decline', guildId });
      setLink(null);
      window.history.replaceState(null, '', '/guilds');
      await load();
      if (accept) onChanged();
    } catch (e) {
      setError(errorMessage(e, 'Couldn’t respond to the invitation.'));
    } finally {
      setBusy(false);
    }
  }
  const invitations =
    data?.invitations.map((i) => ({ guildId: i.guildId, name: i.guild.name })) ?? [];
  if (link && !invitations.some((i) => i.guildId === link.guildId)) invitations.unshift(link);
  return (
    <div className="space-y-3">
      {error || loadError ? (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {error || loadError}
        </p>
      ) : null}
      {invitations.map((i) => (
        <section key={i.guildId} className="panel flex flex-wrap items-center gap-3 p-4">
          <p className="flex-1 text-sm text-ink">
            You’ve been invited to join <strong>{i.name}</strong>.
          </p>
          <button
            className="btn-primary"
            disabled={busy}
            onClick={() => void respond(i.guildId, true)}
          >
            Accept
          </button>
          <button
            className="btn-ghost"
            disabled={busy}
            onClick={() => void respond(i.guildId, false)}
          >
            Decline
          </button>
        </section>
      ))}
    </div>
  );
}

const MENU_ITEM =
  'flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm hover:bg-surface-sunken focus:bg-surface-sunken focus:outline-none';

/** Open state of a small menu that closes on Escape or a press outside it. */
function useMenu() {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      root.current?.querySelector('button')?.focus();
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  return { open, setOpen, root };
}

/** What a leader can do to a member. Rare and serious, so not in reach of a stray tap. */
function MemberMenu({
  username,
  disabled,
  onTransfer,
  onRemove,
}: {
  username: string;
  disabled: boolean;
  /** Missing for a member who can't lead. */
  onTransfer?: () => void;
  onRemove: () => void;
}) {
  const { open, setOpen, root } = useMenu();
  return (
    // At the right edge: the menu opens to the left, and off the side of a phone from anywhere else.
    <div ref={root} className="relative ml-auto">
      <button
        type="button"
        className="btn-ghost min-w-11 px-2"
        aria-label={`Manage ${username}`}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
      >
        <Ellipsis className="h-4 w-4" aria-hidden />
      </button>
      {open ? (
        <div
          ref={focusFirstItem}
          role="menu"
          onKeyDown={moveInMenu}
          aria-label={`Manage ${username}`}
          className="absolute right-0 z-20 mt-1 w-52 rounded-lg bg-surface-raised p-1 shadow-lg ring-1 ring-surface-border"
        >
          {onTransfer ? (
            <button
              type="button"
              role="menuitem"
              className={`${MENU_ITEM} text-ink`}
              onClick={() => {
                setOpen(false);
                onTransfer();
              }}
            >
              Transfer leadership
            </button>
          ) : null}
          <button
            type="button"
            role="menuitem"
            className={`${MENU_ITEM} text-red-700 dark:text-red-300`}
            onClick={() => {
              setOpen(false);
              onRemove();
            }}
          >
            Remove member
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** Guild actions that are not used every day: edit (leaders) and leave. */
function GuildMenu({
  canEdit,
  onEdit,
  onReport,
  onLeave,
}: {
  canEdit: boolean;
  onEdit: () => void;
  /** Left out for the leader, who can edit it, and for the game's own guilds. */
  onReport?: () => void;
  onLeave: () => void;
}) {
  const { open, setOpen, root } = useMenu();
  return (
    <div ref={root} className="relative ml-auto">
      <button
        type="button"
        className="btn-ghost max-sm:min-w-11 max-sm:px-2"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <Ellipsis className="h-4 w-4" aria-hidden />
        <span className="max-sm:sr-only">Guild menu</span>
      </button>
      {open ? (
        <div
          ref={focusFirstItem}
          role="menu"
          onKeyDown={moveInMenu}
          aria-label="Guild menu"
          className="absolute right-0 z-20 mt-1 w-48 rounded-lg bg-surface-raised p-1 shadow-lg ring-1 ring-surface-border"
        >
          {canEdit ? (
            <button
              type="button"
              role="menuitem"
              className={`${MENU_ITEM} text-ink`}
              onClick={() => {
                setOpen(false);
                onEdit();
              }}
            >
              <Pencil className="h-4 w-4" aria-hidden />
              Edit guild
            </button>
          ) : null}
          {onReport ? (
            <button
              type="button"
              role="menuitem"
              className={`${MENU_ITEM} text-ink`}
              onClick={() => {
                setOpen(false);
                onReport();
              }}
            >
              <Flag className="h-4 w-4" aria-hidden />
              Report guild
            </button>
          ) : null}
          <button
            type="button"
            role="menuitem"
            className={`${MENU_ITEM} text-red-700 dark:text-red-300`}
            onClick={() => {
              setOpen(false);
              onLeave();
            }}
          >
            <LogOut className="h-4 w-4" aria-hidden />
            Leave guild
          </button>
        </div>
      ) : null}
    </div>
  );
}

type GuildActivityEvent = NonNullable<GuildHome['home']>['activity'][number];

/** One line of the guild's activity feed, after the member's name. */
function activityLine(event: GuildActivityEvent): string {
  if (event.kind === 'CHEST') return `opened the ${event.chest}`;
  return event.kind === 'BATTLE'
    ? 'won a battle'
    : event.kind === 'AUCTION'
      ? 'sold a card at auction'
      : 'gifted a card';
}

/** An invite list this short needs no search field. */
const INVITES_WITHOUT_SEARCH = 10;
const INVITES_SHOWN = 60;

export function GuildHubDashboard({
  guild,
  onChanged,
  chat,
}: {
  guild: MyGuild;
  onChanged: () => void;
  chat: ReactNode;
}) {
  const selfId = useSession().data?.user?.id;
  // As last seen while it is read again.
  const seenKey = `guild:${guild.id}`;
  const [data, setData] = useState<GuildHome | null>(() => lastAnswer(seenKey, selfId));
  useEffect(() => {
    if (data?.home) keepAnswer(seenKey, selfId, data);
  }, [data, seenKey, selfId]);
  const [tab, setTab] = useState<Tab>('home');
  const [error, setError] = useState('');
  /** Kept apart from `error`, as above. */
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [modal, setModal] = useState<'edit' | 'invite' | 'wishlist' | 'report' | 'leave' | null>(
    null,
  );
  const [inviteSearch, setInviteSearch] = useState('');
  const [confirm, setConfirm] = useState<MemberConfirm | null>(null);
  const [giftFor, setGiftFor] = useState<GuildWish | null>(null);
  const [otherInvite, setOtherInvite] = useState<string | null>(null);
  const [name, setName] = useState(guild.name);
  const [description, setDescription] = useState(guild.description ?? '');
  const [scanning, setScanning] = useState(false);
  const [asked, setAsked] = useState<string[]>([]);
  const { notify } = useToast();
  const leaving = useRef(false);
  const requestsRef = useRef<HTMLElement>(null);
  const load = useCallback(async () => {
    try {
      const next = await getGuildHome();
      setData(next);
      setLoadError('');
      if (!next.home) {
        // Removed by the leader while the page was open: say so.
        if (!leaving.current) notify(`You are no longer in ${guild.name}.`, 'info');
        onChanged();
      }
    } catch (e) {
      setLoadError(errorMessage(e, 'Couldn’t load guild activity.'));
    }
  }, [onChanged, notify, guild.name]);
  useVisiblePolling(load, 30_000);
  // A refusal belongs to the window it was shown in.
  useEffect(() => setError(''), [modal, confirm]);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const value = params.get('tab');
    if (TABS.includes(value as Tab)) setTab(value as Tab);
    // An invite link to another guild opened while already in this one.
    const invite = params.get('invite');
    if (!invite || invite === guild.id) return;
    let active = true;
    void getGuild(invite)
      .then(({ guild: other }) => {
        if (active) setOtherInvite(other.name);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [guild.id]);
  async function befriend(id: string, username: string) {
    setBusy(true);
    try {
      const result = await sendFriendRequest(id);
      if (result.status === 'ACCEPTED') {
        notify(`You and ${username} are now friends.`, 'success');
        await load();
      } else setAsked((previous) => [...previous, id]);
    } catch (cause) {
      notify(errorMessage(cause, 'Could not send the request.'));
    } finally {
      setBusy(false);
    }
  }
  async function act(input: Record<string, unknown>, { keepOpen = false } = {}) {
    setBusy(true);
    setError('');
    try {
      await manageGuild(input);
      await load();
      onChanged();
      if (!keepOpen) setModal(null);
      setConfirm(null);
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) {
        notify(e.message);
        setConfirm(null);
        await load();
        onChanged();
        return;
      }
      setError(errorMessage(e, 'Couldn’t update the guild.'));
    } finally {
      setBusy(false);
    }
  }
  async function donate(copyId: string, wishlistId: string) {
    setBusy(true);
    setError('');
    try {
      const gift = await giftWishlistCard(copyId, wishlistId);
      notify(`You gifted ${gift.displayTitle}.`, 'success');
      await load();
    } catch (e) {
      // Said where the player is looking: the page's own error line may be off screen.
      notify(errorMessage(e, 'Couldn’t send that card.'));
      await load();
    } finally {
      setBusy(false);
    }
  }
  async function leave() {
    setBusy(true);
    setError('');
    try {
      leaving.current = true;
      await leaveGuild();
      setModal(null);
      onChanged();
    } catch (e) {
      leaving.current = false;
      setError(errorMessage(e, 'Couldn’t leave the guild.'));
    } finally {
      setBusy(false);
    }
  }
  const players = guild.playerCount ?? guild.memberCount;
  const mustTransfer = guild.role === 'LEADER' && players > 1;
  const lastPlayer = players <= 1 && !guild.isHouse;
  function selectTab(next: Tab) {
    setTab(next);
    window.history.replaceState(window.history.state, '', `/guilds?tab=${next}`);
  }
  const home = data?.home;
  // The requests this player can answer come first.
  const wishes = [...(home?.wishlist ?? [])].sort(
    (a, b) => Number(Boolean(b.copyId)) - Number(Boolean(a.copyId)),
  );
  const hasRequest = wishes.some((w) => w.userId === selfId);
  const inviteableFriends = home?.friends.filter((friend) => !friend.inGuild) ?? [];
  const wantedFriend = inviteSearch.trim().toLocaleLowerCase();
  const matchingFriends = inviteableFriends.filter((friend) =>
    friend.username.toLocaleLowerCase().includes(wantedFriend),
  );
  const inviteUrl = () => `${window.location.origin}/guilds?invite=${encodeURIComponent(guild.id)}`;
  async function shareInvite() {
    const url = inviteUrl();
    const outcome = await shareLink({
      title: guild.name,
      text: `Join my guild ${guild.name} on WikiDecks`,
      url,
    });
    if (outcome === 'copied') notify('Invite link copied. Send it to a friend.', 'success');
    if (outcome === 'failed') notify(`Could not copy it. Your invite link: ${url}`);
  }
  const score = data?.board.entries.find((e) => e.guildId === guild.id);
  const reset = data ? Math.max(0, new Date(data.board.weekEnd).getTime() - serverNow()) : 0;
  const mine = (kind: string) => home?.mine.find((m) => m.kind === kind)?._sum.points ?? 0;
  return (
    <div className="space-y-4">
      <header className="panel space-y-3 p-5 max-sm:p-4">
        <div className="flex flex-wrap items-center gap-3 max-sm:gap-2">
          <GuildEmblem name={guild.name} className="h-11 w-11 max-sm:h-9 max-sm:w-9" />
          <h2 className="min-w-0 flex-[1_1_9rem] text-xl font-bold text-ink [overflow-wrap:anywhere] max-sm:basis-[6.5rem] max-sm:text-lg max-sm:leading-tight">
            {/* A real space: a margin would indent the tag when it wraps to its own line. */}
            <span translate="no">{guild.name}</span>{' '}
            {guild.tag ? (
              <span className="whitespace-nowrap align-middle text-sm font-semibold text-ink-muted">
                [{guild.tag}]
              </span>
            ) : null}
          </h2>
          <button className="btn-primary" onClick={() => setModal('invite')}>
            <span>
              Invite <span className="max-sm:sr-only">friends</span>
            </span>
          </button>
          <GuildMenu
            canEdit={guild.role === 'LEADER'}
            onEdit={() => {
              setName(guild.name);
              setDescription(guild.description ?? '');
              setModal('edit');
            }}
            onReport={
              guild.role === 'LEADER' || guild.isHouse ? undefined : () => setModal('report')
            }
            onLeave={() => {
              setError('');
              setModal('leave');
            }}
          />
        </div>
        {/* Phones and low screens say this on the first tab only, or every tab starts half a screen down. */}
        {guild.description ? (
          <p
            className={cn(
              'text-sm text-ink-muted',
              tab !== 'home' && 'max-sm:hidden [@media(max-height:820px)]:hidden',
            )}
          >
            {guild.description}
          </p>
        ) : null}
        <p
          className={cn(
            'text-xs text-ink-muted',
            tab !== 'home' && 'max-sm:hidden [@media(max-height:820px)]:hidden',
          )}
        >
          {formatCount(guild.memberCount, 'member')} ·{' '}
          {guild.role === 'LEADER' ? 'Guild leader' : 'Guild member'}
        </p>
        {otherInvite ? (
          <p
            role="status"
            className="rounded-lg border border-blue-400/30 bg-blue-500/5 px-3 py-2 text-xs text-ink-body"
          >
            {`You opened an invite to ${otherInvite}. You can be in one guild at a time: leave ${guild.name} from the guild menu first, then open the link again.`}
          </p>
        ) : null}
        {guild.isHouse ? (
          <p
            className={cn(
              'flex flex-wrap items-center gap-2 rounded-lg border border-amber-400/30 bg-amber-400/5 px-3 py-2 text-xs text-amber-800 dark:text-amber-100',
              tab !== 'home' && 'max-sm:hidden [@media(max-height:820px)]:hidden',
            )}
          >
            <HouseBadge />
            <span>Its weekly chest pays out like any other.</span>
          </p>
        ) : null}
        <nav aria-label="Guild sections" className={SECTION_TABS}>
          {TABS.map((t) => (
            <button
              key={t}
              onClick={() => selectTab(t)}
              aria-current={tab === t ? 'page' : undefined}
              className={cn(sectionTab(tab === t), 'max-sm:text-[13px]')}
            >
              <span>
                {t.charAt(0).toUpperCase() + t.slice(1)}
                {t === 'members' ? (
                  <span className="ml-1.5 font-mono text-xs tabular-nums max-sm:hidden">
                    {guild.memberCount}
                  </span>
                ) : null}
              </span>
            </button>
          ))}
        </nav>
      </header>
      {error || loadError ? (
        <p role="alert" className="text-sm text-red-700 dark:text-red-300">
          {error || loadError}
        </p>
      ) : null}
      {!data ? (
        // Tall enough that the page below does not jump up and down.
        <div className="min-h-dvh">
          <div role="status" className="panel flex h-48 items-center justify-center">
            <Loader2 className="h-5 w-5 animate-spin text-ink-muted" aria-hidden />
            <span className="sr-only">Loading guild activity</span>
          </div>
        </div>
      ) : null}
      {tab === 'home' && data ? (
        <>
          {home?.chest ? <GuildChestPanel chest={home.chest} onOpened={() => void load()} /> : null}
          <section className="panel space-y-3 p-5" aria-label="This week">
            <div className="flex justify-between gap-3">
              <h3 className="font-semibold text-ink">
                This week{score?.score ? ` · ${formatNumber(score.score)} points` : ''}
              </h3>
              <span className="text-xs text-ink-muted">Resets in {formatTimeLeft(reset)}</span>
            </div>
            {score?.score ? (
              <table className="w-full text-left text-sm text-ink-body">
                <thead className="text-xs text-ink-muted">
                  <tr>
                    <th className="pb-2 font-medium">Activity</th>
                    <th className="pb-2 text-right font-medium">Guild</th>
                    <th className="pb-2 text-right font-medium">You</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-border border-t border-surface-border tabular-nums [&_td:not(:first-child)]:text-right [&_td]:py-2">
                  <tr>
                    <td>Battle wins</td>
                    <td>{formatNumber(score?.battlePoints ?? (score?.battles ?? 0) * 500)}</td>
                    <td>{formatNumber(mine('BATTLE'))}</td>
                  </tr>
                  <tr>
                    <td>Auction sales</td>
                    <td>{formatNumber(score?.auctions ?? 0)}</td>
                    <td>{formatNumber(mine('AUCTION'))}</td>
                  </tr>
                  <tr>
                    <td>Gifted cards</td>
                    <td>{formatNumber(score?.influence ?? 0)}</td>
                    <td>{formatNumber(mine('GIFT'))}</td>
                  </tr>
                </tbody>
              </table>
            ) : (
              <p className="text-sm text-ink-muted">
                Win battles, sell at auction or gift cards to score for your guild.
              </p>
            )}
            {score?.gifts || home?.lifetimeInfluence ? (
              <p className="text-xs text-ink-muted">
                {score?.gifts ?? 0} card{(score?.gifts ?? 0) === 1 ? '' : 's'} gifted this week ·{' '}
                {formatNumber(home?.lifetimeInfluence ?? 0)} lifetime points from gifts
              </p>
            ) : null}
            {home?.donors.length ? (
              <p className="text-xs text-ink-muted">
                Most points from gifts:{' '}
                {home.donors.map((d) => `${d.username} (${formatNumber(d.points)})`).join(', ')}
              </p>
            ) : null}
          </section>
          <section
            ref={requestsRef}
            className="panel scroll-mt-20 space-y-3 p-5"
            aria-label="Card requests"
          >
            <Suspense fallback={null}>
              <ShowRequests section={requestsRef} ready={Boolean(home)} />
            </Suspense>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-semibold text-ink">Card requests</h3>
              {/* One request at a time: a second one takes the place of the first. */}
              <button
                className={hasRequest ? 'btn-ghost' : 'btn-primary'}
                onClick={() => setModal('wishlist')}
              >
                {hasRequest ? 'Change request' : 'Request a card'}
              </button>
            </div>
            <p className="text-xs text-ink-muted">
              Each member can request one card at a time and receive up to one gift per day. A
              request closes once a guildmate gifts the card.
            </p>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {wishes.map((w) => (
                <article
                  key={w.id}
                  className={`min-w-0 space-y-3 break-words rounded-xl border p-3 ${w.copyId ? 'border-emerald-400 bg-emerald-400/5' : 'border-surface-border'}`}
                >
                  <div className="flex items-center gap-3">
                    <span
                      className="shrink-0 rounded-xl border-2"
                      style={{ borderColor: RARITY_COLORS[w.rarity].base }}
                    >
                      <UserAvatar
                        username={w.title}
                        avatarCard={w.picture.imageUrl ? w.picture : null}
                        size={64}
                        roundedClass="rounded-[10px]"
                        textClassName="text-xl"
                      />
                    </span>
                    <div className="min-w-0">
                      <Link
                        href={`/catalog?q=${encodeURIComponent(w.title)}`}
                        prefetch={false}
                        className="font-medium text-ink"
                      >
                        {w.title}
                      </Link>
                      <p className={cn('text-xs font-medium', RARITY_TEXT[w.rarity])}>
                        {RARITY_LABELS[w.rarity]}
                      </p>
                      <p className="text-xs text-ink-muted">
                        {w.userId === selfId ? 'Your request' : <>For {w.username}</>}
                      </p>
                    </div>
                  </div>
                  {w.userId === selfId ? (
                    <button
                      className="btn-ghost w-full"
                      disabled={busy}
                      onClick={() => void act({ action: 'clear-wishlist' })}
                    >
                      Remove request
                    </button>
                  ) : w.copyId ? (
                    <button
                      className="btn-primary w-full"
                      disabled={busy}
                      onClick={() => setGiftFor(w)}
                    >
                      Gift this card
                    </button>
                  ) : (
                    <p className="text-xs text-ink-muted">
                      {w.receivedToday
                        ? 'They already got a gift today. Try again tomorrow.'
                        : 'You have no spare copy to gift.'}
                    </p>
                  )}
                </article>
              ))}
            </div>
            {!home?.wishlist.length ? (
              <p className="text-sm text-ink-muted">No requests yet.</p>
            ) : null}
          </section>
          {home?.activity.length ? (
            <section className="panel space-y-3 p-5">
              <h3 className="font-semibold text-ink">Guild activity</h3>
              <ul className="space-y-3">
                {home.activity.map((a) => (
                  <li key={a.id} className="flex items-center gap-3 text-sm text-ink-muted">
                    <UserAvatar
                      username={a.author.username}
                      avatarCard={guild.roster.find((m) => m.userId === a.author.id)?.avatarCard}
                      size={32}
                    />
                    <div className="min-w-0 flex-1">
                      <p>
                        <strong translate="no" className="text-ink-body">
                          {a.author.username}
                        </strong>{' '}
                        {isRunByGame(a.author) ? <HouseBadge className="mr-1" /> : null}
                        {activityLine(a)}
                      </p>
                      <time className="block text-xs" dateTime={String(a.createdAt)}>
                        {timeAgo(a.createdAt)}
                      </time>
                    </div>
                    <span className="shrink-0 whitespace-nowrap font-medium tabular-nums text-ink-body">
                      +{formatNumber(a.amount)} {a.kind === 'CHEST' ? 'WikiCoins' : 'pts'}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </>
      ) : null}
      {tab === 'chat' ? chat : null}
      {tab === 'members' ? (
        <section className="panel space-y-4 p-5" aria-label="Guild members">
          {guild.roster.map((m) => (
            <div
              key={m.userId}
              className="flex items-center gap-2 border-b border-surface-border pb-3 last:border-0 last:pb-0"
            >
              <UserAvatar
                username={m.username}
                src={m.avatar}
                avatarCard={m.avatarCard}
                size={44}
                textClassName="text-base"
              />
              <div className="min-w-0 flex-1">
                <Link
                  prefetch={false}
                  href={`/profile?userId=${encodeURIComponent(m.userId)}`}
                  className="block truncate font-medium text-ink max-xl:-mt-2 max-xl:pt-2"
                >
                  <span translate="no">{m.username}</span>
                </Link>
                <p className="text-xs text-ink-muted">
                  {m.role === 'LEADER' ? 'Leader · ' : ''}Joined{' '}
                  {new Date(m.joinedAt).toLocaleDateString('en-US', { dateStyle: 'medium' })}
                </p>
                <p className="text-xs text-ink-muted">{memberStats(m)}</p>
              </div>
              {m.userId !== selfId ? (
                <>
                  {/* A game-run member reads no messages and can't lead. */}
                  {m.isBot ? (
                    <span className="text-xs text-ink-muted">Run by the game</span>
                  ) : (
                    <>
                      <Link
                        prefetch={false}
                        href={`/messages?with=${encodeURIComponent(m.userId)}`}
                        className="btn-ghost shrink-0 max-sm:px-2.5"
                      >
                        <MessageCircle className="h-4 w-4 sm:hidden" aria-hidden />
                        <span className="max-sm:sr-only">Message</span>
                      </Link>
                      {home?.friends.some((friend) => friend.id === m.userId) ? (
                        <span className="px-2 text-xs text-ink-muted max-sm:hidden">Friends</span>
                      ) : home ? (
                        <button
                          type="button"
                          className="btn-ghost shrink-0 max-sm:px-2.5"
                          disabled={busy || asked.includes(m.userId)}
                          onClick={() => void befriend(m.userId, m.username)}
                        >
                          {asked.includes(m.userId) ? (
                            <Check className="h-4 w-4 sm:hidden" aria-hidden />
                          ) : (
                            <UserPlus className="h-4 w-4 sm:hidden" aria-hidden />
                          )}
                          <span className="max-sm:sr-only">
                            {asked.includes(m.userId) ? 'Request sent' : 'Add friend'}
                          </span>
                        </button>
                      ) : null}
                    </>
                  )}
                  {guild.role === 'LEADER' ? (
                    <MemberMenu
                      username={m.username}
                      disabled={busy}
                      onTransfer={
                        m.isBot
                          ? undefined
                          : () =>
                              setConfirm({
                                action: 'transfer',
                                userId: m.userId,
                                username: m.username,
                              })
                      }
                      onRemove={() =>
                        setConfirm({ action: 'kick', userId: m.userId, username: m.username })
                      }
                    />
                  ) : null}
                </>
              ) : null}
            </div>
          ))}
        </section>
      ) : null}
      {tab === 'leaderboard' ? (
        <section className="panel space-y-3 p-5">
          <h3 className="font-semibold text-ink">Guild leaderboard this week</h3>
          {data?.board.entries.length ? (
            <ol aria-label="Guild leaderboard" className="-mx-2 divide-y divide-surface-border">
              {data.board.entries.map((e, index) => {
                const enough = e.playerCount >= WEEKLY_REWARD_MIN_PLAYERS;
                return (
                  <RankRow
                    key={e.guildId}
                    rank={index + 1}
                    medal={enough && earnsMedal(index + 1, e.score, 1)}
                    name={e.name}
                    detail={
                      enough
                        ? formatCount(e.playerCount, 'player')
                        : `Needs ${WEEKLY_REWARD_MIN_PLAYERS} players for the weekly reward`
                    }
                    score={formatNumber(e.score)}
                    isSelf={e.guildId === guild.id}
                    selfTag="Your guild"
                  />
                );
              })}
            </ol>
          ) : (
            <p className="text-sm text-ink-muted">No guild has scored yet this week.</p>
          )}
          <BoardRules summary="Scores reset every Monday at 00:00 UTC.">
            <ul className="list-disc space-y-1 pl-5">
              <li>Battle win: 500 points, or 100 against a player run by the game.</li>
              <li>
                Auction sale: 1 point for each WikiCoin, up to twice the card&apos;s usual price and{' '}
                {formatNumber(SALE_POINTS_DAILY_LIMIT)} points a day. One sale a week to the same
                player counts.
              </li>
              <li>
                Gifted card: Common 100, Uncommon 200, Rare 300, Super Rare 500, Ultra Rare 1,000,
                Legendary 2,000. No points if the player already has the card.
              </li>
              <li>
                Each week the top three guilds with at least 3 players pay 100, 50 or 25 WikiCoins
                to every player who scored for them, even if they have left since.
              </li>
            </ul>
          </BoardRules>
        </section>
      ) : null}
      {modal === 'edit' ? (
        <ModalShell title="Edit guild" onClose={() => setModal(null)}>
          {error ? (
            <p role="alert" className="text-sm text-red-700 dark:text-red-300">
              {error}
            </p>
          ) : null}
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              void act({ action: 'edit', name, description });
            }}
          >
            <label className="block text-sm text-ink-secondary">
              Name
              <input
                className={CONTROL}
                value={name}
                onChange={(e) => setName(e.target.value)}
                minLength={3}
                maxLength={30}
                required
              />
            </label>
            <label className="block text-sm text-ink-secondary">
              Description
              <textarea
                className={CONTROL}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                maxLength={200}
              />
            </label>
            <button className="btn-primary" disabled={busy}>
              Save
            </button>
          </form>
        </ModalShell>
      ) : null}
      {giftFor?.copyId ? (
        <ConfirmDialog
          title={`Gift ${giftFor.title} to ${giftFor.username}?`}
          confirmLabel="Gift"
          onCancel={() => setGiftFor(null)}
          onConfirm={() => {
            const { copyId, id } = giftFor;
            setGiftFor(null);
            if (copyId) void donate(copyId, id);
          }}
        />
      ) : null}
      {modal === 'report' ? (
        <ReportDialog
          title={`Report ${guild.name}`}
          target={{ context: 'guild', guildId: guild.id }}
          onClose={() => setModal(null)}
        />
      ) : null}
      {modal === 'leave' ? (
        <ModalShell title="Leave this guild?" onClose={() => setModal(null)}>
          <div className="space-y-3 text-sm text-ink-secondary">
            {mustTransfer ? (
              <p>
                You lead {guild.name}. Make another player the guild leader from the Members tab
                first, then you can leave.
              </p>
            ) : (
              <>
                <p>If you leave {guild.name}:</p>
                <ul className="list-disc space-y-1 pl-5">
                  {lastPlayer ? (
                    <li>
                      You are its last player, so the guild, its chat and its card requests are
                      deleted for good.
                    </li>
                  ) : (
                    <>
                      <li>You lose access to the guild chat, chest and card requests.</li>
                      <li>Your card request is removed.</li>
                    </>
                  )}
                  {lastPlayer ? null : (
                    <li>
                      What you do from now on no longer scores for this guild. Points you already
                      scored this week stay with it
                      {guild.isHouse
                        ? '.'
                        : ', and if it finishes in the top three you still get this week’s reward.'}
                    </li>
                  )}
                  <li>You keep all your cards and WikiCoins.</li>
                </ul>
              </>
            )}
            {error ? (
              <p role="alert" className="text-red-700 dark:text-red-300">
                {error}
              </p>
            ) : null}
            <div className="flex flex-wrap justify-end gap-2 pt-1">
              <button className="btn-ghost" onClick={() => setModal(null)}>
                {mustTransfer ? 'Not now' : 'Stay in the guild'}
              </button>
              {mustTransfer ? (
                <button
                  className="btn-primary"
                  onClick={() => {
                    setModal(null);
                    selectTab('members');
                  }}
                >
                  Go to Members
                </button>
              ) : (
                <button className="btn-danger" disabled={busy} onClick={() => void leave()}>
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                  {lastPlayer ? 'Leave and delete the guild' : 'Leave the guild'}
                </button>
              )}
            </div>
          </div>
        </ModalShell>
      ) : null}
      {confirm ? (
        <ModalShell
          title={
            confirm.action === 'transfer' ? 'Transfer leadership?' : `Remove ${confirm.username}?`
          }
          onClose={() => setConfirm(null)}
        >
          <div className="space-y-4 text-sm text-ink-body">
            <p>
              {confirm.action === 'transfer'
                ? `${confirm.username} becomes the leader of ${guild.name}, and you become a member. Only the new leader can give it back.`
                : `Points ${confirm.username} scored this week stay with the guild.`}
            </p>
            {error ? (
              <p role="alert" className="text-red-700 dark:text-red-300">
                {error}
              </p>
            ) : null}
            <div className="flex justify-end gap-2">
              <button className="btn-ghost" disabled={busy} onClick={() => setConfirm(null)}>
                Cancel
              </button>
              <button
                className={confirm.action === 'kick' ? 'btn-danger' : 'btn-primary'}
                disabled={busy}
                onClick={() => void act({ action: confirm.action, userId: confirm.userId })}
              >
                {confirm.action === 'transfer' ? 'Make leader' : 'Remove'}
              </button>
            </div>
          </div>
        </ModalShell>
      ) : null}
      {modal === 'invite' ? (
        <ModalShell title="Invite friends" onClose={() => setModal(null)}>
          {error ? (
            <p role="alert" className="text-sm text-red-700 dark:text-red-300">
              {error}
            </p>
          ) : null}
          <div className="space-y-3">
            <div className="flex gap-2">
              <button className="btn-primary" onClick={() => void shareInvite()}>
                <Share2 className="h-4 w-4" aria-hidden />
                Share invite link
              </button>
              <button
                type="button"
                className="btn-ghost"
                onClick={() => setScanning(true)}
                aria-label="Show the QR code"
                title="Show the QR code"
              >
                <QrCode className="h-4 w-4" aria-hidden />
              </button>
            </div>
            {inviteableFriends.length > INVITES_WITHOUT_SEARCH ? (
              <input
                type="search"
                value={inviteSearch}
                onChange={(event) => setInviteSearch(event.target.value)}
                placeholder="Search your friends…"
                aria-label="Search your friends"
                className="w-full rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 text-sm text-ink-body placeholder:text-ink-muted focus:border-blue-500 focus:outline-none"
              />
            ) : null}
            {inviteableFriends.length > 0 && matchingFriends.length === 0 ? (
              <p className="py-2 text-center text-xs text-ink-muted">
                No friend matches that name.
              </p>
            ) : null}
            {matchingFriends.slice(0, INVITES_SHOWN).map((f) => (
              <div key={f.id} className="flex items-center justify-between text-sm text-ink">
                <span translate="no">{f.username}</span>
                {f.invited ? (
                  <span className="inline-flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-300">
                    <Check className="h-3.5 w-3.5" aria-hidden />
                    Invited
                  </span>
                ) : (
                  <button
                    className="btn-ghost"
                    disabled={busy}
                    onClick={() => void act({ action: 'invite', userId: f.id }, { keepOpen: true })}
                  >
                    Invite
                  </button>
                )}
              </div>
            ))}
            {matchingFriends.length > INVITES_SHOWN ? (
              <p className="text-xs text-ink-muted">
                {formatNumber(matchingFriends.length - INVITES_SHOWN)} more. Search by name to find
                them.
              </p>
            ) : null}
            {!inviteableFriends.length ? (
              <p className="text-sm text-ink-muted">
                {home?.friends.length
                  ? 'All your friends are already in a guild.'
                  : 'You have no friends to invite yet.'}{' '}
                <Link href="/friends" className="text-blue-700 dark:text-blue-300">
                  Add friends
                </Link>
              </p>
            ) : null}
          </div>
        </ModalShell>
      ) : null}
      {modal === 'invite' && scanning ? (
        <QrWindow
          title="Scan to join"
          url={inviteUrl()}
          caption={<span translate="no">{guild.name}</span>}
          onClose={() => setScanning(false)}
        />
      ) : null}
      {modal === 'wishlist' ? (
        <GuildRequestPicker
          onClose={() => setModal(null)}
          onSaved={() => {
            setModal(null);
            void load();
          }}
        />
      ) : null}
    </div>
  );
}

/** What a choice of the request window's menu asks the catalog for. */
function requestOrder(sort: 'wished' | 'rarity' | 'name-asc' | 'best') {
  return sort === 'wished' ? ({ sort: 'rarity', wishlistOnly: true } as const) : { sort };
}

function GuildRequestPicker({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [search, setSearch] = useState('');
  const q = useDebouncedValue(search);
  const [rarity, setRarity] = useState<RarityTier | ''>('');
  // Opens on the cards they already wish for, and on the whole catalog when none of them fits.
  const [listSort, setListSort] = useState<'wished' | 'rarity' | 'name-asc'>('wished');
  const wishedChosen = useRef(false);
  const { sort, setSort, bestOption } = useSearchSort(q, listSort, setListSort);
  const [gridSize, setGridSize] = useCardGridSize();
  const [cards, setCards] = useState<PurchasedCard[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [totalCapped, setTotalCapped] = useState(false);
  const [selected, setSelected] = useState<PurchasedCard | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const catalogGeneration = useRef(0);
  useEffect(() => {
    const generation = ++catalogGeneration.current;
    let active = true;
    setLoading(true);
    setLoadingMore(false);
    setError('');
    setCards([]);
    void getCatalogue({
      q,
      rarity: rarity || null,
      ...requestOrder(sort),
      limit: 30,
      offset: 0,
      suggest: false,
    })
      .then((r) => {
        if (active && sort === 'wished' && !q && !r.cards.length && !wishedChosen.current) {
          // Still loading: the catalog is asked for next.
          active = false;
          setListSort('rarity');
        }
        if (active) {
          setCards(r.cards);
          setTotalCount(r.totalCount);
          setTotalCapped(Boolean(r.totalCountCapped));
        }
      })
      .catch((e) => {
        if (active) setError(errorMessage(e, 'Couldn’t search the catalog.'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      catalogGeneration.current = generation + 1;
    };
  }, [q, rarity, sort]);
  async function loadMore() {
    const generation = catalogGeneration.current;
    setLoadingMore(true);
    setError('');
    try {
      const next = await getCatalogue({
        q,
        rarity: rarity || null,
        ...requestOrder(sort),
        limit: 30,
        offset: cards.length,
      });
      if (generation !== catalogGeneration.current) return;
      setCards((previous) => withNextPage(previous, next.cards, (card) => card.id));
      setTotalCount(next.totalCount);
      setTotalCapped(Boolean(next.totalCountCapped));
    } catch (e) {
      if (generation === catalogGeneration.current) {
        setError(errorMessage(e, 'Couldn’t load more cards.'));
      }
    } finally {
      if (generation === catalogGeneration.current) setLoadingMore(false);
    }
  }
  async function confirmSelection() {
    if (!selected) return;
    setSaving(true);
    setError('');
    try {
      await setGuildWishlist(selected.id);
      onSaved();
    } catch (e) {
      setError(errorMessage(e, 'Couldn’t save your request.'));
    } finally {
      setSaving(false);
    }
  }
  return (
    <ModalShell
      title="Request a card"
      onClose={onClose}
      wide
      sheet="themed"
      className="h-[min(92dvh,900px)] max-h-[92dvh] max-w-[min(96vw,1280px)]"
    >
      <div className="border-y border-surface-border px-4 py-3 sm:px-5">
        <div className="flex flex-wrap items-center gap-2">
          <input
            className={`${CONTROL} min-w-0 flex-1 basis-64`}
            aria-label="Search cards to request"
            placeholder="Search the catalog…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <div className="max-sm:w-full sm:order-last sm:basis-full">
            <RarityFilters
              shortOnPhones
              selected={new Set(rarity ? [rarity] : [])}
              onToggle={(tier) => setRarity(rarity === tier ? '' : tier)}
              onClear={() => setRarity('')}
              label="Filter request catalog by rarity"
            />
          </div>
          <SelectMenu<typeof sort>
            label="Sort request catalog"
            value={sort}
            onChange={(next) => {
              wishedChosen.current = next === 'wished';
              setSort(next);
            }}
            icon={ArrowUpDown}
            className="min-w-36 max-sm:flex-1 sm:shrink-0"
            options={[
              ...bestOption,
              { value: 'wished', label: 'On my wishlist', shortLabel: 'Wishlist' },
              { value: 'rarity', label: 'Rarity' },
              { value: 'name-asc', label: 'Name: A–Z' },
            ]}
          />
          <CardGridSizeControl size={gridSize} onChange={setGridSize} />
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5">
        {error ? (
          <p role="alert" className="mb-3 text-sm text-red-700 dark:text-red-300">
            {error}
          </p>
        ) : null}
        {loading ? (
          <p
            role="status"
            className="flex items-center justify-center gap-2 py-12 text-sm text-ink-muted"
          >
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            Loading cards…
          </p>
        ) : cards.length > 0 ? (
          <>
            <ul className={cardGridClassName(gridSize)}>
              {cards.map((card) => {
                const isSelected = selected?.id === card.id;
                return (
                  <li key={card.id}>
                    <WikiCard
                      card={toDisplayCard(card)}
                      size={cardContentSize(gridSize)}
                      gridDensity={gridSize}
                      interactive={false}
                      onSelect={() => setSelected(card)}
                      selectLabel={`${isSelected ? 'Selected' : 'Select'} ${card.displayTitle}`}
                      className={
                        isSelected
                          ? 'ring-2 ring-emerald-500 ring-offset-2 ring-offset-[var(--panel-solid)] dark:ring-emerald-300'
                          : ''
                      }
                      action={
                        isSelected ? (
                          <span className="grid h-7 w-7 place-items-center rounded-full bg-emerald-400 text-slate-950 shadow">
                            <Check className="h-4 w-4" aria-hidden />
                          </span>
                        ) : null
                      }
                    />
                  </li>
                );
              })}
            </ul>
            {totalCapped || cards.length < totalCount ? (
              <div className="mt-4 text-center">
                <button
                  type="button"
                  className="btn-ghost"
                  disabled={loadingMore}
                  onClick={() => void loadMore()}
                >
                  {loadingMore
                    ? 'Loading…'
                    : totalCapped
                      ? 'Load more cards'
                      : `Load more cards (${totalCount - cards.length} remaining)`}
                </button>
              </div>
            ) : null}
          </>
        ) : (
          <p className="py-12 text-center text-sm text-ink-muted">
            {sort === 'wished' && !q && !rarity
              ? 'Your wishlist is empty.'
              : 'No cards match your search.'}
          </p>
        )}
      </div>

      <div className="flex shrink-0 items-center justify-between gap-3 border-t border-surface-border px-4 py-3 sm:px-5">
        {/* No room on a phone, where the marked card says it. */}
        <p className="min-w-0 truncate text-sm text-ink-muted max-sm:sr-only" aria-live="polite">
          {selected ? `Selected: ${selected.displayTitle}` : null}
        </p>
        <div className="ml-auto flex shrink-0 gap-2">
          <button type="button" className="btn-ghost" disabled={saving} onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn-primary"
            disabled={!selected || saving}
            onClick={() => void confirmSelection()}
          >
            {saving ? 'Saving…' : 'Confirm request'}
          </button>
        </div>
      </div>
    </ModalShell>
  );
}
