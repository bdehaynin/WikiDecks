'use client';

/**
 * components/use-battle-sounds.ts
 * ---------------------------------------------------------------------------
 * Plays the battle sounds from what changed on screen: a battle opened again
 * later stays silent, and so does one the player only watches load.
 */

import { useEffect, useRef } from 'react';

import { playBattleSound, warmBattleSounds, type BattleSound } from '@/lib/audio';
import { wonParty } from '@/lib/party-result';
import type { BattleView, PartyView } from '@/lib/wiki-battle';

/** The sound for a step of a 1v1 battle, if it has one. */
export function battleSound(
  before: BattleView,
  after: BattleView,
  userId: string,
): BattleSound | null {
  if (before.status === 'active' && after.status === 'completed' && after.winnerId === userId)
    return 'battleWin';
  if (after.history.length > before.history.length)
    return (after.history.at(-1)?.damage ?? 0) > 0 ? 'battleHit' : null;
  const pending = after.pending;
  const answered = pending?.answers.length ?? 0;
  if (!pending || pending.attackerId === userId || answered === 0) return null;
  const known = before.pending?.cardId === pending.cardId ? before.pending.answers.length : 0;
  if (answered <= known) return null;
  const last = pending.answers[answered - 1]!;
  return last.submitted === last.correctOption ? 'battleRight' : 'battleWrong';
}

/** The sound for a step of a group battle, if it has one. */
export function partySound(
  before: PartyView,
  after: PartyView,
  userId: string,
): BattleSound | null {
  if (before.phase === after.phase) return null;
  if (after.phase === 'finished') return wonParty(after.ranking, userId) ? 'battleWin' : null;
  if (after.phase !== 'reveal' || !after.reveal) return null;
  return after.myAnswer === after.reveal.correctOption ? 'battleRight' : 'battleWrong';
}

function useSounds<T>(
  view: T | null,
  userId: string,
  pick: typeof battleSound | typeof partySound,
) {
  const before = useRef<T | null>(null);
  useEffect(() => warmBattleSounds(), []);
  useEffect(() => {
    const last = before.current;
    before.current = view;
    if (!last || !view || last === view) return;
    const sound = (pick as (a: T, b: T, id: string) => BattleSound | null)(last, view, userId);
    if (sound) void playBattleSound(sound);
  }, [view, userId, pick]);
}

export function useBattleSounds(view: BattleView | null, userId: string): void {
  useSounds(view, userId, battleSound);
}

export function usePartySounds(view: PartyView | null, userId: string): void {
  useSounds(view, userId, partySound);
}
