'use client';
import { useEffect } from 'react';
import { useSession } from 'next-auth/react';
import { getUserSettings, setUserSettings } from '@/lib/api-client';
import {
  getDeviceSoundPreference,
  getSoundPreferenceVersion,
  useArtworkBlur,
  useBlockedWords,
  useSoundEnabled,
} from '@/lib/settings';
import { syncWebPushSubscription } from '@/lib/web-push';

/** Account preferences follow login, including pages that never visit Settings. */
export function AccountSettingsSync() {
  const { data: session, status } = useSession();
  const [, setBlur] = useArtworkBlur();
  const [, setWords] = useBlockedWords();
  const [, setSound] = useSoundEnabled();
  const userId = session?.user?.id;
  useEffect(() => {
    if (status === 'unauthenticated') {
      setBlur(true);
      setWords([]);
      setSound(true);
      return;
    }
    if (status !== 'authenticated' || !userId) return;
    let current = true;
    const soundVersionAtRequest = getSoundPreferenceVersion();
    void getUserSettings()
      .then(({ settings }) => {
        if (current) {
          setBlur(settings.blurArtwork);
          setWords(settings.blockedWords ?? []);
          // Existing accounts adopt their previous device preference once.
          // After that first save, the account value wins on every device.
          if (getSoundPreferenceVersion() === soundVersionAtRequest) {
            if (settings.soundEnabled === null) {
              const devicePreference = getDeviceSoundPreference();
              setSound(devicePreference);
              void setUserSettings({ soundEnabled: devicePreference }).catch(() => {});
            } else {
              setSound(settings.soundEnabled);
            }
          }
        }
      })
      .catch(() => {});
    void syncWebPushSubscription();
    return () => {
      current = false;
    };
  }, [status, userId, setBlur, setSound, setWords]);
  return null;
}
