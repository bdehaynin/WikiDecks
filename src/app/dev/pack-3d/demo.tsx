'use client';

import { useRef, useState } from 'react';

import { PackOpener3D, type PackOpener3DHandle } from '@/components/pack-opener-3d';

export function PackOpener3DDemo() {
  const [seed, setSeed] = useState(0);
  const [status, setStatus] = useState('Sealed.');
  const [failed, setFailed] = useState(false);
  const handleRef = useRef<PackOpener3DHandle>(null);

  if (failed) {
    return (
      <p className="text-sm text-rose-400">
        WebGL failed to initialize in this browser — this is the fallback path a caller should
        use to swap in the flat CSS pack instead.
      </p>
    );
  }

  return (
    <div className="flex flex-col items-center gap-4">
      <div className="relative h-[420px] w-[280px]">
        <PackOpener3D
          key={seed}
          ref={handleRef}
          frontSrc="/img/pack-demo-front.svg"
          backSrc="/img/pack-demo-back.svg"
          cardCount={10}
          onTearStart={() => setStatus('Tearing…')}
          onOpened={() => setStatus('Opened!')}
          onFail={() => setFailed(true)}
          className="h-full w-full"
        />
      </div>
      <p className="text-sm text-slate-300">{status}</p>
      <div className="flex gap-3">
        <button
          type="button"
          onClick={() => handleRef.current?.tearOpen()}
          className="rounded-full border border-amber-600 bg-amber-500/20 px-4 py-2 text-sm text-amber-200 hover:border-amber-400"
        >
          Tear it open
        </button>
        <button
          type="button"
          onClick={() => {
            setStatus('Sealed.');
            setSeed((s) => s + 1);
          }}
          className="rounded-full border border-slate-700 bg-slate-800 px-4 py-2 text-sm text-slate-200 hover:border-slate-500"
        >
          Reset pack
        </button>
      </div>
    </div>
  );
}
