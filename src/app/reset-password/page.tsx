import type { Metadata } from 'next';
import { Suspense } from 'react';

import { isLiveAuthToken } from '@/lib/server/auth-tokens';
import { ResetPasswordForm } from '@/components/account/account-link-form';

export const metadata: Metadata = {
  title: 'Reset password',
  robots: { index: false },
  // The token rides in the query string: never send it to other sites.
  referrer: 'no-referrer',
};

export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string | string[] }>;
}) {
  const { token } = await searchParams;
  // Say a link is dead before the player types a new password twice. If the
  // check itself fails, the form still opens and the server decides on submit.
  const expired =
    typeof token === 'string' &&
    !(await isLiveAuthToken(token, 'RESET_PASSWORD').catch(() => true));
  return (
    <Suspense>
      <ResetPasswordForm expired={expired} />
    </Suspense>
  );
}
