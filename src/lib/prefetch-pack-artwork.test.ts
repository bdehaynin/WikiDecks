// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getImageProps } from 'next/image';

import type { DisplayCard } from './card-types';
import { CARD_ARTWORK_SIZES } from './card-artwork';
import { prefetchPackArtwork } from './prefetch-pack-artwork';

class TestImage {
  src = '';
  srcset = '';
  sizes = '';
  loading = '';
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  decode = vi.fn().mockResolvedValue(undefined);
  constructor() {
    images.push(this);
  }
}
let images: TestImage[];
const src = 'https://upload.wikimedia.org/example.jpg';
const cards = [
  { imageUrl: src, rarity: 'RARE' },
  { imageUrl: src, rarity: 'RARE' },
] as DisplayCard[];
beforeEach(() => {
  images = [];
  vi.useFakeTimers();
  vi.stubGlobal('Image', TestImage);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('deduplicates artwork and uses the exact rendered responsive image variants', async () => {
  const preload = prefetchPackArtwork(cards);
  const { props } = getImageProps({ src, alt: '', fill: true, sizes: CARD_ARTWORK_SIZES });
  expect(images).toHaveLength(2); // one artwork, one rarity texture
  expect(images[0]).toMatchObject({
    src: props.src,
    srcset: props.srcSet,
    sizes: props.sizes,
    loading: 'eager',
  });
  const done = vi.fn();
  void preload.ready.then(done);
  await Promise.resolve();
  expect(done).not.toHaveBeenCalled();
  images[0]!.onload?.();
  await preload.ready;
  expect(images[0]!.decode).toHaveBeenCalledOnce();
  preload.dispose();
});

it('continues when an image fails or decoding fails', async () => {
  const preload = prefetchPackArtwork([
    ...cards,
    { imageUrl: 'https://upload.wikimedia.org/other.jpg', rarity: 'COMMON' } as DisplayCard,
  ]);
  images[0]!.decode.mockRejectedValue(new Error('decode failed'));
  images[0]!.onload?.();
  images[1]!.onerror?.();
  await preload.ready;
  preload.dispose();
});

it('bounds a stalled image to eight seconds', async () => {
  const preload = prefetchPackArtwork(cards);
  const done = vi.fn();
  void preload.ready.then(done);
  await vi.advanceTimersByTimeAsync(7999);
  expect(done).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(done).toHaveBeenCalledOnce();
  preload.dispose();
});

it('detaches callbacks when an opening is replaced or unmounted', async () => {
  const preload = prefetchPackArtwork(cards);
  preload.dispose();
  await preload.ready;
  expect(images.every((image) => image.onload === null && image.onerror === null)).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
});
