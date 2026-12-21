import { PreviewFixesDemo } from './demo';

export default async function PreviewFixesPage({
  searchParams,
}: {
  searchParams: Promise<{ show?: string }>;
}) {
  const { show = 'prize' } = await searchParams;
  return <PreviewFixesDemo show={show} />;
}
