'use client';
import {
  createContext,
  startTransition,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useSession } from 'next-auth/react';
import { getTagColors, saveTagColor } from '@/lib/api-client';
const TagColorContext = createContext({
  colors: {} as Record<string, string>,
  saveColor: (name: string, color: string) => saveTagColor(name, color),
});
const NO_COLORS: Record<string, string> = {};

export function TagColorProvider({ children }: { children: React.ReactNode }) {
  const { data: session } = useSession();
  const userId = session?.user?.id;
  const [state, setState] = useState<{
    userId: string | undefined;
    colors: Record<string, string>;
  }>({ userId: undefined, colors: {} });
  const revisions = useRef(0);
  useEffect(() => {
    let cancelled = false;
    if (!userId) return;
    const load = () => {
      const revision = revisions.current;
      void getTagColors()
        .then((result) => {
          if (cancelled) return;
          // A transition: see `auth-provider.tsx`.
          startTransition(() =>
            setState((prev) => ({
              userId,
              colors: {
                ...result.colors,
                ...(revisions.current !== revision && prev.userId === userId ? prev.colors : {}),
              },
            })),
          );
        })
        .catch(() => {});
    };
    load();
    window.addEventListener('wikidecks:tags-changed', load);
    return () => {
      window.removeEventListener('wikidecks:tags-changed', load);
      cancelled = true;
    };
  }, [userId]);
  const colors = state.userId === userId ? state.colors : NO_COLORS;
  const saveColor = useCallback(
    async (name: string, color: string) => {
      const saved = await saveTagColor(name, color);
      revisions.current += 1;
      setState((prev) => ({
        userId,
        colors: { ...(prev.userId === userId ? prev.colors : {}), [saved.name]: saved.color },
      }));
      return saved;
    },
    [userId],
  );
  const value = useMemo(() => ({ colors, saveColor }), [colors, saveColor]);
  return <TagColorContext.Provider value={value}>{children}</TagColorContext.Provider>;
}
export function useTagColors() {
  return useContext(TagColorContext);
}
