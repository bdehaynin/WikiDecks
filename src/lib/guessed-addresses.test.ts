import { existsSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { GUESSED_ADDRESSES } from './guessed-addresses.mjs';

const page = (address: string) =>
  existsSync(path.join(process.cwd(), 'src/app', address, 'page.tsx'));

describe('GUESSED_ADDRESSES', () => {
  it.each(Object.entries(GUESSED_ADDRESSES))('/%s leads to %s', (guess, target) => {
    expect(page(target)).toBe(true);
    // A real page would never be reached any more.
    expect(page(guess)).toBe(false);
  });
});
