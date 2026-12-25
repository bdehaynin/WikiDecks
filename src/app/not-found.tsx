import { NotFoundScreen } from '@/components/not-found-screen';

export const metadata = { title: 'Page not found' };

export default function NotFound() {
  return (
    <NotFoundScreen
      title="This page does not exist"

      action={{ href: '/catalog', label: 'Browse the catalog' }}
    />
  );
}
