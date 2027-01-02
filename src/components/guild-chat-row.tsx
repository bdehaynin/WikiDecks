'use client';

/**
 * components/guild-chat-row.tsx
 * ---------------------------------------------------------------------------
 * The player's guild over a list of friends: one tap posts there what the friends would get.
 * Nothing for a guild of one.
 */

import { useEffect, useState } from 'react';
import { Users } from 'lucide-react';

import { errorMessage, getMyGuild, postGuildMessage, type MyGuild } from '@/lib/api-client';

import { useToast } from './toast-provider';

export function GuildChatRow({
  content,
  sentLabel,
  sent,
  onSent,
}: {
  /** The message: a link the chat draws as what it leads to. */
  content: string;
  sentLabel: string;
  sent: boolean;
  onSent: (sent: boolean) => void;
}) {
  const { notify } = useToast();
  const [guild, setGuild] = useState<MyGuild | null>(null);
  useEffect(() => {
    let stale = false;
    getMyGuild()
      .then(({ guild: mine }) => {
        if (!stale) setGuild(mine);
      })
      .catch(() => undefined);
    return () => {
      stale = true;
    };
  }, []);
  if (!guild || (guild.playerCount ?? guild.memberCount) < 2) return null;
  async function tell(guildId: string) {
    onSent(true);
    try {
      await postGuildMessage(guildId, content);
    } catch (cause) {
      onSent(false);
      notify(errorMessage(cause, 'Could not post in your guild chat.'));
    }
  }
  return (
    <button
      type="button"
      disabled={sent}
      onClick={() => void tell(guild.id)}
      className="btn-ghost w-full shrink-0 !justify-start"
    >
      <Users className="h-4 w-4 shrink-0" aria-hidden />
      <span translate="no" className="min-w-0 flex-1 truncate text-left">
        {guild.name}
      </span>
      <span className="shrink-0 text-xs text-ink-muted">{sent ? sentLabel : 'Guild chat'}</span>
    </button>
  );
}
