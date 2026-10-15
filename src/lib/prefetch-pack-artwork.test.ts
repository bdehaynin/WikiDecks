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
  fetchPriority = '';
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
    fetchPriority: 'high',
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
  await preload.cardReady[0];
  images.find((image) => image.src.includes('other.jpg'))!.onerror?.();
  await preload.ready;
  preload.dispose();
});

it('starts the next artwork only after the first is decoded, without waiting to show the first', async () => {
  const preload = prefetchPackArtwork([
    cards[0]!,
    { imageUrl: 'https://upload.wikimedia.org/second.jpg', rarity: 'COMMON' } as DisplayCard,
    { imageUrl: 'https://upload.wikimedia.org/third.jpg', rarity: 'COMMON' } as DisplayCard,
  ]);
  let decoded!: () => void;
  images[0]!.decode.mockReturnValue(
    new Promise<void>((resolve) => {
      decoded = resolve;
    }),
  );
  images[0]!.onload?.();
  await Promise.resolve();
  expect(images.filter((image) => image.src.includes('/_next/image'))).toHaveLength(1);
  decoded();
  await preload.cardReady[0];
  expect(preload.isReady(0)).toBe(true);
  expect(preload.isReady(1)).toBe(false);
  const second = images.find((image) => image.src.includes('second.jpg'))!;
  expect(second.fetchPriority).toBe('low');
  expect(images.some((image) => image.src.includes('third.jpg'))).toBe(false);
  second.onload?.();
  await preload.cardReady[1];
  expect(images.some((image) => image.src.includes('third.jpg'))).toBe(true);
  preload.dispose();
});

it('prioritizes a skipped-to card after the in-flight request and cancels queued loads on dispose', async () => {
  const preload = prefetchPackArtwork([
    cards[0]!,
    { imageUrl: 'https://upload.wikimedia.org/second.jpg', rarity: 'COMMON' } as DisplayCard,
    { imageUrl: 'https://upload.wikimedia.org/third.jpg', rarity: 'COMMON' } as DisplayCard,
  ]);
  preload.prioritize(2);
  images[0]!.onload?.();
  await preload.cardReady[0];
  expect(images.some((image) => image.src.includes('third.jpg'))).toBe(true);
  expect(images.some((image) => image.src.includes('second.jpg'))).toBe(false);
  preload.dispose();
  await preload.ready;
  expect(images.some((image) => image.src.includes('second.jpg'))).toBe(false);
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
