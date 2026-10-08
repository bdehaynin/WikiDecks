/**
 * lib/cosmetics.ts
 * ---------------------------------------------------------------------------
 * Pack-opening cosmetics: play mats and room backgrounds.
 *
 * Two layers: the static style catalogues below (pure CSS class sets keyed
 * by local id — Tailwind cannot generate classes that only exist as
 * database strings, so new `CosmeticItem` rows need a matching entry here
 * to render) and the server catalogue/ownership in `lib/server/cosmetics.ts`.
 * Server ids carry a `mat-` / `room-` prefix; the helpers translate both
 * ways. Signed-in players equip server-side, guests fall back to
 * device-local picks, and `useStageCosmetics` hides the split: the reveal
 * and the settings pickers share one hook.
 */

import { useCallback, useEffect, useState } from 'react';
import { useSession } from 'next-auth/react';

import { equipCosmetic, getCosmetics } from './api-client';

export const MAT_STORAGE_KEY = 'wikidecks:mat';
export const BACKGROUND_STORAGE_KEY = 'wikidecks:background';

export interface PlayMat {
  id: string;
  name: string;
  blurb: string;
  /** Surface classes for the mat beneath the card stack. */
  surface: string;
  /** Trim/rail classes around the surface. */
  rail: string;
}

export interface RoomBackground {
  id: string;
  name: string;
  /** Backdrop classes for the whole reveal stage. */
  backdrop: string;
}

export const PLAY_MATS: readonly PlayMat[] = [
  {
    id: 'default-felt',
    name: 'Default Felt',
    blurb: 'Tournament green, broken in just right.',
    surface: 'bg-[radial-gradient(ellipse_at_center,#14532d_0%,#052e16_70%)]',
    rail: 'ring-emerald-900 border-emerald-800',
  },
  {
    id: 'neon-cyberpunk',
    name: 'Neon Cyberpunk',
    blurb: 'Rain-slick grid, magenta overdrive.',
    surface:
      'bg-[linear-gradient(rgba(255,45,120,0.12)_1px,transparent_1px),linear-gradient(90deg,rgba(45,212,255,0.14)_1px,transparent_1px),linear-gradient(180deg,#0b0620_0%,#1b0b2e_60%,#2b0a3d_100%)] bg-[size:28px_28px,28px_28px,auto]',
    rail: 'ring-fuchsia-500/60 border-fuchsia-400/40 shadow-[0_0_30px_-5px_rgba(255,45,120,0.5)]',
  },
  {
    id: 'royal-velvet',
    name: 'Royal Velvet',
    blurb: 'Burgundy pile with brass rails.',
    surface: 'bg-[radial-gradient(ellipse_at_center,#7f1d1d_0%,#450a0a_75%)]',
    rail: 'ring-amber-500/60 border-amber-600/50',
  },
  {
    id: 'holographic-wood',
    name: 'Holographic Wood',
    blurb: 'Walnut grain under a holo sheen.',
    surface:
      'bg-[repeating-linear-gradient(93deg,#3f2a1d_0_14px,#4a3122_14px_16px,#33231a_16px_30px),linear-gradient(115deg,transparent_40%,rgba(190,160,255,0.18)_50%,transparent_60%)]',
    rail: 'ring-amber-200/50 border-amber-100/30',
  },
] as const;

export const ROOM_BACKGROUNDS: readonly RoomBackground[] = [
  {
    id: 'arena-night',
    name: 'Arena Night',
    backdrop: 'bg-[radial-gradient(ellipse_at_top,#1e1b4b_0%,#020617_65%)]',
  },
  {
    id: 'spotlight',
    name: 'Spotlight',
    backdrop: 'bg-[radial-gradient(ellipse_at_center,#374151_0%,#030712_70%)]',
  },
  {
    id: 'deep-space',
    name: 'Deep Space',
    backdrop: 'bg-[radial-gradient(ellipse_at_bottom,#4c1d95_0%,#020617_70%)]',
  },
] as const;

export const DEFAULT_MAT_ID = 'default-felt';
export const DEFAULT_BACKGROUND_ID = 'arena-night';

export function matById(id: string | null | undefined): PlayMat {
  return PLAY_MATS.find((mat) => mat.id === id) ?? PLAY_MATS[0]!;
}

export function backgroundById(id: string | null | undefined): RoomBackground {
  return ROOM_BACKGROUNDS.find((room) => room.id === id) ?? ROOM_BACKGROUNDS[0]!;
}

export function parseMatId(raw: string | null | undefined): string {
  return matById(typeof raw === 'string' ? raw : null).id;
}

export function parseBackgroundId(raw: string | null | undefined): string {
  return backgroundById(typeof raw === 'string' ? raw : null).id;
}

function readKey(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeKey(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Private-mode quota errors must not break the reveal.
  }
}

/** Currently equipped mat id, live across tabs via the storage event. */
export function useSelectedMat(): [PlayMat, (id: string) => void] {
  const [id, setId] = useState(DEFAULT_MAT_ID);
  useEffect(() => {
    setId(parseMatId(readKey(MAT_STORAGE_KEY)));
    const onStorage = (event: StorageEvent) => {
      if (event.key === MAT_STORAGE_KEY) setId(parseMatId(event.newValue));
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  const select = useCallback((next: string) => {
    setId(parseMatId(next));
    writeKey(MAT_STORAGE_KEY, parseMatId(next));
  }, []);
  return [matById(id), select];
}

/** Currently equipped room background, live across tabs. */
export function useSelectedBackground(): [RoomBackground, (id: string) => void] {
  const [id, setId] = useState(DEFAULT_BACKGROUND_ID);
  useEffect(() => {
    setId(parseBackgroundId(readKey(BACKGROUND_STORAGE_KEY)));
    const onStorage = (event: StorageEvent) => {
      if (event.key === BACKGROUND_STORAGE_KEY) setId(parseBackgroundId(event.newValue));
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  const select = useCallback((next: string) => {
    setId(parseBackgroundId(next));
    writeKey(BACKGROUND_STORAGE_KEY, parseBackgroundId(next));
  }, []);
  return [backgroundById(id), select];
}

/** Server catalogue id for a local mat id (`default-felt` → `mat-default-felt`). */
export function serverMatId(localId: string): string {
  return `mat-${parseMatId(localId)}`;
}

/** Server catalogue id for a local background id. */
export function serverRoomId(localId: string): string {
  return `room-${parseBackgroundId(localId)}`;
}

/** Local id for a server catalogue id (`mat-neon-cyberpunk` → `neon-cyberpunk`). */
export function localMatId(serverId: string | null | undefined): string {
  return parseMatId(
    typeof serverId === 'string' && serverId.startsWith('mat-') ? serverId.slice(4) : serverId,
  );
}

/** Local id for a server room id. */
export function localRoomId(serverId: string | null | undefined): string {
  return parseBackgroundId(
    typeof serverId === 'string' && serverId.startsWith('room-') ? serverId.slice(5) : serverId,
  );
}

export type StageSource = 'server' | 'local';

/**
 * Stage cosmetics with one owner: signed-in players read and write the
 * server slots (falling back to local picks until the fetch lands and when
 * it fails); guests use device-local picks only. Both the reveal rails and
 * the settings pickers share this hook, so equipping anywhere reflects
 * everywhere.
 */
export function useStageCosmetics(): {
  mat: PlayMat;
  room: RoomBackground;
  source: StageSource;
  selectMat: (localId: string) => void;
  selectRoom: (localId: string) => void;
} {
  const { data: session, status } = useSession();
  const [localMat, selectLocalMat] = useSelectedMat();
  const [localRoom, selectLocalRoom] = useSelectedBackground();
  const [server, setServer] = useState<{ matId: string | null; roomBgId: string | null } | null>(
    null,
  );

  const signedIn = Boolean(session?.user);
  const settled = status !== 'loading';

  useEffect(() => {
    if (!settled || !signedIn) {
      setServer(null);
      return;
    }
    let cancelled = false;
    void getCosmetics()
      .then((state) => {
        if (!cancelled) setServer(state.equipped);
      })
      .catch(() => {
        if (!cancelled) setServer(null);
      });
    return () => {
      cancelled = true;
    };
  }, [settled, signedIn]);

  const selectMat = useCallback(
    (localId: string) => {
      selectLocalMat(localId);
      if (!(settled && signedIn)) return;
      const serverId = serverMatId(localId);
      // Optimistic: the rail reflects the pick immediately. A rejection
      // (unowned, PRO-gated) keeps the local preview — the server truth
      // returns on next mount — so a failed equip never blanks the stage.
      setServer((current) => ({ matId: serverId, roomBgId: current?.roomBgId ?? null }));
      void equipCosmetic('mat', serverId).catch(() => setServer(null));
    },
    [settled, signedIn, selectLocalMat],
  );

  const selectRoom = useCallback(
    (localId: string) => {
      selectLocalRoom(localId);
      if (!(settled && signedIn)) return;
      const serverId = serverRoomId(localId);
      setServer((current) => ({ matId: current?.matId ?? null, roomBgId: serverId }));
      void equipCosmetic('room', serverId).catch(() => setServer(null));
    },
    [settled, signedIn, selectLocalRoom],
  );

  if (settled && signedIn && server) {
    return {
      mat: matById(localMatId(server.matId)),
      room: backgroundById(localRoomId(server.roomBgId)),
      source: 'server',
      selectMat,
      selectRoom,
    };
  }
  return { mat: localMat, room: localRoom, source: 'local', selectMat, selectRoom };
}
