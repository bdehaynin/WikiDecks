'use client';

/**
 * components/battle-rooms-view.tsx
 * ---------------------------------------------------------------------------
 * Multiplayer group battles: create a lobby (join code), join by code,
 * invite players, ready up, launch, answer simultaneous rounds and read
 * the placement board.
 *
 * Rooms poll while open so launches, answers and leaderboards land without
 * refreshing. Everything score-bearing runs server-side; this view only
 * renders state and collects inputs.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useSession } from 'next-auth/react';
import { Crown, DoorOpen, Flag, Loader2, Play, Trophy, UserPlus } from 'lucide-react';

import {
  answerBattleRound,
  answerRoomInvite,
  cancelBattleRoom,
  createBattleRoom,
  errorMessage,
  getBattleRoom,
  inviteToBattleRoom,
  joinBattleRoom,
  launchBattleRoom,
  listBattleRooms,
  lookupPlayer,
  setRoomReady,
  type CollectionCard,
  type RoomView,
} from '@/lib/api-client';
import { getWholeCollection } from '@/lib/whole-collection';
import { cn } from '@/lib/cn';
import { useVisiblePolling } from '@/lib/use-visible-polling';

import { useToast } from './toast-provider';

const POLL_MS = 10_000;

export function BattleRoomsView() {
  const { data: session, status } = useSession();
  const { notify } = useToast();

  const [directory, setDirectory] = useState<Awaited<ReturnType<typeof listBattleRooms>> | null>(
    null,
  );
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setDirectory(await listBattleRooms());
    } catch (cause) {
      notify(errorMessage(cause, 'Could not load battle rooms.'));
    }
  }, [notify]);

  useEffect(() => {
    if (status === 'authenticated') void load();
  }, [status, load]);

  if (status !== 'authenticated' || !session?.user) return null;

  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-2">
        <CreateRoomCard
          onCreated={(roomId) => {
            void load();
            setOpenId(roomId);
          }}
        />
        <JoinRoomCard
          onJoined={(roomId) => {
            void load();
            setOpenId(roomId);
          }}
        />
      </div>

      {directory && directory.invites.length > 0 ? (
        <InvitesPanel invites={directory.invites} onChanged={() => void load()} />
      ) : null}

      {directory && directory.mine.length > 0 ? (
        <section aria-label="My rooms" className="panel space-y-2 p-4">
          <h3 className="text-xs font-medium uppercase tracking-wider text-slate-500">
            My rooms ({directory.mine.length})
          </h3>
          <ul className="grid gap-2 sm:grid-cols-2">
            {directory.mine.map((room) => (
              <li key={room.id}>
                <button
                  type="button"
                  onClick={() => setOpenId(room.id)}
                  className="flex w-full items-center gap-2 rounded-lg bg-surface-sunken px-3 py-2 text-left ring-1 ring-surface-border transition-colors hover:border-slate-500"
                >
                  <span className="font-mono text-sm font-bold tabular-nums text-ink">
                    {room.code}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-xs text-ink-muted">
                    {room.status} · {room.members}/15
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {openId ? (
        <RoomBoard roomId={openId} onChanged={() => void load()} onClose={() => setOpenId(null)} />
      ) : null}
    </div>
  );
}

function useUnlockedCards() {
  const [cards, setCards] = useState<CollectionCard[]>([]);
  useEffect(() => {
    let cancelled = false;
    void getWholeCollection()
      .then((all) => {
        if (!cancelled) setCards(all.filter((card) => !card.inAuction));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  return cards;
}

function CopyPicker({
  cards,
  value,
  onPick,
  label,
}: {
  cards: CollectionCard[];
  value: string;
  onPick: (id: string) => void;
  label: string;
}) {
  return (
    <div>
      <span className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-ink-muted">
        {label}
      </span>
      <select
        value={value}
        onChange={(event) => onPick(event.target.value)}
        aria-label={label}
        className="w-full rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 text-sm text-ink-body focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
      >
        <option value="">Pick a card…</option>
        {cards.map((card) => (
          <option key={card.userCardId} value={card.userCardId}>
            {card.displayTitle} · {card.rarityLabel} · {card.atk}/{card.def}
          </option>
        ))}
      </select>
    </div>
  );
}

function CreateRoomCard({ onCreated }: { onCreated: (roomId: string) => void }) {
  const { notify } = useToast();
  const cards = useUnlockedCards();
  const [copyId, setCopyId] = useState('');
  const [isWorking, setIsWorking] = useState(false);

  async function create() {
    if (!copyId || isWorking) return;
    setIsWorking(true);
    try {
      const result = await createBattleRoom(copyId);
      notify(`Lobby ${result.code} open - share the code.`, 'success');
      setCopyId('');
      onCreated(result.roomId);
    } catch (cause) {
      notify(errorMessage(cause, 'Could not create the room.'));
    } finally {
      setIsWorking(false);
    }
  }

  return (
    <section aria-label="Create a room" className="panel space-y-3 p-4">
      <h3 className="inline-flex items-center gap-2 text-sm font-semibold text-ink">
        <Crown className="h-4 w-4 text-amber-400" aria-hidden />
        Host a group battle
      </h3>
      <CopyPicker cards={cards} value={copyId} onPick={setCopyId} label="Your card" />
      <button
        type="button"
        onClick={() => void create()}
        disabled={!copyId || isWorking}
        className="btn-primary w-full"
      >
        {isWorking ? (
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
        ) : (
          <DoorOpen className="h-4 w-4" aria-hidden />
        )}
        Create room (up to 15 players)
      </button>
    </section>
  );
}

function JoinRoomCard({ onJoined }: { onJoined: (roomId: string) => void }) {
  const { notify } = useToast();
  const cards = useUnlockedCards();
  const [code, setCode] = useState('');
  const [copyId, setCopyId] = useState('');
  const [isWorking, setIsWorking] = useState(false);

  async function join() {
    if (!code.trim() || !copyId || isWorking) return;
    setIsWorking(true);
    try {
      const result = await joinBattleRoom(code, copyId);
      notify('You joined the lobby. Select Ready when you want to play.', 'success');
      setCode('');
      setCopyId('');
      onJoined(result.roomId);
    } catch (cause) {
      notify(errorMessage(cause, 'Could not join the room.'));
    } finally {
      setIsWorking(false);
    }
  }

  return (
    <section aria-label="Join a room" className="panel space-y-3 p-4">
      <h3 className="inline-flex items-center gap-2 text-sm font-semibold text-ink">
        <DoorOpen className="h-4 w-4 text-blue-400" aria-hidden />
        Join with a code
      </h3>
      <div>
        <span className="mb-1 block text-[11px] font-medium uppercase tracking-wider text-ink-muted">
          Room code
        </span>
        <input
          type="text"
          value={code}
          onChange={(event) => setCode(event.target.value.toUpperCase())}
          placeholder="WK-XXXX"
          aria-label="Room code"
          maxLength={7}
          className="w-full rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 font-mono text-sm uppercase tabular-nums text-ink-body placeholder:text-slate-600 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
        />
      </div>
      <CopyPicker cards={cards} value={copyId} onPick={setCopyId} label="Your card" />
      <button
        type="button"
        onClick={() => void join()}
        disabled={!code.trim() || !copyId || isWorking}
        className="btn-primary w-full"
      >
        {isWorking ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
        Join lobby
      </button>
    </section>
  );
}

function InvitesPanel({
  invites,
  onChanged,
}: {
  invites: Array<{ id: string; roomCode: string; inviter: string; status: string }>;
  onChanged: () => void;
}) {
  const { notify } = useToast();
  const cards = useUnlockedCards();
  const [copyId, setCopyId] = useState('');

  async function answer(inviteId: string, accept: boolean) {
    try {
      await answerRoomInvite(inviteId, accept, accept ? copyId || undefined : undefined);
      notify(accept ? 'You joined the lobby.' : 'Invite declined.', 'success');
      onChanged();
    } catch (cause) {
      notify(errorMessage(cause, 'Could not answer the invite.'));
    }
  }

  return (
    <section aria-label="Room invites" className="panel space-y-2 p-4">
      <h3 className="text-xs font-medium uppercase tracking-wider text-slate-500">
        Invites ({invites.length})
      </h3>
      <CopyPicker cards={cards} value={copyId} onPick={setCopyId} label="Card to use" />
      <ul className="space-y-2">
        {invites.map((invite) => (
          <li
            key={invite.id}
            className="flex flex-wrap items-center gap-2 rounded-lg bg-surface-sunken px-3 py-2 ring-1 ring-surface-border"
          >
            <span className="min-w-0 flex-1 text-sm text-ink-body">
              <span className="font-semibold text-ink">{invite.inviter}</span> → lobby{' '}
              <span className="font-mono tabular-nums">{invite.roomCode}</span>
            </span>
            <button
              type="button"
              onClick={() => void answer(invite.id, true)}
              disabled={!copyId}
              title={!copyId ? 'Pick a card above first' : undefined}
              className="btn-primary !px-3 !py-1.5 text-xs"
            >
              Accept
            </button>
            <button
              type="button"
              onClick={() => void answer(invite.id, false)}
              className="btn-ghost !px-3 !py-1.5 text-xs"
            >
              Decline
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function RoomBoard({
  roomId,
  onChanged,
  onClose,
}: {
  roomId: string;
  onChanged: () => void;
  onClose: () => void;
}) {
  const { data: session } = useSession();
  const { notify } = useToast();
  const [view, setView] = useState<RoomView | null>(null);
  const [answers, setAnswers] = useState<Record<number, number>>({});
  const [isWorking, setIsWorking] = useState(false);
  const [inviteName, setInviteName] = useState('');

  const userId = session?.user?.id ?? null;

  // One toast per run of failures, not one every poll, and a way out when the
  // very first load fails instead of a spinner that never stops.
  const failingRef = useRef(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const load = useCallback(async () => {
    try {
      const result = await getBattleRoom(roomId);
      setView(result.view);
      failingRef.current = false;
      setLoadFailed(false);
    } catch (cause) {
      if (!failingRef.current) notify(errorMessage(cause, 'Could not load the room.'));
      failingRef.current = true;
      setLoadFailed(true);
    }
  }, [roomId, notify]);

  useVisiblePolling(
    load,
    POLL_MS,
    !['COMPLETED', 'CANCELLED', 'DECLINED'].includes(view?.status ?? ''),
  );

  useEffect(() => {
    setAnswers({});
  }, [view?.round?.index]);

  if (!view && loadFailed) {
    return (
      <div className="panel flex h-40 flex-col items-center justify-center gap-3 text-center">
        <p className="text-sm text-ink-muted">This room could not be loaded.</p>
        <div className="flex gap-2">
          <button type="button" className="btn-ghost" onClick={() => void load()}>
            Try again
          </button>
          <button type="button" className="btn-ghost" onClick={onClose}>
            Back
          </button>
        </div>
      </div>
    );
  }

  if (!view || !userId) {
    return (
      <div className="panel flex h-40 items-center justify-center" aria-busy="true">
        <Loader2 className="h-5 w-5 animate-spin text-slate-500" aria-hidden />
      </div>
    );
  }

  const me = view.members.find((member) => member.userId === userId);
  const round = view.round;

  async function act(label: string, task: () => Promise<unknown>) {
    if (isWorking) return;
    setIsWorking(true);
    try {
      await task();
      await load();
      onChanged();
    } catch (cause) {
      notify(errorMessage(cause, label));
    } finally {
      setIsWorking(false);
    }
  }

  async function submitAnswers() {
    if (!round || isWorking) return;
    const picked = round.questions.map((_, index) => answers[index]);
    if (picked.some((entry) => entry === undefined)) {
      notify('Answer every question first.');
      return;
    }
    setIsWorking(true);
    try {
      const result = await answerBattleRound(roomId, picked as number[], round.index);
      notify(
        result.completed
          ? `Battle complete - +${result.points} this round, score ${result.score}.`
          : `+${result.points} points (score ${result.score}).`,
        'success',
      );
      setAnswers({});
      await load();
      onChanged();
    } catch (cause) {
      notify(errorMessage(cause, 'Could not submit answers.'));
    } finally {
      setIsWorking(false);
    }
  }

  async function invite() {
    const name = inviteName.trim();
    if (!name) return;
    try {
      const player = await lookupPlayer(name);
      await inviteToBattleRoom(roomId, player.id);
      notify(`Invited ${player.username}.`, 'success');
      setInviteName('');
    } catch (cause) {
      notify(errorMessage(cause, 'Could not invite.'));
    }
  }

  return (
    <section aria-label={`Room ${view.code}`} className="panel space-y-4 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="font-mono text-lg font-bold tabular-nums text-ink">{view.code}</h2>
        <span className="rounded-full bg-surface-sunken px-2 py-0.5 text-[11px] uppercase tracking-wider text-ink-muted ring-1 ring-inset ring-surface-border">
          {view.status} · {view.members.length}/15
        </span>
        <button type="button" onClick={onClose} className="btn-ghost ml-auto !px-3 !py-1.5 text-xs">
          Close
        </button>
      </div>

      {/* Roster */}
      <ul className="grid gap-2 sm:grid-cols-2">
        {view.members.map((member) => (
          <li
            key={member.userId}
            className="flex items-center gap-2 rounded-lg bg-surface-sunken px-3 py-2 ring-1 ring-surface-border"
          >
            <span className="min-w-0 flex-1 truncate text-sm text-ink-body">
              {member.username}
              {member.isHost ? (
                <span className="ml-1 text-[11px] text-amber-700 dark:text-amber-300">(host)</span>
              ) : null}
            </span>
            {view.status === 'LOBBY' ? (
              <span
                className={cn(
                  'text-[11px]',
                  member.ready ? 'text-emerald-700 dark:text-emerald-300' : 'text-slate-500',
                )}
              >
                {member.ready ? 'Ready' : 'Not ready'}
              </span>
            ) : (
              <span className="font-mono text-xs tabular-nums text-amber-700 dark:text-amber-300">
                {member.score} pts
              </span>
            )}
          </li>
        ))}
      </ul>

      {/* Lobby controls */}
      {view.status === 'LOBBY' && view.isMember ? (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() =>
              void act('Could not update readiness.', () =>
                setRoomReady(roomId, !(me?.ready ?? false)),
              )
            }
            className="btn-ghost"
          >
            <Flag className="h-4 w-4" aria-hidden />
            {me?.ready ? 'Unready' : 'Ready'}
          </button>
          {view.isHost ? (
            <>
              <button
                type="button"
                onClick={() => void act('Could not launch.', () => launchBattleRoom(roomId))}
                className="btn-primary"
              >
                <Play className="h-4 w-4" aria-hidden />
                Launch battle
              </button>
              <button
                type="button"
                onClick={() =>
                  void act('Could not cancel.', () =>
                    cancelBattleRoom(roomId).then(() => onClose()),
                  )
                }
                className="btn-ghost"
              >
                Cancel room
              </button>
            </>
          ) : null}
        </div>
      ) : null}

      {/* Invite (lobby, members) */}
      {view.status === 'LOBBY' && view.isMember ? (
        <div className="flex gap-2">
          <input
            type="text"
            value={inviteName}
            onChange={(event) => setInviteName(event.target.value)}
            placeholder="Invite username…"
            aria-label="Invite username"
            className="min-w-0 flex-1 rounded-lg border border-surface-border bg-surface-sunken px-3 py-2 text-sm text-ink-body placeholder:text-slate-600 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
          />
          <button
            type="button"
            onClick={() => void invite()}
            disabled={!inviteName.trim()}
            className="btn-ghost"
          >
            <UserPlus className="h-4 w-4" aria-hidden />
            Invite
          </button>
        </div>
      ) : null}

      {/* Live round */}
      {view.status === 'ACTIVE' && round ? (
        <div className="space-y-3 rounded-xl bg-surface-sunken p-4 ring-1 ring-surface-border">
          <h3 className="text-sm font-semibold text-ink">
            Round {round.index + 1}/{round.rounds}
            {round.attackCard ? (
              <span className="ml-2 text-xs font-normal text-ink-muted">
                on {round.attackCard.displayTitle} · {round.answersIn}/{round.answersNeeded}{' '}
                answered
              </span>
            ) : null}
          </h3>
          {round.answered ? (
            <p className="text-center text-xs text-ink-muted" aria-live="polite">
              Answer submitted. Waiting for the other players…
            </p>
          ) : (
            <>
              <ol className="space-y-3">
                {round.questions.map((question, index) => (
                  <li key={question.id}>
                    <p className="text-sm text-ink-body">
                      {index + 1}. {question.prompt}
                    </p>
                    <div className="mt-1.5 grid gap-1.5 sm:grid-cols-2">
                      {question.options.map((option, optionIndex) => (
                        <label
                          key={optionIndex}
                          className={cn(
                            'flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm ring-1 ring-inset transition-colors',
                            answers[index] === optionIndex
                              ? 'bg-blue-500/15 text-blue-900 ring-blue-500/60 dark:text-white'
                              : 'bg-surface-raised/40 hover:bg-surface-raised/70 text-ink-secondary ring-transparent',
                          )}
                        >
                          <input
                            type="radio"
                            name={`room-q-${roomId}-${round.index}-${index}`}
                            checked={answers[index] === optionIndex}
                            onChange={() =>
                              setAnswers((current) => ({ ...current, [index]: optionIndex }))
                            }
                            className="accent-blue-500"
                          />
                          {option}
                        </label>
                      ))}
                    </div>
                  </li>
                ))}
              </ol>
              <button
                type="button"
                onClick={() => void submitAnswers()}
                disabled={isWorking}
                className="btn-primary w-full"
              >
                {isWorking ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                Submit answers
              </button>
            </>
          )}
        </div>
      ) : null}

      {/* Final board */}
      {view.status === 'COMPLETED' ? (
        <div className="space-y-2">
          <h3 className="inline-flex items-center gap-1.5 text-sm font-semibold text-ink">
            <Trophy className="h-4 w-4 text-amber-400" aria-hidden />
            Final standings
          </h3>
          <ol className="divide-y divide-surface-border rounded-xl bg-surface-sunken ring-1 ring-surface-border">
            {view.leaderboard.map((entry) => (
              <li key={entry.userId} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                <span className="w-8 shrink-0 font-mono tabular-nums text-ink-muted">
                  #{entry.place}
                </span>
                <span className="min-w-0 flex-1 truncate text-ink-body">
                  {entry.username}
                  {entry.userId === userId ? ' (you)' : ''}
                </span>
                <span className="font-mono tabular-nums text-ink-muted">{entry.score} pts</span>
                <span className="font-mono tabular-nums text-amber-700 dark:text-amber-300">
                  +{entry.payout ?? 0}
                </span>
              </li>
            ))}
          </ol>
        </div>
      ) : null}
    </section>
  );
}
