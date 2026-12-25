import { NotFoundScreen } from '@/components/not-found-screen';

export const metadata = { title: 'Card not found' };

export default function NotFound() {
  return (
    <NotFoundScreen
      title="This card link does not work"
      description="It may have been cut short when it was copied. Millions of other cards are waiting."
      action={{ href: '/catalog', label: 'Browse the catalog' }}
    />
  );
}
