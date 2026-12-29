/**
 * scripts/pack-art/small-covers.mjs
 * ---------------------------------------------------------------------------
 * Writes a lighter `<name>-480.webp` beside every pack front, for the packs
 * the carousel shows flat. Re-run after changing a front, and commit the files.
 *
 *   node scripts/pack-art/small-covers.mjs
 */

import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const PACKS = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../public/img/packs/themed',
);

for (const file of await readdir(PACKS)) {
  if (!/-front(-featured)?\.webp$/.test(file)) continue;
  await sharp(path.join(PACKS, file))
    .resize({ width: 480 })
    .webp({ quality: 80, effort: 6 })
    .toFile(path.join(PACKS, file.replace('.webp', '-480.webp')));
}
