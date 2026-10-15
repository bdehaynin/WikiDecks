import { getImageProps } from 'next/image';

import type { DisplayCard } from './card-types';
import { CARD_ARTWORK_SIZES } from './card-artwork';
import { cardBackgroundUrl } from './card-backgrounds';

/** Load the first face first, then warm subsequent faces in reveal order. */
export function prefetchPackArtwork(cards: readonly DisplayCard[]) {
  const images: HTMLImageElement[] = [];
  const settled = cards.map((card) => !card.imageUrl);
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
  const queue = cards.map((_, index) => index);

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
      const { props } = getImageProps({ src, alt: '', fill: true, sizes: CARD_ARTWORK_SIZES });
      image.loading = 'eager';
      image.fetchPriority = first ? 'high' : 'low';
      image.sizes = props.sizes ?? '';
      image.srcset = props.srcSet ?? '';
      image.src = props.src;
    });
  }

  const ready = (async () => {
    while (queue.length && !disposed) {
      const index = queue.shift()!;
      const src = cards[index]!.imageUrl;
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
