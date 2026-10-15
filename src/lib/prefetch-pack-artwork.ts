import { getImageProps } from 'next/image';

import type { DisplayCard } from './card-types';
import { CARD_ARTWORK_SIZES } from './card-artwork';
import { cardBackgroundUrl } from './card-backgrounds';

/** Warm the actual Next image variants while the sealed pack is on screen. */
export function prefetchPackArtwork(cards: readonly DisplayCard[]) {
  const images: HTMLImageElement[] = [];
  let finish: () => void;
  const ready = new Promise<void>((resolve) => {
    finish = resolve;
  });
  // A failed host or stalled decode must never hold an already-purchased pack.
  const timeout = setTimeout(() => finish(), 8_000);
  const artwork = [...new Set(cards.flatMap((card) => (card.imageUrl ? [card.imageUrl] : [])))];
  const pending = artwork.map(
    (src) =>
      new Promise<void>((resolve) => {
        const image = new Image();
        images.push(image);
        image.onload = () => {
          // Decode before displaying the face, including on low-end phones.
          if (typeof image.decode === 'function')
            void image.decode().then(resolve, () => resolve());
          else resolve();
        };
        image.onerror = () => resolve();
        const { props } = getImageProps({ src, alt: '', fill: true, sizes: CARD_ARTWORK_SIZES });
        image.loading = 'eager';
        // Set responsive attributes before src to avoid fetching a second size.
        image.sizes = props.sizes ?? '';
        image.srcset = props.srcSet ?? '';
        image.src = props.src;
      }),
  );
  for (const src of new Set(cards.map((card) => cardBackgroundUrl(card.rarity)))) {
    const image = new Image();
    images.push(image);
    image.src = src;
  }
  void Promise.all(pending).then(() => {
    clearTimeout(timeout);
    finish();
  });
  return {
    ready,
    dispose() {
      clearTimeout(timeout);
      for (const image of images) {
        image.onload = null;
        image.onerror = null;
      }
      finish();
    },
  };
}
