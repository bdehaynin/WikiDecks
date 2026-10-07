'use client';

/**
 * components/guilds-view.tsx
 * ---------------------------------------------------------------------------
 * The guild hub: directory for outsiders, dashboard for members.
 *
 * Outsiders get browse + search + a create-guild modal. Members get their
 * guild's dashboard: roster (with leader role controls), a leave button, and
 * the chat panel. Everything mutating goes through the api-client; the server
 * re-checks membership on every call, so this component holds no authority —
 * it only renders states.
 *
 * Chat polls every few seconds with the `before` cursor for history. There is
 * no websocket: polling is honest scale for guild chat at this stage, and the
 * cursor pagination means each poll is cheap.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import {
  Crown,
  Loader2,
  LogIn,
  LogOut,
  MessageSquare,
  Plus,
  Search,
  Shield,
  UserRound,
  Users,
  X,
} from 'lucide-react';

import {
  ApiError,
  createGuild,
  errorMessage,
  getGuild,
  getGuildMessages,
  joinGuild,
  leaveGuild,
  listGuilds,
  sendGuildMessage,
  setGuildRole,
  type ChatMessage,
  type GuildDetailResult,
  type GuildSummary,
} from '@/lib/api-client';
import { formatNumber } from '@/lib/format';

const CHAT_POLL_MS = 5000;
const CHAT_PAGE_SIZE = 30;

export function GuildsView() {
  const { data: session, status } = useSession();

  const [myGuildId, setMyGuildId] = useState<string | null>(null);
  const [detail, setDetail] = useState<GuildDetailResult | null>(null);
  const [directory, setDirectory] = useState<GuildSummary[]>([]);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);

  const isSignedIn = Boolean(session?.user);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);

  const loadDirectory = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await listGuilds({ q: debouncedSearch || undefined, limit: 24 });
      setDirectory(result.guilds);
      setMyGuildId(result.myGuildId);
      if (result.myGuildId) {
        setDetail(await getGuild(result.myGuildId));
      } else {
        setDetail(null);
      }
    } catch (cause) {
      // Signed-out visitors can still browse: 401 here just means no hints.
      if (!(cause instanceof ApiError && cause.status === 401)) {
        setError(errorMessage(cause, 'Could not load guilds.'));
      }
    } finally {
      setLoading(false);
    }
  }, [debouncedSearch]);

  useEffect(() => {
    void loadDirectory();
  }, [loadDirectory]);

  const refreshDetail = useCallback(async () => {
    if (!myGuildId) return;
    try {
      setDetail(await getGuild(myGuildId));
    } catch (cause) {
      setError(errorMessage(cause, 'Could not refresh your guild.'));
    }
  }, [myGuildId]);

  const handleJoin = useCallback(
    async (guildId: string) => {
      setBusy(true);
      setError(null);
      try {
        await joinGuild(guildId);
        await loadDirectory();
      } catch (cause) {
        setError(errorMessage(cause, 'Could not join the guild.'));
      } finally {
        setBusy(false);
      }
    },
    [loadDirectory],
  );

  const handleLeave = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      await leaveGuild();
      await loadDirectory();
    } catch (cause) {
      setError(errorMessage(cause, 'Could not leave the guild.'));
    } finally {
      setBusy(false);
    }
  }, [loadDirectory]);

  const handleRole = useCallback(
    async (targetUserId: string, role: string) => {
      if (!detail) return;
      setBusy(true);
      setError(null);
      try {
        await setGuildRole(detail.guild.id, targetUserId, role);
        await refreshDetail();
      } catch (cause) {
        setError(errorMessage(cause, 'Could not change the role.'));
      } finally {
        setBusy(false);
      }
    },
    [detail, refreshDetail],
  );

  // ---------------------------------------------------------------- signed out
  if (status === 'loading') {
    return (
      <div className="panel flex h-40 items-center justify-center" aria-busy="true">
        <Loader2 className="h-5 w-5 animate-spin text-slate-500" aria-hidden />
        <span className="sr-only">Checking your session</span>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {detail ? (
        <GuildDashboard
          detail={detail}
          busy={busy}
          onLeave={() => void handleLeave()}
          onRole={(userId, role) => void handleRole(userId, role)}
        />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative min-w-[14rem] flex-1">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500"
                aria-hidden
              />
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search guilds…"
                aria-label="Search guilds"
                className="w-full rounded-lg border border-surface-border bg-surface-sunken py-2 pl-8 pr-3 text-sm text-slate-100 placeholder:text-slate-600 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>
            {isSignedIn ? (
              <button type="button" onClick={() => setShowCreate(true)} className="btn-primary">
                <Plus className="h-4 w-4" aria-hidden />
                Create guild
              </button>
            ) : (
              <Link href="/login?callbackUrl=/guilds" className="btn-primary">
                <LogIn className="h-4 w-4" aria-hidden />
                Sign in to join
              </Link>
            )}
          </div>

          {loading && directory.length === 0 ? (
            <div className="panel flex h-40 items-center justify-center" aria-busy="true">
              <Loader2 className="h-5 w-5 animate-spin text-slate-500" aria-hidden />
              <span className="sr-only">Loading guilds</span>
            </div>
          ) : directory.length === 0 ? (
            <div className="panel p-8 text-center">
              <Users className="mx-auto h-8 w-8 text-slate-600" aria-hidden />
              <p className="mt-2 text-sm text-slate-400">
                {debouncedSearch
                  ? `No guilds match "${debouncedSearch}".`
                  : 'No guilds yet — found the first one.'}
              </p>
            </div>
          ) : (
            <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {directory.map((guild) => (
                <li key={guild.id} className="panel flex flex-col p-4">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="truncate text-base font-semibold text-white">{guild.name}</h3>
                    <span className="shrink-0 rounded-full bg-surface-sunken px-2 py-0.5 font-mono text-[11px] tabular-nums text-slate-300 ring-1 ring-surface-border">
                      {guild.memberCount} member{guild.memberCount === 1 ? '' : 's'}
                    </span>
                  </div>
                  {guild.description ? (
                    <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-slate-400">
                      {guild.description}
                    </p>
                  ) : null}
                  <p className="mt-2 text-[11px] text-slate-500">
                    Led by {guild.leaderUsername} ·{' '}
                    <span className="font-mono tabular-nums">
                      {formatNumber(guild.collectionScore)}
                    </span>{' '}
                    power
                  </p>
                  <div className="mt-auto pt-3">
                    {isSignedIn ? (
                      <button
                        type="button"
                        onClick={() => void handleJoin(guild.id)}
                        disabled={busy}
                        className="btn-ghost w-full"
                      >
                        {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                        Join
                      </button>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-2.5 text-xs text-red-200"
        >
          {error}
        </p>
      ) : null}

      {showCreate ? (
        <CreateGuildModal
          onClose={() => setShowCreate(false)}
          onCreated={() => {
            setShowCreate(false);
            void loadDirectory();
          }}
        />
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Member dashboard: roster + chat
// ---------------------------------------------------------------------------

function GuildDashboard({
  detail,
  busy,
  onLeave,
  onRole,
}: {
  detail: GuildDetailResult;
  busy: boolean;
  onLeave: () => void;
  onRole: (userId: string, role: string) => void;
}) {
  const isLeader = detail.myRole === 'LEADER';

  return (
    <div className="space-y-6">
      <div className="panel p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-xl font-bold text-white">
              {detail.guild.iconUrl ? (
                // eslint-disable-next-line @next/next/no-img-element -- user-supplied guild icon URL
                <img
                  src={detail.guild.iconUrl}
                  alt=""
                  width={32}
                  height={32}
                  className="h-8 w-8 rounded-lg object-cover ring-1 ring-surface-border"
                />
              ) : null}
              {detail.guild.name}
            </h2>
            {detail.guild.description ? (
              <p className="mt-1 max-w-xl text-sm text-slate-400">{detail.guild.description}</p>
            ) : null}
            <p className="mt-2 text-xs text-slate-500">
              {detail.guild.memberCount} member{detail.guild.memberCount === 1 ? '' : 's'} ·{' '}
              <span className="font-mono tabular-nums">
                {formatNumber(detail.guild.collectionScore)}
              </span>{' '}
              combined power · Led by {detail.guild.leaderUsername}
            </p>
          </div>
          <button type="button" onClick={onLeave} disabled={busy} className="btn-ghost">
            <LogOut className="h-4 w-4" aria-hidden />
            Leave
          </button>
        </div>
      </div>

      <section aria-labelledby="roster">
        <h3 id="roster" className="mb-3 text-base font-semibold text-white">
          Roster
        </h3>
        <ul className="panel divide-y divide-surface-border">
          {detail.roster.map((entry) => (
            <li
              key={entry.userId}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-sm"
            >
              <UserRound className="h-4 w-4 text-slate-500" aria-hidden />
              <span className="font-medium text-slate-200">{entry.username}</span>
              <RoleBadge role={entry.role} />
              <span className="ml-auto font-mono text-xs tabular-nums text-slate-400">
                {formatNumber(entry.collectionScore)} power · {entry.cardCount} cards
              </span>
              {isLeader && entry.role !== 'LEADER' ? (
                <span className="flex gap-1">
                  {entry.role !== 'OFFICER' ? (
                    <button
                      type="button"
                      onClick={() => onRole(entry.userId, 'OFFICER')}
                      disabled={busy}
                      className="rounded bg-surface-sunken px-2 py-0.5 text-[11px] text-slate-300 ring-1 ring-surface-border hover:text-white"
                      title={`Promote ${entry.username} to officer`}
                    >
                      Promote
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onRole(entry.userId, 'MEMBER')}
                      disabled={busy}
                      className="rounded bg-surface-sunken px-2 py-0.5 text-[11px] text-slate-300 ring-1 ring-surface-border hover:text-white"
                      title={`Demote ${entry.username} to member`}
                    >
                      Demote
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onRole(entry.userId, 'LEADER')}
                    disabled={busy}
                    className="rounded bg-amber-500/10 px-2 py-0.5 text-[11px] text-amber-300 ring-1 ring-inset ring-amber-500/40 hover:text-amber-200"
                    title={`Transfer leadership to ${entry.username} (you become officer)`}
                  >
                    Make leader
                  </button>
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      </section>

      <ChatPanel guildId={detail.guild.id} />
    </div>
  );
}

function RoleBadge({ role }: { role: string }) {
  if (role === 'LEADER') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-400/10 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-amber-300 ring-1 ring-inset ring-amber-400/30">
        <Crown className="h-3 w-3" aria-hidden />
        Leader
      </span>
    );
  }
  if (role === 'OFFICER') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-blue-500/10 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-blue-300 ring-1 ring-inset ring-blue-500/30">
        <Shield className="h-3 w-3" aria-hidden />
        Officer
      </span>
    );
  }
  return (
    <span className="rounded-full bg-surface-sunken px-2 py-0.5 text-[11px] font-medium uppercase tracking-wider text-slate-400 ring-1 ring-surface-border">
      Member
    </span>
  );
}

// ---------------------------------------------------------------------------
// Chat
// ---------------------------------------------------------------------------

function ChatPanel({ guildId }: { guildId: string }) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  const mergeMessages = useCallback((incoming: ChatMessage[]) => {
    setMessages((prev) => {
      if (incoming.length === 0) return prev;
      const seen = new Map(prev.map((message) => [message.id, message] as const));
      for (const message of incoming) seen.set(message.id, message);
      return [...seen.values()].sort((a, b) =>
        a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0,
      );
    });
  }, []);

  const poll = useCallback(async () => {
    try {
      const result = await getGuildMessages(guildId, { limit: CHAT_PAGE_SIZE });
      mergeMessages(result.messages);
    } catch {
      // Polling failures stay silent: chat degrades to manual refresh rather
      // than flashing errors every five seconds.
    }
  }, [guildId, mergeMessages]);

  useEffect(() => {
    setMessages([]);
    void poll();
    const timer = setInterval(() => void poll(), CHAT_POLL_MS);
    return () => clearInterval(timer);
  }, [guildId, poll]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'nearest' });
  }, [messages.length]);

  const handleSend = useCallback(async () => {
    const content = draft.trim();
    if (!content || sending) return;
    setSending(true);
    setSendError(null);
    try {
      const { message } = await sendGuildMessage(guildId, content);
      mergeMessages([message]);
      setDraft('');
    } catch (cause) {
      setSendError(errorMessage(cause, 'Could not send the message.'));
    } finally {
      setSending(false);
    }
  }, [draft, guildId, mergeMessages, sending]);

  return (
    <section aria-labelledby="guild-chat">
      <h3
        id="guild-chat"
        className="mb-3 flex items-center gap-1.5 text-base font-semibold text-white"
      >
        <MessageSquare className="h-4 w-4 text-slate-500" aria-hidden />
        Guild chat
      </h3>
      <div className="panel flex h-80 flex-col">
        <ul className="flex-1 space-y-2 overflow-y-auto p-4" aria-live="polite">
          {messages.length === 0 ? (
            <li className="text-center text-xs text-slate-500">
              No messages yet — say hello to your guild.
            </li>
          ) : (
            messages.map((message) => (
              <li key={message.id} className="text-sm">
                <span className="font-medium text-blue-300">{message.author.username}</span>{' '}
                <span className="text-slate-500">{message.content}</span>
              </li>
            ))
          )}
          <div ref={bottomRef} />
        </ul>
        <form
          className="flex gap-2 border-t border-surface-border p-3"
          onSubmit={(event) => {
            event.preventDefault();
            void handleSend();
          }}
        >
          <input
            type="text"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="Message your guild… (Enter to send)"
            aria-label="Message your guild"
            maxLength={500}
            className="min-w-0 flex-1 rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 text-sm text-slate-100 placeholder:text-slate-600 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
          />
          <button type="submit" disabled={sending || !draft.trim()} className="btn-primary">
            {sending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : 'Send'}
          </button>
        </form>
      </div>
      {sendError ? (
        <p role="alert" className="mt-2 text-xs text-red-300">
          {sendError}
        </p>
      ) : null}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Create modal
// ---------------------------------------------------------------------------

function CreateGuildModal({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleCreate = useCallback(async () => {
    setCreating(true);
    setError(null);
    try {
      await createGuild({
        name: name.trim(),
        description: description.trim() || undefined,
      });
      onCreated();
    } catch (cause) {
      setError(errorMessage(cause, 'Could not create the guild.'));
    } finally {
      setCreating(false);
    }
  }, [name, description, onCreated]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Create guild"
      onClick={onClose}
    >
      <div
        className="panel w-full max-w-md space-y-4 p-6"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between">
          <h2 className="text-lg font-semibold text-white">Found a guild</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded p-1 text-slate-400 hover:text-white"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>

        <div>
          <label
            htmlFor="guild-name"
            className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-slate-400"
          >
            Name
          </label>
          <input
            id="guild-name"
            type="text"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="The Footnotes"
            maxLength={24}
            className="w-full rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 text-sm text-slate-100 placeholder:text-slate-600 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
          />
          <p className="mt-1 text-[11px] text-slate-500">
            3–24 characters: letters, numbers, spaces, underscores, hyphens.
          </p>
        </div>

        <div>
          <label
            htmlFor="guild-description"
            className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-slate-400"
          >
            Description <span className="text-slate-600">(optional)</span>
          </label>
          <textarea
            id="guild-description"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="What is this guild about?"
            rows={3}
            maxLength={280}
            className="w-full rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 text-sm text-slate-100 placeholder:text-slate-600 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
          />
        </div>

        {error ? (
          <p role="alert" className="text-xs text-red-300">
            {error}
          </p>
        ) : null}

        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="btn-ghost">
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void handleCreate()}
            disabled={creating || name.trim().length < 3}
            className="btn-primary"
          >
            {creating ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
            {creating ? 'Founding…' : 'Found guild'}
          </button>
        </div>
      </div>
    </div>
  );
}
