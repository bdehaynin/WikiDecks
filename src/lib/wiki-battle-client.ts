import { request } from '@/lib/api-client';
import type { BattleView, PartyView } from '@/lib/wiki-battle';
import type { BattleAction, PartyAction, battleHub } from '@/lib/server/wiki-battles';

export type BattleHub = Awaited<ReturnType<typeof battleHub>>;

/** What the Battle page reads first, which it asks for early (`askEarlyScript`). */
export const BATTLES_PATH = '/api/battles';

export function battleRequest<T>(path: string, body?: unknown, method = 'PATCH'): Promise<T> {
  return request<T>(
    path,
    body
      ? {
          method,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
      : undefined,
  );
}

export const readBattle = (id: string) =>
  battleRequest<BattleView>(`/api/battles/${encodeURIComponent(id)}`);
export const updateBattle = (id: string, action: BattleAction) =>
  battleRequest<BattleView>(`/api/battles/${encodeURIComponent(id)}`, action);
export const readParty = (code: string) =>
  battleRequest<PartyView>(`/api/parties/${encodeURIComponent(code)}`);
export const updateParty = (code: string, action: PartyAction) =>
  battleRequest<PartyView>(`/api/parties/${encodeURIComponent(code)}`, action);
/** Another game with the same players: the new group's code, whoever opened it. */
export const playPartyAgain = (code: string) =>
  battleRequest<{ code: string }>('/api/parties', { again: code }, 'POST');
