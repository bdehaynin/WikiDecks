'use client';

import { Share2 } from 'lucide-react';

import { useToast } from '@/components/toast-provider';
import { cn } from '@/lib/cn';
import { copyTextToClipboard, shareLink, touchShareSheet } from '@/lib/share';

/**
 * Sends a finished battle's result to friends. The link opens the front page, where a friend
 * finds a free pack: this battle is over.
 */
export function ShareResultButton({
  title,
  text,
  className,
}: {
  title: string;
  text: string;
  className?: string;
}) {
  const { notify } = useToast();
  async function share() {
    const outcome = await shareLink(
      { title, text, url: window.location.origin },
      touchShareSheet(),
      (url) => copyTextToClipboard(`${text}\n${url}`),
    );
    if (outcome === 'copied') notify('Result copied. Paste it to your friends.', 'success');
    if (outcome === 'failed') notify('Could not share it from this browser.');
  }
  return (
    <button type="button" className={cn('btn-ghost', className)} onClick={() => void share()}>
      <Share2 className="h-4 w-4" aria-hidden />
      Share my result
    </button>
  );
}
