import { redirect } from 'next/navigation';
import { authLandingUrl } from '@/lib/auth-entry';

export const metadata = { title: 'Create an account' };

export default async function RegisterPage({
  searchParams,
}: {
  searchParams: Promise<{ callbackUrl?: string | string[] }>;
}) {
  const { callbackUrl } = await searchParams;
  redirect(authLandingUrl('register', callbackUrl));
}
