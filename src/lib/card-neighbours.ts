/** Opens the card before or after the one shown; a missing side is the end of the list. */
export interface CardNeighbours {
  previous?: () => void;
  next?: () => void;
}

/**
 * What the arrows of a card window open, from the list the card was picked in. Undefined when the
 * card is not in that list (a card just found on Wikipedia) or is alone in it: no arrows then.
 */
export function cardNeighbours<T>(
  list: readonly T[],
  isShown: (item: T) => boolean,
  open: (item: T) => void,
): CardNeighbours | undefined {
  const at = list.findIndex(isShown);
  if (at < 0 || list.length < 2) return undefined;
  const before = list[at - 1];
  const after = list[at + 1];
  return {
    ...(before === undefined ? {} : { previous: () => open(before) }),
    ...(after === undefined ? {} : { next: () => open(after) }),
  };
}
