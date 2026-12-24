'use client';

import { useCallback, useState } from 'react';

/**
 * Tells when a remote picture did not load (deleted from Wikimedia, expired Google photo), so the
 * caller can show its letter instead of an empty box. Spread `picture` on the `<img>`.
 */
export function usePictureFailed(url: string | null | undefined) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const fail = useCallback(() => setFailedUrl(url ?? null), [url]);
  // On a page drawn by the server the picture can fail before React listens for it.
  const ref = useCallback(
    (image: HTMLImageElement | null) => {
      if (image?.complete && image.naturalWidth === 0 && image.currentSrc) fail();
    },
    [fail],
  );
  return { failed: Boolean(url) && failedUrl === url, picture: { ref, onError: fail } };
}
