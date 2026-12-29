import { describe, expect, it } from 'vitest';

import { cardFacePicture, tooSmallFor } from './card-face-picture';

const thumb = (size: string) =>
  `https://thumb.wikimedia.org/wikipedia/commons/thumb/0/00/A_1280px-b.svg/${size}px-A_1280px-b.svg.png?utm_source=en.wikipedia.org`;

describe('cardFacePicture', () => {
  it('asks for a lighter version of an oversized picture', () => {
    expect(cardFacePicture(thumb('1280'))).toBe(thumb('500'));
    expect(cardFacePicture(thumb('960'))).toBe(thumb('500'));
  });
  it('leaves usual pictures, originals and maps alone', () => {
    for (const url of [
      thumb('330'),
      'https://upload.wikimedia.org/wikipedia/en/0/00/Hikariutada.png?utm_content=thumbnail_unscaled',
      '/card-map/-0.667,73.117.svg',
    ])
      expect(cardFacePicture(url)).toBe(url);
  });
});

describe('tooSmallFor', () => {
  const box = { width: 160, height: 100 };
  it('accepts a picture with a pixel for every pixel of the screen', () => {
    expect(tooSmallFor({ naturalWidth: 500, naturalHeight: 333 }, box, 3)).toBe(false);
  });
  it('refuses a banner too low to fill the box', () => {
    expect(tooSmallFor({ naturalWidth: 500, naturalHeight: 91 }, box, 1)).toBe(true);
  });
});
