import { redirect } from 'next/navigation';
import { authLandingUrl } from '@/lib/auth-entry';

export const metadata = { title: 'Sign in' };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ callbackUrl?: string | string[] }>;
}) {
  const { callbackUrl } = await searchParams;
  redirect(authLandingUrl('login', callbackUrl));
}
