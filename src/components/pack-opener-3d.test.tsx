// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { setTear, options } = vi.hoisted(() => ({
  setTear: vi.fn(),
  options: { current: null as null | { onReady: () => void } },
}));

vi.mock('@/lib/packs3d/engine', () => ({
  PackEngine: class {
    constructor(_canvas: unknown, opts: { onReady: () => void }) {
      options.current = opts;
    }
    setTear = setTear;
    resize() {}
    start() {}
    dispose() {}
  },
}));

import { PackOpener3D } from './pack-opener-3d';

const onTearStart = vi.fn();
/** The last cut the engine was given, and whether it was all the way through. */
const lastTear = () => {
  const [cut, dir, , torn] = setTear.mock.calls.at(-1) ?? [];
  return { cut, dir, torn };
};
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 400)));

async function sealedPack({ drawn = true } = {}) {
  render(
    <PackOpener3D frontSrc="/f.png" backSrc="/b.png" gesture="tap" onTearStart={onTearStart} />,
  );
  const pack = screen.getByRole('button', { name: 'Open pack' });
  pack.getBoundingClientRect = () =>
    ({ left: 100, right: 300, top: 0, bottom: 400, width: 200, height: 400 }) as DOMRect;
  await vi.waitFor(() => expect(options.current).not.toBeNull());
  if (drawn) act(() => options.current!.onReady());
  return pack;
}

function swipe(pack: HTMLElement, xs: number[], y = 40) {
  fireEvent.pointerDown(pack, { pointerId: 1, button: 0, clientX: xs[0], clientY: y });
  for (const x of xs.slice(1)) {
    fireEvent.pointerMove(pack, { pointerId: 1, clientX: x, clientY: y });
  }
}
function letGo(pack: HTMLElement, x: number, y = 40) {
  fireEvent.pointerUp(pack, { pointerId: 1, clientX: x, clientY: y });
  fireEvent.click(pack, { detail: 1, clientX: x, clientY: y });
}

beforeEach(() => {
  options.current = null;
  setTear.mockClear();
  onTearStart.mockClear();
  // jsdom times frames on a clock of its own; browsers use the one of performance.now().
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) =>
    setTimeout(() => callback(performance.now()), 16),
  );
  vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));
  // jsdom has neither.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  if (typeof window.PointerEvent === 'undefined') {
    vi.stubGlobal(
      'PointerEvent',
      class extends MouseEvent {
        pointerId: number;
        constructor(type: string, init: PointerEventInit = {}) {
          super(type, init);
          this.pointerId = init.pointerId ?? 0;
        }
      },
    );
  }
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('PackOpener3D in tap mode', () => {
  it('opens on a tap, once', async () => {
    const pack = await sealedPack();
    swipe(pack, [200], 300);
    letGo(pack, 200, 300);
    letGo(pack, 200, 300);
    await settle();
    expect(onTearStart).toHaveBeenCalledTimes(1);
    expect(lastTear()).toEqual({ cut: 1, dir: 1, torn: true });
  });

  it('tears along with a swipe across the top, in either direction', async () => {
    const pack = await sealedPack();
    swipe(pack, [290, 200]);
    expect(lastTear().dir).toBe(-1);
    expect(lastTear().cut).toBeGreaterThan(0.4);
    expect(lastTear().torn).toBe(false);
    fireEvent.pointerMove(pack, { pointerId: 1, clientX: 100, clientY: 40 });
    expect(lastTear()).toEqual({ cut: 1, dir: -1, torn: true });
    letGo(pack, 100);
    await settle();
    expect(onTearStart).toHaveBeenCalledTimes(1);
  });

  it('finishes the rip when the swipe is let go past the middle', async () => {
    const pack = await sealedPack();
    swipe(pack, [100, 220]);
    letGo(pack, 220);
    await settle();
    expect(lastTear().torn).toBe(true);
    expect(onTearStart).toHaveBeenCalledTimes(1);
  });

  it('closes again when the swipe is given up, and can then be tapped', async () => {
    const pack = await sealedPack();
    swipe(pack, [100, 130]);
    fireEvent.pointerCancel(pack, { pointerId: 1, clientX: 130, clientY: 40 });
    await settle();
    expect(lastTear()).toEqual({ cut: 0, dir: 1, torn: false });
    swipe(pack, [200], 300);
    letGo(pack, 200, 300);
    await settle();
    expect(lastTear().torn).toBe(true);
  });

  it('does not open on a tap beside the pack', async () => {
    const pack = await sealedPack();
    swipe(pack, [80]);
    letGo(pack, 80);
    await settle();
    expect(setTear).not.toHaveBeenCalled();
  });

  it('keeps a swipe made before the pack was drawn, and rips once it is', async () => {
    const pack = await sealedPack({ drawn: false });
    swipe(pack, [100, 200, 300]);
    letGo(pack, 300);
    expect(setTear).not.toHaveBeenCalled();
    act(() => options.current!.onReady());
    await settle();
    expect(lastTear().torn).toBe(true);
    expect(onTearStart).toHaveBeenCalledTimes(1);
  });

  it('opens from the keyboard', async () => {
    const pack = await sealedPack();
    fireEvent.keyDown(pack, { key: 'Enter' });
    await settle();
    expect(lastTear().torn).toBe(true);
  });
});
