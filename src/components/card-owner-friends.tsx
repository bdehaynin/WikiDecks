'use client';
import { useState } from 'react';
import { getFriendsWithCard, errorMessage } from '@/lib/api-client';
import dynamic from 'next/dynamic';
const TradeProposalModal = dynamic(() =>
  import('./trade-proposal-modal').then((m) => m.TradeProposalModal),
);

export function CardOwnerFriends({ cardId, disabled }: { cardId: string; disabled: boolean }) {
  const [friends, setFriends] = useState<Array<{
    userId: string;
    username: string;
    userCardId: string;
  }> | null>(null);
  const [selected, setSelected] = useState('');
  const [target, setTarget] = useState<{ userId: string; username: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function load() {
    setBusy(true);
    setError('');
    try {
      const result = await getFriendsWithCard(cardId);
      setFriends(result.friends);
      setSelected(result.friends[0]?.userId ?? '');
    } catch (e) {
      setError(errorMessage(e, 'Could not find friends with this card.'));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-2 border-t border-surface-border pt-3">
      <button className="btn-ghost" disabled={busy || disabled} onClick={() => void load()}>
        {busy ? 'Finding friends…' : 'Trade with a friend who owns this card'}
      </button>
      {error ? (
        <p role="alert" className="text-xs text-red-300">
          {error}
        </p>
      ) : null}
      {friends ? (
        <>
          <p className="text-xs text-slate-400">{friends.length} friends have an available copy.</p>
          {friends.length ? (
            <div className="flex flex-wrap gap-2">
              <select
                aria-label="Friend to trade with"
                className="rounded-lg bg-surface-sunken p-2 text-sm text-white"
                value={selected}
                onChange={(e) => setSelected(e.target.value)}
              >
                {friends.map((f) => (
                  <option key={f.userId} value={f.userId}>
                    {f.username}
                  </option>
                ))}
              </select>
              <button
                className="btn-primary"
                disabled={disabled}
                onClick={() => setTarget(friends.find((f) => f.userId === selected) ?? null)}
              >
                Choose cards to trade
              </button>
              <button
                className="btn-ghost"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(friends.map((f) => f.username).join('\n'));
                  } catch {
                    setError('Could not copy the friend list.');
                  }
                }}
              >
                Copy friend list
              </button>
            </div>
          ) : null}
        </>
      ) : null}
      {target ? (
        <TradeProposalModal
          receiverId={target.userId}
          receiverUsername={target.username}
          onClose={() => setTarget(null)}
          onCreated={() => setTarget(null)}
        />
      ) : null}
    </div>
  );
}
