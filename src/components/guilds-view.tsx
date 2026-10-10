'use client';

/**
 * components/guilds-view.tsx
 * ---------------------------------------------------------------------------
 * The guilds hub: browse + search public guilds, found one, or run the
 * member dashboard (roster, scores, chat, achievements).
 *
 * ## Data flow
 *
 * Fresh reads on mount and after every mutation - membership is the
 * authorisation for chat, so a cached "member" view after leaving would show
 * a room the player can no longer post in. Chat polls every few seconds;
 * there is no websocket, which is plenty for a low-traffic guild room.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import {
  Award,
  ArrowLeftRight,
  Crown,
  Loader2,
  LogIn,
  LogOut,
  Plus,
  Search,
  Send,
  Shield,
  Users,
  X,
} from 'lucide-react';

import {
  ApiError,
  createGuild,
  errorMessage,
  getAchievementProgress,
  getGuildMessages,
  getMyGuild,
  joinGuild,
  leaveGuild,
  listGuilds,
  postGuildMessage,
  type AchievementEntry,
  type GuildChatMessage,
  type GuildListEntry,
  type MyGuild,
} from '@/lib/api-client';
import { formatNumber } from '@/lib/format';
import { cn } from '@/lib/cn';

import { TradeProposalModal } from './trade-proposal-modal';
import { useToast } from './toast-provider';

const SEARCH_DEBOUNCE_MS = 300;
const CHAT_POLL_MS = 5_000;

export function GuildsView() {
  const { data: session, status } = useSession();

  const [myGuild, setMyGuild] = useState<MyGuild | null>(null);
  const [directory, setDirectory] = useState<GuildListEntry[]>([]);
  const [achievements, setAchievements] = useState<AchievementEntry[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [showCreate, setShowCreate] = useState(false);

  const isSignedIn = Boolean(session?.user);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [search]);

  const refresh = useCallback(async () => {
    setError(null);
    try {
      const [mine, browsed, unlocked] = await Promise.all([
        getMyGuild(),
        listGuilds(debouncedSearch),
        getAchievementProgress().catch(() => ({ entries: [] as AchievementEntry[] })),
      ]);
      setMyGuild(mine.guild);
      setDirectory(browsed.guilds);
      setAchievements(unlocked.entries);
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        setMyGuild(null);
        return;
      }
      setError(errorMessage(cause, 'Could not load guilds.'));
    } finally {
      setIsLoading(false);
    }
  }, [debouncedSearch]);

  useEffect(() => {
    setIsLoading(true);
    void refresh();
  }, [refresh]);

  if (status === 'loading') {
    return (
      <div className="panel flex h-48 items-center justify-center" aria-busy="true">
        <Loader2 className="h-5 w-5 animate-spin text-slate-500" aria-hidden />
        <span className="sr-only">Checking your session</span>
      </div>
    );
  }

  if (!isSignedIn) {
    return (
      <div className="panel flex flex-col items-center gap-4 px-6 py-16 text-center">
        <Users className="h-10 w-10 text-slate-600" aria-hidden />
        <div>
          <h2 className="text-lg font-semibold text-white">Sign in to join a guild</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-slate-400">
            Guild membership, chat and achievements live on your account.
          </p>
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          <Link href="/login?callbackUrl=/guilds" className="btn-primary">
            <LogIn className="h-4 w-4" aria-hidden />
            Sign in
          </Link>
          <Link href="/register" className="btn-ghost">
            Create an account
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-200"
        >
          {error}
        </p>
      ) : null}

      {isLoading && !myGuild && directory.length === 0 ? (
        <div className="panel flex h-48 items-center justify-center" aria-busy="true">
          <Loader2 className="h-5 w-5 animate-spin text-slate-500" aria-hidden />
          <span className="sr-only">Loading guilds</span>
        </div>
      ) : myGuild ? (
        <GuildDashboard
          guild={myGuild}
          achievements={achievements}
          onChanged={() => {
            setIsLoading(true);
            void refresh();
          }}
        />
      ) : (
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
  const [joinError, setJoinError] = useState<string | null>(null);
  const { notify } = useToast();

  async function join(guildId: string) {
    setJoiningId(guildId);
    setJoinError(null);
    try {
      await joinGuild(guildId);
      notify('Welcome to the guild.', 'success');
      onJoined();
    } catch (cause) {
      const message = errorMessage(cause, 'Could not join the guild.');
      setJoinError(message);
      notify(message);
    } finally {
      setJoiningId(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="panel flex flex-wrap items-center gap-3 p-4">
        <div className="relative min-w-[14rem] flex-1">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500"
            aria-hidden
          />
          <input
            type="search"
            value={search}
            onChange={(event) => onSearch(event.target.value)}
            placeholder="Search guilds…"
            aria-label="Search guilds"
            className="w-full rounded-lg border border-surface-border bg-surface-sunken py-2 pl-8 pr-3 text-sm text-slate-100 placeholder:text-slate-600 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
          />
        </div>
        <button type="button" onClick={onCreate} className="btn-primary ml-auto">
          <Plus className="h-4 w-4" aria-hidden />
          Found a guild
        </button>
      </div>

      {joinError ? (
        <p
          role="alert"
          className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-200"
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
                <div className="min-w-0">
                  <h2 className="truncate text-base font-semibold text-white">{guild.name}</h2>
                  <p className="truncate text-xs text-slate-500">
                    Led by <span className="text-slate-300">{guild.leader}</span>
                  </p>
                </div>
              </div>
              {guild.description ? (
                <p className="line-clamp-2 text-sm text-slate-400">{guild.description}</p>
              ) : null}
              <dl className="flex gap-4 text-xs text-slate-500">
                <div>
                  <dt className="sr-only">Members</dt>
                  <dd>
                    <span className="font-mono tabular-nums text-slate-200">
                      {formatNumber(guild.memberCount)}
                    </span>{' '}
                    members
                  </dd>
                </div>
                <div>
                  <dt className="sr-only">Cards</dt>
                  <dd>
                    <span className="font-mono tabular-nums text-slate-200">
                      {formatNumber(guild.cardCount)}
                    </span>{' '}
                    cards
                  </dd>
                </div>
                <div className="ml-auto">
                  <dt className="sr-only">Score</dt>
                  <dd className="font-mono tabular-nums text-amber-300">
                    {formatNumber(guild.score)}
                  </dd>
                </div>
              </dl>
              <button
                type="button"
                onClick={() => void join(guild.id)}
                disabled={joiningId !== null}
                className="btn-primary w-full"
              >
                {joiningId === guild.id ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                ) : (
                  <Users className="h-4 w-4" aria-hidden />
                )}
                {joiningId === guild.id ? 'Joining…' : 'Join guild'}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div className="panel flex flex-col items-center gap-3 px-6 py-16 text-center">
          <Users className="h-9 w-9 text-slate-600" aria-hidden />
          <h2 className="text-lg font-semibold text-white">
            {search ? 'No guilds match that search' : 'No guilds yet'}
          </h2>
          <p className="max-w-md text-sm text-slate-400">
            {search
              ? 'Try a different name - or found the guild yourself.'
              : 'Found the first guild and plant your flag at the top of the board.'}
          </p>
          <button type="button" onClick={onCreate} className="btn-primary mt-1">
            <Plus className="h-4 w-4" aria-hidden />
            Found a guild
          </button>
        </div>
      )}
    </div>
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
  return (
    <span
      aria-hidden
      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-blue-500 to-violet-600 text-lg font-bold uppercase text-white ring-1 ring-blue-500/40"
    >
      {name.charAt(0)}
    </span>
  );
}

function CreateGuildModal({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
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
      notify('Guild founded. You are its leader.', 'success');
      onCreated();
    } catch (cause) {
      const message = errorMessage(cause, 'Could not found the guild.');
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
        role="dialog"
        aria-modal="true"
        aria-label="Found a guild"
        className="panel w-full max-w-md space-y-4 p-5"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-white">Found a guild</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-surface-raised hover:text-slate-100"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>
        <form onSubmit={submit} className="space-y-3">
          <div>
            <label
              htmlFor="guild-name"
              className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-slate-400"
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
              className="w-full rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 text-sm text-slate-100 placeholder:text-slate-600 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
            />
          </div>
          <div>
            <label
              htmlFor="guild-tag"
              className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-slate-400"
            >
              Guild tag (3-4 letters or digits)
            </label>
            <input
              id="guild-tag"
              type="text"
              value={tag}
              onChange={(event) => setTag(event.target.value.toUpperCase())}
              maxLength={4}
              placeholder="LORE"
              className="w-full rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 text-sm uppercase text-slate-100 placeholder:normal-case placeholder:text-slate-600 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
            />
          </div>
          <div>
            <label
              htmlFor="guild-description"
              className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-slate-400"
            >
              Tagline (optional, 280 characters)
            </label>
            <textarea
              id="guild-description"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              maxLength={280}
              rows={3}
              placeholder="What does your guild stand for?"
              className="w-full resize-none rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 text-sm text-slate-100 placeholder:text-slate-600 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
            />
          </div>
          {feedback ? (
            <p
              role="alert"
              className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200"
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
            {isSubmitting ? 'Founding…' : 'Found guild'}
          </button>
        </form>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Dashboard (members)
// ---------------------------------------------------------------------------

function GuildDashboard({
  guild,
  achievements,
  onChanged,
}: {
  guild: MyGuild;
  achievements: AchievementEntry[];
  onChanged: () => void;
}) {
  const [isLeaving, setIsLeaving] = useState(false);
  const [leaveError, setLeaveError] = useState<string | null>(null);
  const [confirmingLeave, setConfirmingLeave] = useState(false);
  const [tradeTarget, setTradeTarget] = useState<{ id: string; username: string } | null>(null);
  const { notify } = useToast();
  const { data: session } = useSession();
  const selfId = session?.user?.id ?? null;

  async function leave() {
    setIsLeaving(true);
    setLeaveError(null);
    try {
      await leaveGuild();
      notify('You left the guild.', 'success');
      onChanged();
    } catch (cause) {
      const message = errorMessage(cause, 'Could not leave the guild.');
      setLeaveError(message);
      notify(message);
    } finally {
      setIsLeaving(false);
      setConfirmingLeave(false);
    }
  }

  const unlocked = achievements.filter((entry) => entry.unlocked);

  return (
    <div className="space-y-6">
      {/* ---------------------------------------------------------- Header */}
      <div className="panel flex flex-wrap items-center gap-4 p-4">
        <GuildBadge name={guild.name} iconUrl={guild.iconUrl} />
        <div className="min-w-0 flex-1">
          <h2 className="flex flex-wrap items-center gap-2 text-lg font-bold text-white">
            {guild.name}
            {guild.role === 'LEADER' ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-400/10 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-amber-300 ring-1 ring-inset ring-amber-400/30">
                <Crown className="h-3 w-3" aria-hidden />
                Leader
              </span>
            ) : null}
          </h2>
          {guild.description ? (
            <p className="mt-0.5 text-sm text-slate-400">{guild.description}</p>
          ) : null}
        </div>
        <dl className="flex gap-5 text-sm">
          <div className="text-center">
            <dt className="text-[11px] uppercase tracking-wider text-slate-500">Score</dt>
            <dd className="font-mono text-lg font-semibold tabular-nums text-amber-300">
              {formatNumber(guild.score)}
            </dd>
          </div>
          <div className="text-center">
            <dt className="text-[11px] uppercase tracking-wider text-slate-500">Members</dt>
            <dd className="font-mono text-lg font-semibold tabular-nums text-white">
              {formatNumber(guild.memberCount)}
            </dd>
          </div>
          <div className="text-center">
            <dt className="text-[11px] uppercase tracking-wider text-slate-500">Cards</dt>
            <dd className="font-mono text-lg font-semibold tabular-nums text-white">
              {formatNumber(guild.cardCount)}
            </dd>
          </div>
        </dl>
        {confirmingLeave ? (
          <div className="flex w-full flex-wrap items-center gap-2 rounded-lg bg-red-500/10 px-3 py-2 ring-1 ring-inset ring-red-500/30">
            <p className="flex-1 text-xs text-red-200">
              {guild.role === 'LEADER' && guild.memberCount > 1
                ? 'Command passes to the longest-standing member. Leave anyway?'
                : guild.memberCount === 1
                  ? 'You are the last member - leaving disbands the guild. Leave anyway?'
                  : 'Leave the guild?'}
            </p>
            <button
              type="button"
              onClick={() => void leave()}
              disabled={isLeaving}
              className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-500"
            >
              {isLeaving ? 'Leaving…' : 'Confirm'}
            </button>
            <button
              type="button"
              onClick={() => setConfirmingLeave(false)}
              className="btn-ghost text-xs"
            >
              Stay
            </button>
          </div>
        ) : (
          <button type="button" onClick={() => setConfirmingLeave(true)} className="btn-ghost">
            <LogOut className="h-4 w-4" aria-hidden />
            Leave guild
          </button>
        )}
      </div>

      {leaveError ? (
        <p
          role="alert"
          className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-200"
        >
          {leaveError}
        </p>
      ) : null}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* ---------------------------------------------------------- Roster */}
        <section className="panel space-y-3 p-4" aria-label="Member roster">
          <h3 className="inline-flex items-center gap-2 text-sm font-semibold text-white">
            <Shield className="h-4 w-4 text-blue-400" aria-hidden />
            Roster
          </h3>
          <ul className="divide-y divide-surface-border rounded-lg bg-surface-sunken ring-1 ring-surface-border">
            {guild.roster.map((member) => (
              <li key={member.userId} className="flex items-center gap-3 px-3 py-2">
                <span
                  aria-hidden
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-blue-600/30 text-xs font-semibold uppercase text-blue-200 ring-1 ring-blue-500/40"
                >
                  {member.username.charAt(0)}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-1.5 truncate text-sm text-slate-200">
                    {member.username}
                    {member.role !== 'MEMBER' ? (
                      <span
                        className={cn(
                          'rounded-full px-1.5 py-px text-[10px] font-semibold uppercase tracking-wider ring-1 ring-inset',
                          member.role === 'LEADER'
                            ? 'bg-amber-400/10 text-amber-300 ring-amber-400/30'
                            : 'bg-slate-400/10 text-slate-300 ring-slate-400/30',
                        )}
                      >
                        {member.role}
                      </span>
                    ) : null}
                  </p>
                  <p className="text-[11px] tabular-nums text-slate-500">
                    {formatNumber(member.cardCount)} cards · {formatNumber(member.duelsWon)} duels
                    won
                  </p>
                </div>
                <span className="shrink-0 font-mono text-sm tabular-nums text-amber-300">
                  {formatNumber(member.score)}
                </span>
                {selfId !== null && member.userId !== selfId ? (
                  <button
                    type="button"
                    onClick={() => setTradeTarget({ id: member.userId, username: member.username })}
                    title={`Propose a trade to ${member.username}`}
                    aria-label={`Propose a trade to ${member.username}`}
                    className="shrink-0 rounded-lg p-1.5 text-slate-500 transition-colors hover:bg-surface-raised hover:text-blue-300"
                  >
                    <ArrowLeftRight className="h-4 w-4" aria-hidden />
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        </section>

        {/* ------------------------------------------------------------ Chat */}
        <GuildChat guildId={guild.id} />
      </div>

      {tradeTarget ? (
        <TradeProposalModal
          receiverId={tradeTarget.id}
          receiverUsername={tradeTarget.username}
          onClose={() => setTradeTarget(null)}
          onCreated={() => setTradeTarget(null)}
        />
      ) : null}

      {/* ---------------------------------------------------- Achievements */}
      <section className="panel space-y-3 p-4" aria-label="Achievements">
        <h3 className="inline-flex items-center gap-2 text-sm font-semibold text-white">
          <Award className="h-4 w-4 text-amber-400" aria-hidden />
          Achievements
          {unlocked.length > 0 ? (
            <span className="font-mono text-xs tabular-nums text-slate-500">
              {unlocked.length}/{achievements.length} unlocked
            </span>
          ) : null}
        </h3>
        {achievements.length > 0 ? (
          <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {achievements.map((entry) => (
              <li
                key={entry.code}
                className={cn(
                  'rounded-lg px-3 py-2 ring-1 ring-inset',
                  entry.unlocked
                    ? 'bg-amber-400/10 ring-amber-400/30'
                    : 'bg-surface-sunken opacity-60 ring-surface-border',
                )}
                title={entry.unlocked ? 'Unlocked' : 'Locked'}
              >
                <p
                  className={cn(
                    'text-sm font-medium',
                    entry.unlocked ? 'text-amber-200' : 'text-slate-400',
                  )}
                >
                  {entry.unlocked ? '★ ' : '☆ '}
                  {entry.name}
                </p>
                <p className="text-xs text-slate-500">{entry.description}</p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-slate-500">No achievements yet.</p>
        )}
      </section>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Chat room
// ---------------------------------------------------------------------------

function GuildChat({ guildId }: { guildId: string }) {
  const [messages, setMessages] = useState<GuildChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const { notify } = useToast();
  const bottomRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      const result = await getGuildMessages(guildId);
      setMessages(result.messages);
    } catch {
      // A failed poll keeps the last messages on screen; the next tick
      // retries. Chat must degrade to stale, never to empty.
    }
  }, [guildId]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), CHAT_POLL_MS);
    return () => clearInterval(timer);
  }, [load]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'nearest' });
  }, [messages.length]);

  async function send(event: React.FormEvent) {
    event.preventDefault();
    const content = draft.trim();
    if (!content || isSending) return;
    setIsSending(true);
    setFeedback(null);
    try {
      const result = await postGuildMessage(guildId, content);
      setDraft('');
      // Append locally for instant feedback, then reconcile on next poll.
      setMessages((current) => [...current, result.message]);
    } catch (cause) {
      const message = errorMessage(cause, 'Could not send the message.');
      setFeedback(message);
      notify(message);
    } finally {
      setIsSending(false);
    }
  }

  return (
    <section className="panel flex flex-col p-4" aria-label="Guild chat">
      <h3 className="mb-3 text-sm font-semibold text-white">Chat</h3>
      <div
        className="mb-3 flex max-h-80 min-h-48 flex-col gap-2 overflow-y-auto rounded-lg bg-surface-sunken p-3 ring-1 ring-surface-border"
        role="log"
        aria-live="polite"
        aria-label="Recent messages"
      >
        {messages.length > 0 ? (
          messages.map((message) => (
            <div key={message.id} className="text-sm">
              <span className="font-medium text-blue-300">{message.author.username}</span>{' '}
              <span className="text-[11px] tabular-nums text-slate-600">
                {new Date(message.createdAt).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </span>
              <p className="break-words text-slate-200">{message.content}</p>
            </div>
          ))
        ) : (
          <p className="py-6 text-center text-xs text-slate-500">
            No messages yet - say hello to your guild.
          </p>
        )}
        <div ref={bottomRef} />
      </div>

      {feedback ? (
        <p
          role="alert"
          className="mb-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200"
        >
          {feedback}
        </p>
      ) : null}

      <form onSubmit={send} className="flex gap-2">
        <input
          type="text"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          maxLength={500}
          placeholder="Message your guild…"
          aria-label="Message your guild"
          className="min-w-0 flex-1 rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 text-sm text-slate-100 placeholder:text-slate-600 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
        />
        <button
          type="submit"
          disabled={isSending || !draft.trim()}
          className="btn-primary"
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
