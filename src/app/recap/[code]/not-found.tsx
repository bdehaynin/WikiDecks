import { NotFoundScreen } from '@/components/not-found-screen';

export const metadata = { title: 'Recap not found' };

export default function NotFound() {
  return (
    <NotFoundScreen
      title="This recap link does not work"
      description="It may have been cut short when it was copied."
      action={{ href: '/recap', label: 'See your own recap' }}
    />
  );
}
