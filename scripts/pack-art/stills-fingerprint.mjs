/** What the pictures written by `stills.mjs` are made from, as one hash. */

import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

// Not from `import.meta.url`: the unit test reads this file through Vite.
export const ROOT = process.cwd();
export const PACKS = path.join(ROOT, 'public/img/packs');
export const OUT = path.join(PACKS, 'stills');

export async function stillsFingerprint() {
  const themed = (await readdir(path.join(PACKS, 'themed')))
    .filter((file) => /-front(-featured)?\.webp$/.test(file))
    .sort();
  const sources = [
    ...['shaders', 'geometry', 'crinkle-texture'].map((file) => `src/lib/packs3d/${file}.ts`),
    'public/img/packs/standard-iridescent-front.webp',
    ...themed.map((file) => `public/img/packs/themed/${file}`),
  ];
  const hash = createHash('sha256');
  for (const source of sources) {
    const content = await readFile(path.join(ROOT, source));
    // Line endings differ on Windows; the code does not.
    hash.update(source.endsWith('.ts') ? content.toString('utf8').replace(/\r\n/g, '\n') : content);
  }
  return hash.digest('hex');
}
