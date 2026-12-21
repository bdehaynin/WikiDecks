'use client';

/**
 * components/pack-help-context.tsx
 * ---------------------------------------------------------------------------
 * Ties the page's "How does it work?" window to the pack in the middle of
 * the carousel. The window holds an empty slot for "this pack"; the stage
 * panel of the centered pack fills it (through a portal) with what that pack
 * holds: its top pulls, the album, the guarantee and its odds. The panel
 * owns that data (a themed pack fetches its own cards), so it draws it, and
 * the page keeps one help window instead of two.
 */

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

interface CenteredPack {
  name: string;
  /** Something inside needs the player, like an album reward to claim. */
  attention: boolean;
}

interface PackHelpValue {
  pack: CenteredPack | null;
  setPack: (pack: CenteredPack | null) => void;
  slot: HTMLElement | null;
  setSlot: (slot: HTMLElement | null) => void;
}

const PackHelpContext = createContext<PackHelpValue | null>(null);

export function PackHelpProvider({ children }: { children: ReactNode }) {
  const [pack, setPack] = useState<CenteredPack | null>(null);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  return (
    <PackHelpContext.Provider value={{ pack, setPack, slot, setSlot }}>
      {children}
    </PackHelpContext.Provider>
  );
}

/** The centered pack and the window's slot; null outside a provider. */
export function usePackHelp(): PackHelpValue | null {
  return useContext(PackHelpContext);
}

/**
 * Names the centered pack for the help window and, while the window is
 * open, draws `children` in its "this pack" slot. Renders nothing in place.
 */
export function PackHelpContent({
  name,
  attention = false,
  children,
}: {
  name: string;
  attention?: boolean;
  /** Built only while the window is open. */
  children: () => ReactNode;
}) {
  const help = usePackHelp();
  const setPack = help?.setPack;
  useEffect(() => {
    if (!setPack) return;
    setPack({ name, attention });
    return () => setPack(null);
  }, [setPack, name, attention]);
  if (!help?.slot) return null;
  return createPortal(children(), help.slot);
}
