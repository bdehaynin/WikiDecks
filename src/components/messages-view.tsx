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

import { Fragment, memo, useCallback, useEffect, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useSession } from 'next-auth/react';
import {
  ArrowLeft,
  ArrowLeftRight,
  Loader2,
  LogIn,
  MessageCircle,
  Send,
  SquarePen,
  Swords,
} from 'lucide-react';

import {
  ApiError,
  answerLost,
  errorMessage,
  getPublicProfile,
  getThread,
  listThreads,
  sendDirectMessage,
  type DirectMessageView,
  type MessageThreadView,
} from '@/lib/api-client';
import { keepAnswer, lastAnswer } from '@/lib/last-answer';
import { timeAgo } from '@/lib/friends-feed';
import { chatPreview } from '@/lib/chat-card';
import { cn } from '@/lib/cn';
import { mergeChat, pageLeavesGap } from '@/lib/chat-pages';
import { announceUnreadMessages } from '@/lib/unread-messages-event';
import { chatReadMs } from '@/lib/chat-pace';
import { sentOfferNotice } from '@/lib/trades';
import { serverNow } from '@/lib/server-clock';
import { useStreamingMode } from '@/lib/settings';
import { useVisiblePolling } from '@/lib/use-visible-polling';

import { BlockPlayerButton } from './block-player-button';
import { ReportButton } from './report-dialog';
import { messageShows, messageText, MessageWords, ShowCardButton } from './chat-card';
import { ChatDay } from './chat-day';
import { formatClock } from '@/lib/format';
import { LoadError } from './load-error';
import { MessagesOutline } from './messages-outline';
import { NewMessagesButton } from './new-messages-button';
import { usePlayer } from './player-provider';
import { useToast } from './toast-provider';
import { useStayAtEnd } from './use-stay-at-end';
import { UserAvatar } from './user-avatar';

const TradeProposalModal = dynamic(
  () => import('./trade-proposal-modal').then((module) => module.TradeProposalModal),
  { loading: () => null },
);
const PlayerPickerModal = dynamic(
  () => import('./player-picker-modal').then((module) => module.PlayerPickerModal),
  { loading: () => null },
);

const THREAD_POLL_MS = 20_000;
const OPEN_POLL_MS = 4_000;
/** Messages per read (`MESSAGE_LIMIT` in app/api/messages): a full page may hide earlier ones. */
const THREAD_PAGE = 50;

/** A list this short needs no search field. */
const THREADS_WITHOUT_SEARCH = 10;

export function MessagesView({ initialWith }: { initialWith: string | null }) {
  const [streaming] = useStreamingMode();
  const { data: session, status } = useSession();
  const { notify } = useToast();

  const [nameFilter, setNameFilter] = useState('');
  // The conversations as last seen, while they are read again.
  const playerId = session?.user?.id;
  const [seen] = useState(() => lastAnswer<MessageThreadView[]>('threads', playerId));
  const [threads, setThreads] = useState<MessageThreadView[]>(seen ?? []);
  const [activeId, setActiveId] = useState<string | null>(initialWith);
  // The address always names the open conversation: a link to another one (the
  // bell, a profile) opens it, and Back returns to the list.
  const asked = useSearchParams()?.get('with') ?? null;
  const lastAsked = useRef(asked);
  useEffect(() => {
    if (asked === lastAsked.current) return;
    lastAsked.current = asked;
    setActiveId(asked);
  }, [asked]);
  function show(userId: string | null) {
    setActiveId(userId);
    const address = userId ? `/messages?with=${encodeURIComponent(userId)}` : '/messages';
    if (userId && !activeId) window.history.pushState(null, '', address);
    else window.history.replaceState(null, '', address);
  }
  const [picking, setPicking] = useState(false);
  const [activeName, setActiveName] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(!seen);
  useEffect(() => {
    if (!isLoading && loadedRef.current) keepAnswer('threads', playerId, threads);
  }, [isLoading, threads, playerId]);
  // One toast per outage, not one per poll tick.
  const failingRef = useRef(false);
  const loadedRef = useRef(seen !== null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const loadThreads = useCallback(async () => {
    try {
      const { threads: found } = await listThreads();
      setThreads(found);
      announceUnreadMessages(found.filter((thread) => thread.unread > 0).length);
      failingRef.current = false;
      loadedRef.current = true;
      setLoadError(null);
    } catch (cause) {
      if (!failingRef.current) {
        failingRef.current = true;
        const message = errorMessage(cause, 'Could not load conversations.');
        if (loadedRef.current) notify(message);
        else setLoadError(message);
      }
    } finally {
      setIsLoading(false);
    }
  }, [notify]);

  // Trying again also looks up the player the address names.
  const [attempt, setAttempt] = useState(0);
  const retry = async () => {
    setAttempt((count) => count + 1);
    await loadThreads();
  };

  useVisiblePolling(loadThreads, THREAD_POLL_MS, status === 'authenticated');

  const wantedName = nameFilter.trim().toLocaleLowerCase();
  const listed = threads.filter((thread) =>
    thread.username.toLocaleLowerCase().includes(wantedName),
  );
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
      .catch((cause) => {
        if (cancelled) return;
        setActiveName(null);
        // The player is gone (or can't be read): back to the conversation list.
        if (cause instanceof ApiError && (cause.status === 403 || cause.status === 404)) {
          setActiveId(null);
          window.history.replaceState(null, '', '/messages');
        } else notify(errorMessage(cause, 'Could not open this conversation.'));
      });
    return () => {
      cancelled = true;
    };
  }, [activeId, active, status, notify, attempt]);

  useEffect(() => {
    if (active) setActiveName(null);
  }, [active]);

  // A wide screen shows the list and a conversation side by side: start on the latest one
  // instead of an empty box. Once only, so Back can still return to the list.
  const startedRef = useRef(initialWith !== null);
  const latest = threads[0]?.userId;
  useEffect(() => {
    if (startedRef.current || !latest) return;
    startedRef.current = true;
    // Viewers of a stream read a conversation only if the player opens it.
    if (streaming) return;
    if (window.matchMedia?.('(min-width: 1024px)').matches) setActiveId((now) => now ?? latest);
  }, [latest, streaming]);

  if (status === 'loading') return <MessagesOutline />;

  if (!session?.user) {
    return (
      <div className="panel flex flex-col items-center gap-4 px-6 py-16 text-center">
        <MessageCircle className="h-10 w-10 text-ink-muted" aria-hidden />
        <div>
          <h2 className="text-lg font-semibold text-ink">Sign in to send messages</h2>
        </div>
        <Link href="/login?callbackUrl=/messages" className="btn-primary">
          <LogIn className="h-4 w-4" aria-hidden />
          Sign in
        </Link>
      </div>
    );
  }

  // An open conversation reports its own trouble; without one, nothing is on screen.
  if (loadError && !activeName) return <LoadError message={loadError} onRetry={retry} />;

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,min(16rem,35%))_minmax(0,1fr)]">
      {picking ? (
        <PlayerPickerModal
          title="New message"
          label="Choose a friend to message"
          onClose={() => setPicking(false)}
          onPick={(friend) => {
            setPicking(false);
            show(friend.id);
          }}
        />
      ) : null}
      {/* -------------------------------------------------------- Threads */}
      <section
        className={cn(
          'panel space-y-2 p-3',
          activeId && 'max-lg:hidden',
          // As tall as the box shown before it.
          isLoading && 'min-h-48',
          // Alone on the row when there is nothing to open beside it.
          !isLoading && threads.length === 0 && !activeId && 'lg:col-span-2',
        )}
        aria-label="Conversations"
      >
        <div className="flex items-center justify-between gap-2 pl-1">
          <h2 className="text-sm font-semibold text-ink">Conversations</h2>
          {threads.length > 0 ? (
            <button
              type="button"
              onClick={() => setPicking(true)}
              aria-label="New message"
              title="New message"
              className="btn-ghost tap-area relative p-2"
            >
              <SquarePen className="h-4 w-4" aria-hidden />
            </button>
          ) : null}
        </div>
        {isLoading ? (
          <p role="status" className="flex justify-center py-8 text-ink-muted">
            <Loader2 className="h-5 w-5 animate-spin" aria-hidden />
            <span className="sr-only">Loading…</span>
          </p>
        ) : threads.length > 0 ? (
          <ul className="space-y-0.5">
            {threads.length > THREADS_WITHOUT_SEARCH ? (
              <li>
                <input
                  type="search"
                  value={nameFilter}
                  onChange={(event) => setNameFilter(event.target.value)}
                  placeholder="Search a player…"
                  aria-label="Search conversations by player"
                  className="w-full rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 text-sm text-ink-body placeholder:text-ink-muted focus:border-blue-500 focus:outline-none"
                />
              </li>
            ) : null}
            {listed.map((thread) => (
              <li key={thread.userId}>
                <button
                  type="button"
                  onClick={() => show(thread.userId)}
                  aria-pressed={activeId === thread.userId}
                  className={cn(
                    'flex w-full items-center gap-3 rounded-lg px-2 py-2.5 text-left ring-1 ring-inset transition-colors',
                    activeId === thread.userId
                      ? 'bg-blue-500/10 ring-blue-500/50'
                      : 'ring-transparent hover:bg-surface-sunken',
                  )}
                >
                  <UserAvatar
                    username={thread.username}
                    src={thread.avatar}
                    avatarCard={thread.avatarCard}
                    size={36}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2 text-sm text-ink-body">
                      <span translate="no" className="min-w-0 flex-1 truncate font-medium">
                        {thread.username}
                      </span>
                      <time
                        dateTime={thread.lastMessage.createdAt}
                        className="shrink-0 text-xs text-ink-muted"
                      >
                        {timeAgo(thread.lastMessage.createdAt)}
                      </time>
                      {thread.unread > 0 ? (
                        <span className="shrink-0 rounded-full bg-blue-700 px-1.5 py-px font-mono text-[10px] font-bold tabular-nums text-white">
                          {thread.unread}
                        </span>
                      ) : null}
                    </span>
                    <span className="mt-0.5 block truncate text-xs text-ink-muted">
                      {streaming
                        ? 'Message hidden'
                        : `${thread.lastMessage.isMine ? 'You: ' : ''}${chatPreview(thread.lastMessage.content, window.location.host)}`}
                    </span>
                  </span>
                </button>
              </li>
            ))}
            {listed.length === 0 ? (
              <li className="px-1 py-4 text-center text-xs text-ink-muted">
                No conversation matches that name.
              </li>
            ) : null}
          </ul>
        ) : (
          <div className="flex flex-col items-center gap-2 px-1 py-6 text-center">
            <span className="grid h-12 w-12 place-items-center rounded-full bg-blue-500/15 text-blue-600 dark:text-blue-300">
              <MessageCircle className="h-6 w-6" aria-hidden />
            </span>
            <p className="text-sm font-semibold text-ink">No conversations yet</p>
            <p className="max-w-[16rem] text-xs text-ink-muted">
              Message a friend about a trade, a battle or a lucky pull.
            </p>
            <button type="button" onClick={() => setPicking(true)} className="btn-ghost text-xs">
              Message a friend
            </button>
          </div>
        )}
      </section>

      {/* ---------------------------------------------------- Conversation */}
      {active ? (
        <Conversation
          key={active.userId}
          userId={active.userId}
          username={active.username}
          avatar={active}
          onBack={() => show(null)}
          onSent={() => void loadThreads()}
        />
      ) : activeId && activeName ? (
        <Conversation
          key={activeId}
          userId={activeId}
          username={activeName}
          onBack={() => show(null)}
          onSent={() => void loadThreads()}
        />
      ) : !isLoading && threads.length === 0 ? null : (
        // With no conversation at all, the list already says so: an empty pane beside it said
        // "Choose a conversation" with nothing to choose.
        <div className="panel flex h-64 flex-col items-center justify-center gap-2 text-center max-lg:hidden">
          <MessageCircle className="h-9 w-9 text-ink-muted" aria-hidden />
          <p className="text-sm text-ink-muted">Choose a conversation.</p>
        </div>
      )}
    </div>
  );
}

/** Memoized: typing a message must not draw hundreds of loaded ones again. */
const ThreadMessages = memo(function ThreadMessages({
  messages,
}: {
  messages: DirectMessageView[];
}) {
  return messages.map((message, index) => (
    <Fragment key={message.id}>
      <ChatDay value={message.createdAt} previous={messages[index - 1]?.createdAt} />
      <div className={cn('max-w-[85%] text-sm', message.isMine ? 'self-end' : 'self-start')}>
        {messageText(message) ? (
          <p
            className={cn(
              'break-words rounded-xl px-3 py-1.5',
              messageShows(message) && 'mb-1',
              message.isMine
                ? 'bg-blue-700 text-white dark:bg-blue-600/80'
                : 'bg-surface-raised text-ink-body ring-1 ring-surface-border',
            )}
          >
            <MessageWords message={message} />
          </p>
        ) : null}
        {messageShows(message)}
        <p
          className={cn(
            'mt-0.5 px-1 text-[10px] tabular-nums text-ink-muted',
            message.isMine && 'text-right',
          )}
        >
          {formatClock(message.createdAt)}
        </p>
      </div>
    </Fragment>
  ));
});

function Conversation({
  userId,
  username,
  avatar,
  onBack,
  onSent,
}: {
  userId: string;
  username: string;
  /** Unknown until the list has the conversation. */
  avatar?: Pick<MessageThreadView, 'avatar' | 'avatarCard'>;
  /** Phones show the list or the conversation, never both. */
  onBack: () => void;
  onSent: () => void;
}) {
  const { notify } = useToast();
  const { refresh: refreshPlayer } = usePlayer();
  const [messages, setMessages] = useState<DirectMessageView[]>([]);
  const [draft, setDraft] = useState('');
  const [isSending, setIsSending] = useState(false);
  // Set when the server says you cannot send here (privacy setting): the
  // panel says why instead of showing an empty thread with a dead composer.
  const [blocked, setBlocked] = useState(false);
  const [canTrade, setCanTrade] = useState(false);
  const [trading, setTrading] = useState(false);
  const [closedReason, setClosedReason] = useState<string | null>(null);
  const [opened, setOpened] = useState<'loading' | 'failed' | 'yes'>('loading');
  const [hasEarlier, setHasEarlier] = useState(false);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const logRef = useRef<HTMLDivElement>(null);
  const openedRef = useRef(false);
  const lastPage = useRef<DirectMessageView[]>([]);

  /** Polls read the latest page only: keep the earlier ones already loaded. */
  const showLatest = useCallback((page: DirectMessageView[]) => {
    // Unless a whole page came in between: then start again from the latest.
    const gap = pageLeavesGap(lastPage.current, page, THREAD_PAGE);
    lastPage.current = page;
    setMessages((current) => (gap ? page : mergeChat(current, page)));
    if (gap) setHasEarlier(true);
  }, []);
  const onReadRef = useRef(onSent);
  onReadRef.current = onSent;

  const [readMs, setReadMs] = useState(OPEN_POLL_MS);
  const load = useCallback(async () => {
    try {
      const thread = await getThread(userId);
      showLatest(thread.messages);
      setReadMs(chatReadMs(OPEN_POLL_MS, thread.messages.at(-1)?.createdAt, serverNow()));
      if (!openedRef.current) {
        openedRef.current = true;
        setOpened('yes');
        // Opening it marked it as read: the list and the menu count follow.
        onReadRef.current();
      }
      setBlocked(thread.blocked === true);
      setCanTrade(thread.canTrade === true);
      setClosedReason(
        thread.canSend === false ? (thread.closedReason ?? 'You cannot reply here.') : null,
      );
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 403) {
        setClosedReason(cause.message);
      }
      setOpened((now) => (now === 'yes' ? now : 'failed'));
      // Any other failed poll keeps the last messages; the next tick retries.
    }
  }, [userId, showLatest]);

  useVisiblePolling(load, readMs);

  async function loadEarlier() {
    const first = messages[0];
    if (!first || loadingEarlier) return;
    setLoadingEarlier(true);
    try {
      const earlier = await getThread(userId, first.createdAt);
      const log = logRef.current;
      const fromBottom = log ? log.scrollHeight - log.scrollTop : 0;
      flushSync(() => setMessages((current) => mergeChat(earlier.messages, current)));
      // Stay on the message the player was reading.
      if (log) log.scrollTop = log.scrollHeight - fromBottom;
      setHasEarlier(earlier.messages.length >= THREAD_PAGE);
    } catch (cause) {
      notify(errorMessage(cause, 'Could not load earlier messages.'));
    } finally {
      setLoadingEarlier(false);
    }
  }

  // Follow new messages, but not while the player reads older ones.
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
  }, [messages, closedReason]);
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
    try {
      const result = await sendDirectMessage(userId, content);
      // The next message may already be half typed.
      setDraft((now) => (now.trim() === content ? '' : now));
      atEndRef.current = true;
      // An answer may come soon.
      setReadMs(OPEN_POLL_MS);
      setMessages((current) => mergeChat(current, [result.message]));
      onSent();
    } catch (cause) {
      notify(errorMessage(cause, 'Could not send the message.'));
      // No answer: the message may have arrived. Show it if it did.
      if (answerLost(cause)) {
        const thread = await getThread(userId).catch(() => null);
        if (thread) {
          showLatest(thread.messages);
          const known = new Set(messages.map((message) => message.id));
          const arrived = thread.messages.some(
            (message) => message.isMine && message.content === content && !known.has(message.id),
          );
          if (arrived) setDraft((now) => (now.trim() === content ? '' : now));
        }
      }
    } finally {
      setIsSending(false);
    }
  }

  return (
    <section
      // It fills the screen under the page title, down to the tab bar on phones.
      className="panel flex h-[calc(100dvh-13rem)] min-h-72 flex-col p-4 lg:min-h-96 xl:h-[calc(100dvh-10.5rem)] lg:[&_[role=log]]:max-h-none"
      aria-label={`Conversation with ${username}`}
    >
      <div className="mb-3 flex items-center gap-2">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to conversations"
          className="-ml-1.5 rounded-lg p-1.5 text-ink-muted hover:text-ink lg:hidden"
        >
          <ArrowLeft className="h-5 w-5" aria-hidden />
        </button>
        <h2 className="min-w-0 flex-1 text-sm font-semibold text-ink [overflow-wrap:anywhere]">
          <Link
            prefetch={false}
            href={`/profile?userId=${encodeURIComponent(userId)}`}
            className="flex items-center gap-2 hover:text-ink-accent"
          >
            <UserAvatar
              username={username}
              src={avatar?.avatar}
              avatarCard={avatar?.avatarCard}
              size={28}
            />
            <span translate="no" className="min-w-0">
              {username}
            </span>
          </Link>
        </h2>
        {/* Friends only, like a trade. A phone keeps the room for the name, which leads to the same
            button on the profile. */}
        {canTrade ? (
          <Link
            prefetch={false}
            href={`/battle?friend=${encodeURIComponent(username)}`}
            aria-label={`Challenge ${username} to a battle`}
            title="Challenge to a battle"
            className="btn-ghost tap-area relative shrink-0 !px-2.5 !py-1 text-xs max-sm:hidden"
          >
            <Swords className="h-4 w-4" aria-hidden />
            Battle
          </Link>
        ) : null}
        {canTrade ? (
          <button
            type="button"
            onClick={() => setTrading(true)}
            aria-label={`Propose a trade to ${username}`}
            title="Propose a trade"
            className="btn-ghost tap-area relative shrink-0 !px-2.5 !py-1 text-xs"
          >
            <ArrowLeftRight className="h-4 w-4" aria-hidden />
            <span className="max-sm:hidden">Trade</span>
          </button>
        ) : null}
        <BlockPlayerButton
          userId={userId}
          username={username}
          blocked={blocked}
          context="message"
          onChange={() => void load()}
          className="btn-ghost tap-area relative shrink-0 !px-2.5 !py-1 text-xs max-sm:[&>span]:hidden"
        />
        <ReportButton
          title={`Report ${username}`}
          target={{ context: 'message', userId }}
          className="btn-ghost tap-area relative shrink-0 !px-2.5 !py-1 text-xs max-sm:[&>span]:hidden"
        />
      </div>
      <div className="relative -mx-4 mb-3 flex min-h-0 flex-1 flex-col">
        {unseen ? <NewMessagesButton onClick={jumpToEnd} /> : null}
        <div
          ref={logRef}
          onScroll={onLogScroll}
          className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto border-y border-surface-border px-4 py-3 lg:max-h-96 lg:min-h-48 [&>:first-child]:mt-auto"
          role="log"
          tabIndex={0}
          aria-live="polite"
          aria-label="Messages"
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
            <ThreadMessages messages={messages} />
          ) : (
            <p className="mb-auto py-6 text-center text-xs text-ink-muted">
              {opened === 'yes'
                ? `Say hello to ${username}.`
                : opened === 'failed'
                  ? closedReason === null && 'Could not load the messages. Trying again…'
                  : 'Loading…'}
            </p>
          )}
        </div>
      </div>

      {closedReason ? (
        <p className="mb-2 rounded-lg bg-surface-sunken px-3 py-2 text-xs text-ink-muted ring-1 ring-surface-border">
          {closedReason}
        </p>
      ) : null}
      <form onSubmit={send} className="flex gap-2">
        <ShowCardButton
          disabled={isSending || closedReason !== null}
          onShow={(content) => void post(content)}
        />
        <input
          type="text"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          maxLength={1000}
          disabled={closedReason !== null}
          placeholder={`Message ${username}…`}
          aria-label="Message text"
          className="min-w-0 flex-1 rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 text-sm text-ink-body placeholder:text-ink-muted focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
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
      {/* The panel's blur would hold a fixed window inside it. */}
      {trading
        ? createPortal(
            <TradeProposalModal
              receiverId={userId}
              receiverUsername={username}
              onClose={() => setTrading(false)}
              onCreated={(outcome) => {
                setTrading(false);
                const notice = sentOfferNotice(outcome, username);
                notify(notice.message, notice.kind);
                if (outcome === 'ACCEPTED') void refreshPlayer();
              }}
            />,
            document.body,
          )
        : null}
    </section>
  );
}

/**
 * The view as its address asks (`?with=<userId>`).
 * Read in the browser, so the page is built once and answered from the network edge near the
 * player. Needs a <Suspense> above it, whose fallback is this view's own loading outline.
 */
export function MessagesFromAddress() {
  return <MessagesView initialWith={useSearchParams().get('with')?.trim() || null} />;
}
