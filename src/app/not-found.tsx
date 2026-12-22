import Link from 'next/link';

export const metadata = { title: 'Page not found' };

export default function NotFound() {
  return (
    <div className="mx-auto flex min-h-[60vh] max-w-md flex-col items-center justify-center gap-5 px-5 text-center">
      <p className="font-mono text-5xl font-bold text-ink-muted" aria-hidden>
        404
      </p>
      <h1 className="text-2xl font-bold tracking-tight text-ink">This page does not exist</h1>
      <div className="flex flex-wrap justify-center gap-3">
        <Link href="/catalog" className="btn-primary">
          Browse the catalog
        </Link>
        <Link href="/" className="btn-ghost">
          Home
        </Link>
      </div>
    </div>
  );
}
