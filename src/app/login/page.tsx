import { redirect } from 'next/navigation';
import { authLandingUrl } from '@/lib/auth-entry';

export const metadata = { title: 'Sign in' };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ callbackUrl?: string | string[]; error?: string | string[] }>;
}) {
  const { callbackUrl, error } = await searchParams;
  redirect(authLandingUrl('login', callbackUrl, error));
}
