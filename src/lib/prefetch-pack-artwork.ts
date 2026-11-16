import { getImageProps } from 'next/image';

import type { DisplayCard } from './card-types';
import { CARD_ARTWORK_SIZES } from './card-artwork';
import { cardBackgroundUrl } from './card-backgrounds';

/** Cards that are still arriving: a slot's artwork is loaded once its card is known. */
export interface PackArtworkArrivals {
  /** Per slot: resolves when that card has arrived. */
  readonly arrived: readonly Promise<void>[];
  /** The slot's card once it has arrived. */
  card(index: number): DisplayCard | undefined;
}

/**
 * Load the first face first, then warm subsequent faces in reveal order.
 *
 * With `arrivals`, the cards are still being delivered: a slot counts as ready
 * only once its card has arrived *and* its artwork is loaded, and `hint` can
 * start an image loading before its card is complete.
 */
export function prefetchPackArtwork(cards: readonly DisplayCard[], arrivals?: PackArtworkArrivals) {
  const images: HTMLImageElement[] = [];
  const settled = cards.map((card) => (arrivals ? false : !card.imageUrl));
  const resolvers: (() => void)[] = [];
  const cardReady = cards.map(
    (_, index) =>
      new Promise<void>((resolve) => {
        resolvers[index] = resolve;
        if (settled[index]) resolve();
      }),
  );
  let disposed = false;
  let cancelLoad: (() => void) | undefined;
  const loaded = new Set<string>();
  const hinted = new Set<string>();
  const queue = cards.map((_, index) => index);

  /** Point an image at the same optimized source the card face will request. */
  function request(image: HTMLImageElement, src: string, priority: 'high' | 'low') {
    const { props } = getImageProps({ src, alt: '', fill: true, sizes: CARD_ARTWORK_SIZES });
    image.loading = 'eager';
    image.fetchPriority = priority;
    image.sizes = props.sizes ?? '';
    image.srcset = props.srcSet ?? '';
    image.src = props.src;
  }

  function load(src: string, first: boolean) {
    return new Promise<void>((resolve) => {
      const image = new Image();
      images.push(image);
      const finish = () => {
        clearTimeout(timeout);
        image.onload = null;
        image.onerror = null;
        resolve();
      };
      // Each stalled image yields so later cards can still make progress.
      const timeout = setTimeout(finish, 8_000);
      cancelLoad = finish;
      image.onload = () => {
        if (typeof image.decode === 'function') void image.decode().then(finish, finish);
        else finish();
      };
      image.onerror = finish;
      request(image, src, first ? 'high' : 'low');
    });
  }

  const ready = (async () => {
    while (queue.length && !disposed) {
      const index = queue.shift()!;
      if (arrivals) {
        await arrivals.arrived[index];
        if (disposed) break;
      }
      const src = (arrivals ? arrivals.card(index) : cards[index])?.imageUrl;
      if (src && !loaded.has(src)) {
        await load(src, index === 0);
        loaded.add(src);
      }
      settled[index] = true;
      resolvers[index]!();
    }
  })();
  // Textures are shared/cached, and never compete at high priority with artwork.
  for (const src of new Set(cards.map((card) => cardBackgroundUrl(card.rarity)))) {
    const image = new Image();
    images.push(image);
    image.fetchPriority = 'low';
    image.src = src;
  }
  return {
    ready,
    cardReady,
    isReady: (index: number) => settled[index] ?? true,
    prioritize(index: number) {
      // A dot jump gets the next available request rather than waiting behind
      // cards the player chose to skip. Normal navigation remains sequential.
      const queued = queue.indexOf(index);
      if (queued > 0) queue.unshift(...queue.splice(queued, 1));
    },
    /**
     * Start loading artwork whose card has not arrived yet. The browser keeps the
     * response, so the normal load above finishes at once when the card does arrive.
     */
    hint(index: number, src: string) {
      if (disposed || loaded.has(src) || hinted.has(src)) return;
      hinted.add(src);
      const image = new Image();
      images.push(image);
      request(image, src, index === 0 ? 'high' : 'low');
    },
    dispose() {
      disposed = true;
      cancelLoad?.();
      for (const image of images) {
        image.onload = null;
        image.onerror = null;
      }
      for (const resolve of resolvers) resolve();
    },
  };
}
