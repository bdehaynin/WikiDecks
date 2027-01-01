import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

/** Every source file that loads a part of a page only when it is needed. */
const files = readdirSync('src', { recursive: true, encoding: 'utf8' })
  .filter((file) => /\.tsx?$/.test(file) && !/\.test\./.test(file))
  .map((file) => ({ file, source: readFileSync(join('src', file), 'utf8') }))
  .filter(({ source }) => source.includes("from 'next/dynamic'"));

describe('windows loaded when they open', () => {
  it('finds them', () => {
    expect(files.length).toBeGreaterThan(3);
  });

  it.each(files)('$file keeps the page on screen while they load', ({ source }) => {
    // Without `loading` or `ssr: false`, Next lets the nearest page boundary wait:
    // the whole page blinks to its skeleton the first time such a window opens.
    const calls = source.split(/\bdynamic(?:<[^>]*>)?\(/).slice(1);
    for (const call of calls) expect(call.split(/\n\);|\}\);/)[0]).toMatch(/loading:|ssr: false/);
  });
});
