import Link from 'next/link';

/** What a link that leads nowhere opens: the plain 404 and the shared pages use it. */
export function NotFoundScreen({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action: { href: string; label: string };
}) {
  return (
    <div className="mx-auto flex min-h-[60vh] max-w-md flex-col items-center justify-center gap-5 px-5 text-center">
      <p className="font-mono text-5xl font-bold text-ink-muted" aria-hidden>
        404
      </p>
      <div className="space-y-2">
        <h1 className="text-2xl font-bold tracking-tight text-ink">{title}</h1>
        {description ? <p className="text-ink-secondary">{description}</p> : null}
      </div>
      <div className="flex flex-wrap justify-center gap-3">
        <Link href={action.href} className="btn-primary">
          {action.label}
        </Link>
        <Link href="/" className="btn-ghost">
          Home
        </Link>
      </div>
    </div>
  );
}
