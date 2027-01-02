import { expect, it } from 'vitest';

import { qrPath } from './qr-window';

it('draws a whole QR code inside its blank edge', () => {
  const { path, size } = qrPath('https://wiki-decks.com/battle/group/ABC234');
  const dark = new Set([...path.matchAll(/M(\d+) (\d+)h1v1h-1z/g)].map(([, x, y]) => `${x},${y}`));
  // Sides of a QR code: 21, 25, 29… squares, with 4 blank ones on each edge.
  expect((size - 8 - 17) % 4).toBe(0);
  const last = size - 4 - 7;
  // The three corner marks a camera looks for: a 7-square ring around a 3-square block.
  for (const [left, top] of [
    [4, 4],
    [last, 4],
    [4, last],
  ] as const)
    for (let y = 0; y < 7; y += 1)
      for (let x = 0; x < 7; x += 1) {
        const ring = Math.max(Math.abs(x - 3), Math.abs(y - 3));
        expect(dark.has(`${left + x},${top + y}`)).toBe(ring !== 2);
      }
  for (const square of dark) {
    const [x, y] = square.split(',').map(Number) as [number, number];
    expect(Math.min(x, y)).toBeGreaterThanOrEqual(4);
    expect(Math.max(x, y)).toBeLessThan(size - 4);
  }
});
