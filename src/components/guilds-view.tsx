'use client';

/**
 * components/guilds-view.tsx
 * ---------------------------------------------------------------------------
 * The guilds hub: browse + search public guilds, found one, or run the
 * member dashboard (roster, scores, chat, guild achievements).
 *
 * ## Data flow
 *
 * Fresh reads on mount and after every mutation - membership is the
 * authorisation for chat, so a cached "member" view after leaving would show
 * a room the player can no longer post in. Chat polls every few seconds;
 * there is no websocket, which is plenty for a low-traffic guild room.
 */

import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import dynamic from 'next/dynamic';
import { Loader2, LogIn, Plus, Search, Send, UserCheck, Users, X } from 'lucide-react';

import {
  answerLost,
  ApiError,
  createGuild,
  errorMessage,
  getGuildMessages,
  getMyGuild,
  joinGuild,
  listGuilds,
  postGuildMessage,
  type GuildChatMessage,
  type GuildRosterEntry,
  type GuildListEntry,
  type MyGuild,
} from '@/lib/api-client';
import { keepAnswer, lastAnswer } from '@/lib/last-answer';
import { formatClock, formatNumber } from '@/lib/format';
import { cn } from '@/lib/cn';
import { mergeChat, pageLeavesGap } from '@/lib/chat-pages';
import { useVisiblePolling } from '@/lib/use-visible-polling';

import { chatReadMs } from '@/lib/chat-pace';
import { serverNow } from '@/lib/server-clock';
import { namesInShort } from '@/lib/social';
import { isComposing } from '@/lib/typing';
import { useDebouncedValue } from '@/lib/use-debounced-value';

import { EmptyState } from './empty-state';
import { messageShows, messageText, MessageWords, ShowCardButton } from './chat-card';
import { ChatDay } from './chat-day';
import { FirstSteps } from './first-steps-list';
import { LoadError } from './load-error';
import { NewMessagesButton } from './new-messages-button';
import { ReportButton } from './report-dialog';
import { HouseBadge } from './house-badge';
import { GuildHubDashboard, GuildInvitations } from './guild-hub-view';
import { GuildEmblem } from './guild-emblem';
import { useToast } from './toast-provider';
import { UserAvatar } from './user-avatar';
import { useDialogControls } from './use-dialog-controls';
import { useStayAtEnd } from './use-stay-at-end';

const GuildWindow = dynamic(() => import('./guild-window').then((m) => m.GuildWindow), {
  loading: () => null,
});

const CHAT_POLL_MS = 5_000;

interface SeenGuilds {
  guild: MyGuild | null;
  directory: GuildListEntry[];
}

export function GuildsView() {
  const { data: session, status } = useSession();

  // As last seen while it is read again: a page the player comes back to does not start empty.
  const playerId = session?.user?.id;
  const [seen] = useState(() => lastAnswer<SeenGuilds>('guilds', playerId));
  const [myGuild, setMyGuild] = useState<MyGuild | null>(seen?.guild ?? null);
  const [directory, setDirectory] = useState<GuildListEntry[]>(seen?.directory ?? []);
  const [isLoading, setIsLoading] = useState(!seen);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search);
  const [showCreate, setShowCreate] = useState(false);
  const [returnUrl, setReturnUrl] = useState('/guilds');
  /** Here through a guild's invite link, which joining takes out of the address. */
  const [invited, setInvited] = useState(false);
  useEffect(() => {
    const { search } = window.location;
    setReturnUrl(`/guilds${search}`);
    setInvited(new URLSearchParams(search).has('invite'));
  }, []);

  const isSignedIn = Boolean(session?.user);
  const [loaded, setLoaded] = useState(seen !== null);
  useEffect(() => {
    if (loaded && !debouncedSearch) {
      keepAnswer('guilds', playerId, { guild: myGuild, directory } satisfies SeenGuilds);
    }
  }, [loaded, debouncedSearch, myGuild, directory, playerId]);

  const requestId = useRef(0);
  const inGuild = useRef(Boolean(seen?.guild));
  const refresh = useCallback(async () => {
    const id = ++requestId.current;
    try {
      // A member never sees the list of guilds: ask for it only without a guild, or before knowing.
      const browsing = inGuild.current ? null : listGuilds(debouncedSearch);
      browsing?.catch(() => undefined);
      const mine = await getMyGuild();
      const browsed = mine.guild ? null : await (browsing ?? listGuilds(debouncedSearch));
      if (id !== requestId.current) return;
      inGuild.current = mine.guild !== null;
      setMyGuild(mine.guild);
      if (browsed) setDirectory(browsed.guilds);
      setLoaded(true);
      setError(null);
    } catch (cause) {
      if (id !== requestId.current) return;
      if (cause instanceof ApiError && cause.status === 401) {
        setMyGuild(null);
        return;
      }
      setError(errorMessage(cause, 'Could not load guilds.'));
    } finally {
      setIsLoading(false);
    }
  }, [debouncedSearch]);

  useVisiblePolling(refresh, 45_000, status === 'authenticated');

  if (status === 'loading') {
    return (
      <div className="panel flex h-48 items-center justify-center" aria-busy="true">
        <Loader2 className="h-5 w-5 animate-spin text-ink-muted" aria-hidden />
        <span className="sr-only">Checking your session</span>
      </div>
    );
  }

  if (!isSignedIn) {
    return (
      <div className="panel flex flex-col items-center gap-4 px-6 py-16 text-center">
        <Users className="h-10 w-10 text-ink-muted" aria-hidden />
        <div>
          <h2 className="text-lg font-semibold text-ink">Browse guilds</h2>
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          <Link
            href={`/login?callbackUrl=${encodeURIComponent(returnUrl)}`}
            className="btn-primary"
          >
            <LogIn className="h-4 w-4" aria-hidden />
            Sign in
          </Link>
          <Link
            href={`/register?callbackUrl=${encodeURIComponent(returnUrl)}`}
            className="btn-ghost"
          >
            Create an account
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* A new player's way to their own first pack. */}
      {invited ? <FirstSteps page="invite" /> : null}
      {error && loaded ? (
        <p
          role="alert"
          className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-700 dark:text-red-200"
        >
          {error}
        </p>
      ) : null}

      {isLoading && !myGuild && directory.length === 0 ? (
        <div className="panel flex h-48 items-center justify-center" aria-busy="true">
          <Loader2 className="h-5 w-5 animate-spin text-ink-muted" aria-hidden />
          <span className="sr-only">Loading guilds</span>
        </div>
      ) : error && !loaded ? (
        <LoadError message={error} onRetry={refresh} />
      ) : myGuild ? (
        <GuildHubDashboard
          guild={myGuild}
          onChanged={refresh}
          chat={<GuildChat guildId={myGuild.id} roster={myGuild.roster} onRemoved={refresh} />}
        />
      ) : (
        <>
          <GuildInvitations onChanged={refresh} />
          <GuildBrowser
            directory={directory}
            search={search}
            onSearch={setSearch}
            onCreate={() => setShowCreate(true)}
            onJoined={() => {
              setIsLoading(true);
              void refresh();
            }}
          />
        </>
      )}

      {showCreate ? (
        <CreateGuildModal
          onClose={() => setShowCreate(false)}
          onCreated={() => {
            setShowCreate(false);
            setIsLoading(true);
            void refresh();
          }}
        />
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Browser (guildless players)
// ---------------------------------------------------------------------------

function GuildBrowser({
  directory,
  search,
  onSearch,
  onCreate,
  onJoined,
}: {
  directory: GuildListEntry[];
  search: string;
  onSearch: (value: string) => void;
  onCreate: () => void;
  onJoined: () => void;
}) {
  const [joiningId, setJoiningId] = useState<string | null>(null);
  const [opened, setOpened] = useState<GuildListEntry | null>(null);
  const [joinError, setJoinError] = useState<string | null>(null);
  const { notify } = useToast();

  async function join(guildId: string) {
    setJoiningId(guildId);
    setJoinError(null);
    try {
      await joinGuild(guildId);
      notify('You joined the guild.', 'success');
      onJoined();
    } catch (cause) {
      const message = errorMessage(cause, 'Couldn’t join the guild.');
      setJoinError(message);
      notify(message);
    } finally {
      setJoiningId(null);
    }
  }

  const joinButton = (guild: GuildListEntry) => (
    <button
      type="button"
      onClick={() => void join(guild.id)}
      disabled={joiningId !== null || guild.memberCount >= guild.maxMembers}
      className={cn(
        'w-full',
        guild.memberCount >= guild.maxMembers ? 'btn-ghost opacity-60' : 'btn-primary',
      )}
    >
      {joiningId === guild.id ? (
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
      ) : (
        <Users className="h-4 w-4" aria-hidden />
      )}
      {joiningId === guild.id
        ? 'Joining…'
        : guild.memberCount >= guild.maxMembers
          ? 'Guild full'
          : 'Join guild'}
    </button>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative min-w-0 flex-1">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
            aria-hidden
          />
          <input
            type="search"
            value={search}
            onChange={(event) => onSearch(event.target.value)}
            placeholder="Search guilds…"
            aria-label="Search guilds"
            className="w-full rounded-lg border border-surface-border bg-surface-sunken py-3 pl-9 pr-4 text-sm text-ink-body placeholder:text-ink-muted focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
          />
        </div>
        <button type="button" onClick={onCreate} className="btn-primary w-full shrink-0 sm:w-auto">
          <Plus className="h-4 w-4" aria-hidden />
          Create a guild
        </button>
      </div>

      {joinError ? (
        <p
          role="alert"
          className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-700 dark:text-red-200"
        >
          {joinError}
        </p>
      ) : null}

      {directory.length > 0 ? (
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {directory.map((guild) => (
            <li key={guild.id} className="panel flex flex-col gap-3 p-4">
              <div className="flex items-start gap-3">
                <GuildBadge name={guild.name} iconUrl={guild.iconUrl} />
                <div className="min-w-0 flex-1">
                  <h2 translate="no" className="text-base font-semibold text-ink">
                    <button
                      type="button"
                      onClick={() => setOpened(guild)}
                      className="tap-area relative block max-w-full truncate hover:underline"
                    >
                      {guild.name}
                    </button>
                  </h2>
                  {guild.isHouse ? (
                    <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-ink-muted">
                      <HouseBadge />
                      <span>Starter guild · not ranked</span>
                    </p>
                  ) : (
                    <p className="truncate text-xs text-ink-muted">
                      Led by <span className="text-ink-secondary">{guild.leader}</span>
                    </p>
                  )}
                </div>
                {guild.isHouse ? null : (
                  <ReportButton
                    title={`Report ${guild.name}`}
                    target={{ context: 'guild', guildId: guild.id }}
                    className={REPORT_ICON}
                    iconOnly
                  />
                )}
              </div>
              {guild.friends?.length ? (
                <p className="flex items-center gap-1.5 text-sm font-medium text-ink-accent">
                  <UserCheck className="h-4 w-4 shrink-0" aria-hidden />
                  <span className="min-w-0 truncate">
                    With your {guild.friends.length === 1 ? 'friend' : 'friends'}{' '}
                    <span translate="no">{namesInShort(guild.friends)}</span>
                  </span>
                </p>
              ) : null}
              {guild.description ? (
                <p className="line-clamp-2 text-sm text-ink-muted">{guild.description}</p>
              ) : null}
              <dl className="mt-auto flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-muted">
                <div>
                  <dt className="sr-only">Members</dt>
                  <dd>
                    {/* The same window as the name: on a phone a colour says it can be pressed. */}
                    <button
                      type="button"
                      onClick={() => setOpened(guild)}
                      className="tap-area relative text-ink-accent hover:underline"
                    >
                      <MemberCount guild={guild} />
                    </button>
                  </dd>
                </div>
                <div>
                  <dt className="sr-only">Cards</dt>
                  <dd>
                    <span className="font-semibold tabular-nums text-ink-body">
                      {formatNumber(guild.cardCount)}
                    </span>{' '}
                    cards
                  </dd>
                </div>
                <div>
                  <dt className="sr-only">Weekly score</dt>
                  <dd className="font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                    {formatNumber(guild.score)} pts / week
                  </dd>
                </div>
              </dl>
              {joinButton(guild)}
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState
          icon={<Users className="h-9 w-9 text-ink-muted" aria-hidden />}
          title={search ? 'No guilds found' : 'No guilds to join yet'}
          description={
            search
              ? 'Try a different search, or start a guild.'
              : 'Start a guild and invite your friends.'
          }
          action={
            <button type="button" onClick={onCreate} className="btn-primary mt-1">
              <Plus className="h-4 w-4" aria-hidden />
              Create a guild
            </button>
          }
        />
      )}
      {opened ? (
        <GuildWindow
          id={opened.id}
          name={opened.name}
          onClose={() => setOpened(null)}
          action={joinButton(opened)}
        />
      ) : null}
    </div>
  );
}

/**
 * Players first: seats held by players run by the game are counted as bots,
 * so a guild with no players in it never reads as a busy one.
 */
function MemberCount({ guild }: { guild: GuildListEntry }) {
  const players = guild.playerCount ?? guild.memberCount;
  const runByGame = guild.memberCount - players;
  // "0 players + 4 run by the game" read like a riddle: a guild of bots only
  // says so in three words.
  if (players === 0 && runByGame > 0) {
    return (
      <>
        <span className="font-semibold tabular-nums">{formatNumber(runByGame)}</span> bot{' '}
        {runByGame === 1 ? 'member' : 'members'}
      </>
    );
  }
  return (
    <>
      <span className="font-semibold tabular-nums">{formatNumber(players)}</span>{' '}
      {players === 1 ? 'player' : 'players'}
      {runByGame > 0 ? ` + ${formatNumber(runByGame)} ${runByGame === 1 ? 'bot' : 'bots'}` : ''}
    </>
  );
}

function GuildBadge({ name, iconUrl }: { name: string; iconUrl: string | null }) {
  if (iconUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- guild-supplied remote URL
      <img
        src={iconUrl}
        alt=""
        width={40}
        height={40}
        className="h-10 w-10 shrink-0 rounded-xl object-cover ring-1 ring-surface-border"
      />
    );
  }
  return <GuildEmblem name={name} />;
}

function CreateGuildModal({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const panel = useRef<HTMLDivElement>(null);
  useDialogControls(panel, onClose);
  const [name, setName] = useState('');
  const [tag, setTag] = useState('');
  const [description, setDescription] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const { notify } = useToast();

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setIsSubmitting(true);
    setFeedback(null);
    try {
      await createGuild({
        name: name.trim(),
        tag: tag.trim(),
        ...(description.trim() ? { description: description.trim() } : {}),
      });
      notify('Your guild is ready. Invite your friends to join.', 'success');
      onCreated();
    } catch (cause) {
      // Created after all, by this try or by one whose answer was lost: the page shows it.
      if (
        answerLost(cause) ||
        (cause instanceof ApiError && cause.body?.code === 'ALREADY_IN_GUILD')
      ) {
        notify(errorMessage(cause, 'Couldn’t create the guild.'));
        onCreated();
        return;
      }
      const message = errorMessage(cause, 'Couldn’t create the guild.');
      setFeedback(message);
      notify(message);
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      onClick={onClose}
      role="presentation"
    >
      <div
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="Create a guild"
        className="panel w-full max-w-md space-y-4 p-5"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-ink">Create a guild</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-ink-muted transition-colors hover:bg-surface-raised hover:text-ink-body"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>
        <form onSubmit={submit} className="space-y-3">
          <div>
            <label
              htmlFor="guild-name"
              className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-ink-muted"
            >
              Guild name (3-30 characters)
            </label>
            <input
              id="guild-name"
              type="text"
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={30}
              placeholder="Lore Keepers"
              className="w-full rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 text-sm text-ink-body placeholder:text-ink-muted focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
            />
          </div>
          <div>
            <label
              htmlFor="guild-tag"
              className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-ink-muted"
            >
              Guild tag (optional, 3-4 letters or digits)
            </label>
            <input
              id="guild-tag"
              type="text"
              value={tag}
              onChange={(event) => setTag(event.target.value.toUpperCase())}
              maxLength={4}
              placeholder="LORE"
              className="w-full rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 text-sm uppercase text-ink-body placeholder:normal-case placeholder:text-ink-muted focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
            />
          </div>
          <div>
            <label
              htmlFor="guild-description"
              className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-ink-muted"
            >
              Description (optional, 200 characters)
            </label>
            <textarea
              id="guild-description"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              maxLength={200}
              rows={3}
              placeholder="Tell players what your guild is about."
              className="w-full resize-none rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 text-sm text-ink-body placeholder:text-ink-muted focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
            />
          </div>
          {feedback ? (
            <p
              role="alert"
              className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-200"
            >
              {feedback}
            </p>
          ) : null}
          <button type="submit" disabled={isSubmitting} className="btn-primary w-full">
            {isSubmitting ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <Plus className="h-4 w-4" aria-hidden />
            )}
            {isSubmitting ? 'Creating…' : 'Create guild'}
          </button>
        </form>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Dashboard (members)
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Chat room
// ---------------------------------------------------------------------------

/** Messages per read (`getGuildMessages`): a full page may hide earlier ones. */
const CHAT_PAGE = 50;

/** Quiet beside what it is about, but always there: a phone has no hover. */
const REPORT_ICON = 'tap-area relative shrink-0 rounded p-1 text-ink-muted hover:text-ink';

function photoOf(author: GuildChatMessage['author'], roster: readonly GuildRosterEntry[]) {
  const member = roster.find((entry) => entry.userId === author.id);
  return { username: author.username, src: member?.avatar, avatarCard: member?.avatarCard };
}

/** Memoized: typing a message must not draw hundreds of loaded ones again. */
const GuildMessages = memo(function GuildMessages({
  messages,
  roster,
  myId,
}: {
  messages: GuildChatMessage[];
  roster: readonly GuildRosterEntry[];
  /** Nobody reports themselves. */
  myId: string | undefined;
}) {
  return messages.map((message, index) => (
    <div key={message.id} className="text-sm">
      <ChatDay value={message.createdAt} previous={messages[index - 1]?.createdAt} />
      <div className="flex items-start gap-2.5">
        <UserAvatar {...photoOf(message.author, roster)} size={32} className="mt-0.5" />
        <div className="min-w-0 flex-1">
          <span translate="no" className="font-medium text-blue-700 dark:text-blue-300">
            {message.author.username}
          </span>{' '}
          {message.author.runByGame ? <HouseBadge className="mr-1" /> : null}
          <span className="whitespace-nowrap text-[11px] tabular-nums text-ink-muted">
            {formatClock(message.createdAt)}
          </span>
          {messageText(message) ? (
            <p className="whitespace-pre-wrap break-words text-ink-body">
              <MessageWords message={message} />
            </p>
          ) : null}
          {messageShows(message) ? <div className="mt-1">{messageShows(message)}</div> : null}
        </div>
        {message.author.runByGame || !myId || message.author.id === myId ? null : (
          <ReportButton
            title={`Report the message from ${message.author.username}`}
            target={{ context: 'guild_message', messageId: message.id }}
            quote={[messageText(message), message.card?.displayTitle].filter(Boolean).join(' ')}
            className={REPORT_ICON}
            iconOnly
          />
        )}
      </div>
    </div>
  ));
});

function GuildChat({
  guildId,
  roster,
  onRemoved,
}: {
  guildId: string;
  /** Where the photos come from: the chat itself reloads too often to carry them. */
  roster: readonly GuildRosterEntry[];
  /** The player is no longer a member: the page has to move on. */
  onRemoved: () => void;
}) {
  const myId = useSession().data?.user?.id;
  const [messages, setMessages] = useState<GuildChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const { notify } = useToast();
  const [opened, setOpened] = useState<'loading' | 'failed' | 'yes'>('loading');
  const [hasEarlier, setHasEarlier] = useState(false);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const openedRef = useRef(false);
  const logRef = useRef<HTMLDivElement>(null);
  const lastPage = useRef<GuildChatMessage[]>([]);

  /** Polls read the latest page only: keep the earlier ones already loaded. */
  const showLatest = useCallback((page: GuildChatMessage[]) => {
    // Unless a whole page came in between: then start again from the latest.
    const gap = pageLeavesGap(lastPage.current, page, CHAT_PAGE);
    lastPage.current = page;
    setMessages((current) => (gap ? page : mergeChat(current, page)));
    if (gap) setHasEarlier(true);
  }, []);

  const removedRef = useRef(false);
  const [readMs, setReadMs] = useState(CHAT_POLL_MS);
  const load = useCallback(async () => {
    try {
      const result = await getGuildMessages(guildId);
      showLatest(result.messages);
      setReadMs(chatReadMs(CHAT_POLL_MS, result.messages.at(-1)?.createdAt, serverNow()));
      if (!openedRef.current) {
        openedRef.current = true;
        setOpened('yes');
      }
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 403) {
        if (!removedRef.current) notify('You are no longer in this guild.');
        removedRef.current = true;
        onRemoved();
        return;
      }
      setOpened((now) => (now === 'yes' ? now : 'failed'));
      // A failed poll keeps the last messages on screen; the next tick
      // retries. Chat must degrade to stale, never to empty.
    }
  }, [guildId, showLatest, notify, onRemoved]);

  useVisiblePolling(load, readMs);

  async function loadEarlier() {
    const first = messages[0];
    if (!first || loadingEarlier) return;
    setLoadingEarlier(true);
    try {
      const earlier = await getGuildMessages(guildId, first.createdAt);
      const log = logRef.current;
      const fromBottom = log ? log.scrollHeight - log.scrollTop : 0;
      flushSync(() => setMessages((current) => mergeChat(earlier.messages, current)));
      // Stay on the message the player was reading.
      if (log) log.scrollTop = log.scrollHeight - fromBottom;
      setHasEarlier(earlier.messages.length >= CHAT_PAGE);
    } catch (cause) {
      notify(errorMessage(cause, 'Could not load earlier messages.'));
    } finally {
      setLoadingEarlier(false);
    }
  }

  // Follow new messages, but not while the player reads older ones.
  // Scroll the message box only: scrollIntoView would also move the whole
  // page to the chat on every new message, even while reading the hub.
  const atEndRef = useRef(true);
  const lastIdRef = useRef<string | undefined>(undefined);
  const [unseen, setUnseen] = useState(false);
  useEffect(() => {
    const log = logRef.current;
    if (!log) return;
    const last = messages.at(-1)?.id;
    if (atEndRef.current) {
      log.scrollTop = log.scrollHeight;
      setUnseen(false);
    } else if (last !== lastIdRef.current) setUnseen(true);
    lastIdRef.current = last;
  }, [messages]);
  useStayAtEnd(logRef, atEndRef, messages);

  function jumpToEnd() {
    const log = logRef.current;
    if (log) log.scrollTop = log.scrollHeight;
    setUnseen(false);
  }

  function onLogScroll(event: React.UIEvent<HTMLElement>) {
    const log = event.currentTarget;
    atEndRef.current = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
    if (atEndRef.current) setUnseen(false);
  }

  function send(event: React.FormEvent) {
    event.preventDefault();
    void post(draft.trim());
  }

  async function post(content: string) {
    if (!content || isSending) return;
    setIsSending(true);
    setFeedback(null);
    try {
      const result = await postGuildMessage(guildId, content);
      // The next message may already be half typed.
      setDraft((now) => (now.trim() === content ? '' : now));
      // An answer may come soon.
      setReadMs(CHAT_POLL_MS);
      // Append locally for instant feedback, then reconcile on next poll.
      atEndRef.current = true;
      setMessages((current) =>
        current.some((m) => m.id === result.message.id) ? current : [...current, result.message],
      );
    } catch (cause) {
      // No answer: the message may have arrived. Show it if it did, so it is not sent twice.
      if (answerLost(cause)) {
        const chat = await getGuildMessages(guildId).catch(() => null);
        if (chat) {
          showLatest(chat.messages);
          const known = new Set(messages.map((message) => message.id));
          const arrived = chat.messages.some(
            (message) =>
              message.author.id === myId && message.content === content && !known.has(message.id),
          );
          if (arrived) {
            setDraft((now) => (now.trim() === content ? '' : now));
            return;
          }
        }
      }
      const message = errorMessage(cause, 'Could not send the message.');
      setFeedback(message);
      notify(message);
    } finally {
      setIsSending(false);
    }
  }

  return (
    <section className="panel flex flex-col p-4" aria-label="Guild chat">
      <h3 className="mb-3 text-sm font-semibold text-ink">Chat</h3>
      <div className="relative -mx-4 mb-3">
        {unseen ? <NewMessagesButton onClick={jumpToEnd} /> : null}
        <div
          ref={logRef}
          onScroll={onLogScroll}
          className="flex max-h-[clamp(12rem,calc(100dvh-32rem),32rem)] min-h-48 flex-col gap-2 overflow-y-auto border-y border-surface-border px-4 py-3 [&>:first-child]:mt-auto"
          role="log"
          tabIndex={0}
          aria-live="polite"
          aria-label="Recent messages"
        >
          {hasEarlier ? (
            <button
              type="button"
              onClick={() => void loadEarlier()}
              disabled={loadingEarlier}
              className="btn-ghost shrink-0 self-center text-xs"
            >
              Load earlier
            </button>
          ) : null}
          {messages.length > 0 ? (
            <GuildMessages messages={messages} roster={roster} myId={myId} />
          ) : (
            <p className="mb-auto py-6 text-center text-xs text-ink-muted">
              {opened === 'yes'
                ? 'Be the first to say hello.'
                : opened === 'failed'
                  ? 'Could not load the messages. Trying again…'
                  : 'Loading…'}
            </p>
          )}
        </div>
      </div>

      {feedback ? (
        <p
          role="alert"
          className="mb-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-200"
        >
          {feedback}
        </p>
      ) : null}

      <form onSubmit={send} className="flex gap-2">
        <ShowCardButton
          disabled={isSending}
          onShow={(content) => void post(content)}
          className="self-end"
        />
        <textarea
          rows={1}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !isComposing(event)) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          maxLength={1000}
          placeholder="Write a message…"
          aria-label="Message to your guild"
          // One line like in Messages, growing with a longer text.
          className="max-h-32 min-w-0 flex-1 resize-none rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 text-sm text-ink-body [field-sizing:content] placeholder:text-ink-muted focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
        />
        <button
          type="submit"
          disabled={isSending || !draft.trim()}
          className="btn-primary self-end"
          aria-label="Send message"
        >
          {isSending ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          ) : (
            <Send className="h-4 w-4" aria-hidden />
          )}
        </button>
      </form>
    </section>
  );
}
