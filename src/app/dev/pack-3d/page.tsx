import { notFound } from 'next/navigation';

import { PackOpener3DDemo } from './demo';

/**
 * app/dev/pack-3d/page.tsx
 * ---------------------------------------------------------------------------
 * Standalone playground for `<PackOpener3D>` (see components/pack-opener-3d
 * and lib/packs3d). Not linked from the app nav — visit directly at
 * /dev/pack-3d. Swap `public/img/pack-demo-front.svg` / `-back.svg` for real
 * art, or point the demo at any other image URL, to preview a re-skin.
 * Players never see it: the production site answers with the 404 page.
 */
export default function PackOpener3DDevPage() {
  if (process.env.VERCEL_ENV === 'production') notFound();
  return (
    <main className="flex min-h-screen flex-col items-center gap-6 bg-slate-950 px-4 py-12">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-bold text-ink">3D Pack Opener: Playground</h1>
        <p className="mt-2 text-sm text-slate-400">
          Drag anywhere to rotate. Swipe along the top edge to tear it open. Placeholder art lives
          at <code className="text-slate-300">public/img/pack-demo-front.svg</code> and{' '}
          <code className="text-slate-300">pack-demo-back.svg</code>: swap those (or pass different
          URLs) to re-skin.
        </p>
      </div>
      <PackOpener3DDemo />
    </main>
  );
}
