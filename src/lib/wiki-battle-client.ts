import type { BattleView, PartyView } from '@/lib/wiki-battle';
import type { BattleAction, PartyAction, battleHub } from '@/lib/server/wiki-battles';

export type BattleHub = Awaited<ReturnType<typeof battleHub>>;

export async function battleRequest<T>(path: string, body?: unknown, method = 'PATCH'): Promise<T> {
  const response = await fetch(path, {
    cache: 'no-store',
    ...(body
      ? {
          method,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
      : {}),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? 'Could not load battle.');
  return result as T;
}

export const readBattle = (id: string) =>
  battleRequest<BattleView>(`/api/battles/${encodeURIComponent(id)}`);
export const updateBattle = (id: string, action: BattleAction) =>
  battleRequest<BattleView>(`/api/battles/${encodeURIComponent(id)}`, action);
export const readParty = (code: string) =>
  battleRequest<PartyView>(`/api/parties/${encodeURIComponent(code)}`);
export const updateParty = (code: string, action: PartyAction) =>
  battleRequest<PartyView>(`/api/parties/${encodeURIComponent(code)}`, action);
