'use client';
import { createContext, useContext, useEffect, useState, useRef } from 'react';
import { useSession } from 'next-auth/react';
import { getTagColors, saveTagColor } from '@/lib/api-client';
const TagColorContext = createContext({
  colors: {} as Record<string, string>,
  saveColor: (name: string, color: string) => saveTagColor(name, color),
});
export function TagColorProvider({ children }: { children: React.ReactNode }) {
  const { data: session } = useSession();
  const userId = session?.user?.id;
  const [state, setState] = useState<{
    userId: string | undefined;
    colors: Record<string, string>;
  }>({ userId: undefined, colors: {} });
  const revisions = useRef(0);
  useEffect(() => {
    const revision = revisions.current;
    let cancelled = false;
    if (!userId) return;
    void getTagColors()
      .then((result) => {
        if (!cancelled)
          setState((prev) => ({
            userId,
            colors: {
              ...result.colors,
              ...(revisions.current !== revision && prev.userId === userId ? prev.colors : {}),
            },
          }));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [userId]);
  const colors = state.userId === userId ? state.colors : {};
  async function saveColor(name: string, color: string) {
    const saved = await saveTagColor(name, color);
    revisions.current += 1;
    setState((prev) => ({
      userId,
      colors: { ...(prev.userId === userId ? prev.colors : {}), [saved.name]: saved.color },
    }));
    return saved;
  }
  return (
    <TagColorContext.Provider value={{ colors, saveColor }}>{children}</TagColorContext.Provider>
  );
}
export function useTagColors() {
  return useContext(TagColorContext);
}
