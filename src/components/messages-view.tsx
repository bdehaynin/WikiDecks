'use client';

/**
 * components/messages-view.tsx
 * ---------------------------------------------------------------------------
 * Direct messages: thread list plus one open conversation. Friends can
 * always write; other players can unless the receiver limited messages to
 * friends in Settings.
 *
 * Threads poll lightly (message arrival matters); the open thread polls
 * faster while mounted. Sending appends locally for instant feedback and
 * reconciles on the next poll. Deep-linkable via `?with=<userId>` from the
 * friends list.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import { Loader2, LogIn, MessageCircle, Send, UserRound } from 'lucide-react';

import {
  ApiError,
  errorMessage,
  getPublicProfile,
  getThread,
  listThreads,
  sendDirectMessage,
  type DirectMessageView,
  type MessageThreadView,
} from '@/lib/api-client';
import { cn } from '@/lib/cn';
import { useVisiblePolling } from '@/lib/use-visible-polling';

import { useToast } from './toast-provider';
import { UserAvatar } from './user-avatar';

const THREAD_POLL_MS = 10_000;
const OPEN_POLL_MS = 4_000;

export function MessagesView({ initialWith }: { initialWith: string | null }) {
  const { data: session, status } = useSession();
  const { notify } = useToast();

  const [threads, setThreads] = useState<MessageThreadView[]>([]);
  const [activeId, setActiveId] = useState<string | null>(initialWith);
  const [activeName, setActiveName] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  // One toast per outage, not one per poll tick.
  const failingRef = useRef(false);

  const loadThreads = useCallback(async () => {
    try {
      setThreads((await listThreads()).threads);
      failingRef.current = false;
    } catch (cause) {
      if (!failingRef.current) {
        failingRef.current = true;
        notify(errorMessage(cause, 'Could not load conversations.'));
      }
    } finally {
      setIsLoading(false);
    }
  }, [notify]);

  useVisiblePolling(loadThreads, THREAD_POLL_MS, status === 'authenticated');

  const active = threads.find((thread) => thread.userId === activeId) ?? null;

  // Deep-linked threads may have no messages yet (no thread row exists):
  // resolve the name so the conversation still opens. All hooks stay above
  // the early returns below (rules-of-hooks).
  useEffect(() => {
    if (!activeId || active || status !== 'authenticated') return;
    let cancelled = false;
    void getPublicProfile(activeId)
      .then((result) => {
        if (!cancelled) setActiveName(result.profile.user.username);
      })
      .catch(() => {
        if (!cancelled) setActiveName(null);
      });
    return () => {
      cancelled = true;
    };
  }, [activeId, active, status]);

  useEffect(() => {
    if (active) setActiveName(null);
  }, [active]);

  if (status === 'loading') {
    return (
      <div className="panel flex h-48 items-center justify-center" aria-busy="true">
        <Loader2 className="h-5 w-5 animate-spin text-slate-500" aria-hidden />
        <span className="sr-only">Checking your session</span>
      </div>
    );
  }

  if (!session?.user) {
    return (
      <div className="panel flex flex-col items-center gap-4 px-6 py-16 text-center">
        <MessageCircle className="h-10 w-10 text-slate-600" aria-hidden />
        <div>
          <h2 className="text-lg font-semibold text-ink">Sign in to send messages</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-ink-muted">
            Sign in to message other players.
          </p>
        </div>
        <Link href="/login?callbackUrl=/messages" className="btn-primary">
          <LogIn className="h-4 w-4" aria-hidden />
          Sign in
        </Link>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[16rem_1fr]">
      {/* -------------------------------------------------------- Threads */}
      <section className="panel space-y-2 p-3" aria-label="Conversations">
        <h2 className="px-1 text-sm font-semibold text-ink">Conversations</h2>
        {isLoading ? (
          <p className="flex items-center justify-center gap-2 py-8 text-sm text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            Loading…
          </p>
        ) : threads.length > 0 ? (
          <ul className="space-y-1.5">
            {threads.map((thread) => (
              <li key={thread.userId}>
                <button
                  type="button"
                  onClick={() => setActiveId(thread.userId)}
                  aria-pressed={activeId === thread.userId}
                  className={cn(
                    'w-full rounded-lg px-3 py-2 text-left ring-1 ring-inset transition-colors',
                    activeId === thread.userId
                      ? 'bg-blue-500/10 ring-blue-500/50'
                      : 'hover:bg-surface-raised/60 bg-surface-sunken ring-transparent',
                  )}
                >
                  <span className="flex items-center gap-2 text-sm text-ink-body">
                    <UserAvatar
                      username={thread.username}
                      src={thread.avatar}
                      avatarCard={thread.avatarCard}
                      size={24}
                    />
                    <span className="min-w-0 flex-1 truncate font-medium">{thread.username}</span>
                    {thread.unread > 0 ? (
                      <span className="shrink-0 rounded-full bg-blue-500 px-1.5 py-px font-mono text-[10px] font-bold tabular-nums text-white">
                        {thread.unread}
                      </span>
                    ) : null}
                  </span>
                  <span className="mt-0.5 block truncate text-xs text-slate-500">
                    {thread.lastMessage.isMine ? 'You: ' : ''}
                    {thread.lastMessage.content}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <div className="space-y-2 px-1 py-6 text-center">
            <UserRound className="mx-auto h-8 w-8 text-slate-600" aria-hidden />
            <p className="text-sm text-ink-muted">No conversations yet.</p>
            <Link href="/friends" className="btn-ghost text-xs">
              Find players
            </Link>
          </div>
        )}
      </section>

      {/* ---------------------------------------------------- Conversation */}
      {active ? (
        <Conversation
          key={active.userId}
          userId={active.userId}
          username={active.username}
          onSent={() => void loadThreads()}
        />
      ) : activeId && activeName ? (
        <Conversation
          key={activeId}
          userId={activeId}
          username={activeName}
          onSent={() => void loadThreads()}
        />
      ) : (
        <div className="panel flex h-64 flex-col items-center justify-center gap-2 text-center">
          <MessageCircle className="h-9 w-9 text-slate-600" aria-hidden />
          <p className="text-sm text-ink-muted">Choose a conversation.</p>
        </div>
      )}
    </div>
  );
}

function Conversation({
  userId,
  username,
  onSent,
}: {
  userId: string;
  username: string;
  onSent: () => void;
}) {
  const { notify } = useToast();
  const [messages, setMessages] = useState<DirectMessageView[]>([]);
  const [draft, setDraft] = useState('');
  const [isSending, setIsSending] = useState(false);
  // Set when the server says you cannot send here (privacy setting): the
  // panel says why instead of showing an empty thread with a dead composer.
  const [closedReason, setClosedReason] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      const thread = await getThread(userId);
      setMessages(thread.messages);
      setClosedReason(
        thread.canSend === false ? (thread.closedReason ?? 'You cannot reply here.') : null,
      );
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 403) {
        setClosedReason(cause.message);
      }
      // Any other failed poll keeps the last messages; the next tick retries.
    }
  }, [userId]);

  useVisiblePolling(load, OPEN_POLL_MS);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'nearest' });
  }, [messages.length]);

  async function send(event: React.FormEvent) {
    event.preventDefault();
    const content = draft.trim();
    if (!content || isSending) return;
    setIsSending(true);
    try {
      const result = await sendDirectMessage(userId, content);
      setDraft('');
      setMessages((current) => [...current, result.message]);
      onSent();
    } catch (cause) {
      notify(errorMessage(cause, 'Could not send the message.'));
    } finally {
      setIsSending(false);
    }
  }

  return (
    <section
      className="panel flex min-h-96 flex-col p-4"
      aria-label={`Conversation with ${username}`}
    >
      <h2 className="mb-3 text-sm font-semibold text-ink">{username}</h2>
      <div
        className="mb-3 flex max-h-96 min-h-48 flex-1 flex-col gap-2 overflow-y-auto rounded-lg bg-surface-sunken p-3 ring-1 ring-surface-border"
        role="log"
        aria-live="polite"
        aria-label="Messages"
      >
        {messages.length > 0 ? (
          messages.map((message) => (
            <div
              key={message.id}
              className={cn('max-w-[85%] text-sm', message.isMine ? 'self-end' : 'self-start')}
            >
              <p
                className={cn(
                  'break-words rounded-xl px-3 py-1.5',
                  message.isMine
                    ? 'bg-blue-600/80 text-white'
                    : 'bg-surface-raised text-ink-body ring-1 ring-surface-border',
                )}
              >
                {message.content}
              </p>
              <p className="mt-0.5 px-1 text-[10px] tabular-nums text-slate-600">
                {new Date(message.createdAt).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </p>
            </div>
          ))
        ) : (
          <p className="py-6 text-center text-xs text-slate-500">No messages yet.</p>
        )}
        <div ref={bottomRef} />
      </div>

      {closedReason ? (
        <p className="mb-2 rounded-lg bg-surface-sunken px-3 py-2 text-xs text-ink-muted ring-1 ring-surface-border">
          {closedReason}
        </p>
      ) : null}
      <form onSubmit={send} className="flex gap-2">
        <input
          type="text"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          maxLength={1000}
          placeholder={`Message ${username}…`}
          aria-label="Message text"
          className="min-w-0 flex-1 rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 text-sm text-ink-body placeholder:text-slate-600 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
        />
        <button
          type="submit"
          disabled={isSending || !draft.trim() || closedReason !== null}
          className="btn-primary"
          aria-label="Send message"
        >
          <Send className="h-4 w-4" aria-hidden />
        </button>
      </form>
    </section>
  );
}
