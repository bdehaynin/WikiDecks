'use client';

/**
 * components/guild-window.tsx
 * ---------------------------------------------------------------------------
 * A guild seen from outside: what it says about itself and who is in it, so
 * that a player knows whom they would play with before joining.
 */

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';

import { errorMessage, getGuild, type GuildDetail } from '@/lib/api-client';
import { formatCount } from '@/lib/format';

import { LoadError } from './load-error';
import { ModalShell } from './modal-shell';
import { profileHref } from './rank-row';
import { UserAvatar } from './user-avatar';

export function GuildWindow({
  id,
  name,
  onClose,
  action,
}: {
  id: string;
  name: string;
  onClose: () => void;
  /** The button that joins it, for a player without a guild. */
  action?: ReactNode;
}) {
  const [guild, setGuild] = useState<GuildDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setError(null);
    getGuild(id)
      .then((answer) => {
        if (!cancelled) setGuild(answer.guild);
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(errorMessage(cause, 'Could not load the guild.'));
      });
    return () => {
      cancelled = true;
    };
  }, [id, attempt]);

  return (
    <ModalShell title={name} onClose={onClose} inContent>
      {error ? (
        <LoadError message={error} onRetry={() => setAttempt((count) => count + 1)} />
      ) : !guild ? (
        <div className="flex justify-center py-10">
          <Loader2 className="h-5 w-5 animate-spin text-ink-muted" aria-hidden />
          <span className="sr-only">Loading the guild</span>
        </div>
      ) : (
        <>
          {guild.description ? (
            <p className="text-sm text-ink-secondary [overflow-wrap:anywhere]">
              {guild.description}
            </p>
          ) : null}
          <Members guild={guild} onLeave={onClose} />
        </>
      )}
      {action}
    </ModalShell>
  );
}

function Members({ guild, onLeave }: { guild: GuildDetail; onLeave: () => void }) {
  // Friends first, then the leader, then those who did the most this month.
  const roster = [...guild.roster].sort(
    (a, b) =>
      Number(b.friend) - Number(a.friend) ||
      Number(b.userId === guild.leaderId) - Number(a.userId === guild.leaderId) ||
      b.monthlyPointsContributed - a.monthlyPointsContributed,
  );
  const hidden = guild.memberCount - roster.length;
  return (
    <section aria-label="Members">
      <ul className="divide-y divide-surface-border">
        {roster.map((member) => {
          const about = [
            member.userId === guild.leaderId ? 'Leader' : null,
            member.friend ? 'Friend' : null,
            member.runByGame ? 'Run by the game' : null,
          ].filter(Boolean);
          return (
            <li key={member.userId} className="flex items-center gap-3 py-2">
              <UserAvatar
                username={member.username}
                src={member.avatar}
                avatarCard={member.avatarCard}
                size={32}
              />
              <Link
                prefetch={false}
                href={profileHref(member.userId)}
                // From a profile to another one, the page stays and the window would too.
                onClick={onLeave}
                translate="no"
                className="tap-area relative min-w-0 truncate text-sm text-ink hover:underline"
              >
                {member.username}
              </Link>
              {about.length ? (
                <span className="ml-auto shrink-0 text-xs text-ink-muted">{about.join(' · ')}</span>
              ) : null}
            </li>
          );
        })}
      </ul>
      {hidden > 0 ? (
        <p className="pt-2 text-xs text-ink-muted">
          {roster.length ? 'And ' : ''}
          {formatCount(hidden, 'player')} with a private profile
        </p>
      ) : null}
    </section>
  );
}
