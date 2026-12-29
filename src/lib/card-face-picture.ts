/**
 * lib/card-face-picture.ts
 * ---------------------------------------------------------------------------
 * Most card pictures are 330 pixels wide, but some came from Wikimedia as wide
 * as 1280: about five times heavier than a card in a grid can show.
 */

/** A size Wikimedia already keeps ready for every larger picture. */
const FACE_WIDTH = 500;
const OVERSIZED = /^(https:\/\/(?:thumb|upload)\.wikimedia\.org\/[^?#]*\/)(?:960|1280)px-/;

/** The picture to ask for on a grid card: a lighter one when the stored one is oversized. */
export function cardFacePicture(url: string): string {
  return url.replace(OVERSIZED, `$1${FACE_WIDTH}px-`);
}

/**
 * Whether a picture that covers a box is too small for it. Wide banners lose their
 * height first: 500 by 90 pixels fills no card.
 */
export function tooSmallFor(
  picture: { naturalWidth: number; naturalHeight: number },
  box: { width: number; height: number },
  pixelRatio: number,
): boolean {
  if (!picture.naturalWidth || !picture.naturalHeight) return false;
  return (
    picture.naturalWidth < box.width * pixelRatio || picture.naturalHeight < box.height * pixelRatio
  );
}
