import { NotFoundScreen } from '@/components/not-found-screen';

export const metadata = { title: 'Page not found' };

export default function NotFound() {
  return (
    <NotFoundScreen
      title="This page is not in any pack"
      description="The link may be old or cut short. There are plenty of real cards to find instead."
      action={{ href: '/pack', label: 'Open a pack' }}
    />
  );
}
