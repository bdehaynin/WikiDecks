'use client';
import { useEffect } from 'react';
import { useSession } from 'next-auth/react';
import { getUserSettings } from '@/lib/api-client';
import { useArtworkBlur, useBlockedWords } from '@/lib/settings';
import { syncWebPushSubscription } from '@/lib/web-push';

/** Account preferences follow login, including pages that never visit Settings. */
export function AccountSettingsSync() {
  const { data: session, status } = useSession();
  const [, setBlur] = useArtworkBlur();
  const [, setWords] = useBlockedWords();
  const userId = session?.user?.id;
  useEffect(() => {
    if (status === 'unauthenticated') {
      setBlur(true);
      setWords([]);
      return;
    }
    if (status !== 'authenticated' || !userId) return;
    let current = true;
    void getUserSettings()
      .then(({ settings }) => {
        if (current) {
          setBlur(settings.blurArtwork);
          setWords(settings.blockedWords ?? []);
        }
      })
      .catch(() => {});
    void syncWebPushSubscription();
    return () => {
      current = false;
    };
  }, [status, userId, setBlur, setWords]);
  return null;
}
