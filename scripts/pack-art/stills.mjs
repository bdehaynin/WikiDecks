/**
 * scripts/pack-art/stills.mjs
 * ---------------------------------------------------------------------------
 * Draws every pack front on the real 3D pack and saves the picture: two sizes
 * per front, in `public/img/packs/stills`. The packs page shows these, so a
 * pack looks the same from the first paint and three.js waits for an opening.
 *
 *   node scripts/pack-art/stills.mjs
 *
 * Re-run after changing a front or anything in `src/lib/packs3d` that changes
 * the sealed pack, and commit the files: `stills.test.ts` fails until then.
 * Needs Playwright with Chromium, which is not a dependency of this project
 * (`npm install --no-save playwright`, or a global one found with NODE_PATH).
 */

import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { build } from 'esbuild';
import sharp from 'sharp';

import { OUT, PACKS, ROOT, stillsFingerprint } from './stills-fingerprint.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');

/** Same shape as `PACK_3D_ASPECT`; drawn twice as large as the biggest picture, then reduced. */
const WIDTH = 600;
const HEIGHT = 1026;
const SMALL_WIDTH = 360;

const bundle = await build({
  stdin: {
    contents: "export { PackEngine } from '@/lib/packs3d/engine';",
    resolveDir: ROOT,
  },
  alias: { '@': path.join(ROOT, 'src') },
  bundle: true,
  format: 'iife',
  globalName: 'Packs3d',
  write: false,
});

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });
const browser = await chromium.launch({
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});

const themed = (await readdir(path.join(PACKS, 'themed'))).filter((file) =>
  /-front(-featured)?\.webp$/.test(file),
);
const files = ['standard-iridescent-front.webp', ...themed.map((name) => `themed/${name}`)];

async function draw(page, file) {
  const art = await readFile(path.join(PACKS, file));
  const drawn = await page.evaluate(
    async ({ src, cardCount, width, height }) => {
      const canvas = document.createElement('canvas');
      let engine;
      const png = await new Promise((resolve, reject) => {
        engine = new window.Packs3d.PackEngine(canvas, {
          frontSrc: src,
          backSrc: src,
          cardCount,
          // As in the carousel and in an opening.
          holo: 0.6,
          aspect: 0.585,
          frontOnly: true,
          onReady: () => resolve(canvas.toDataURL('image/png')),
          onFail: reject,
        });
        engine.resize(width, height);
      });
      engine.dispose();
      return png;
    },
    {
      src: `data:image/webp;base64,${art.toString('base64')}`,
      cardCount: file.includes('pro-front') ? 15 : 5,
      width: WIDTH * 2,
      height: HEIGHT * 2,
    },
  );
  // The canvas reaches past the pack for the torn strip (`canvas-style.ts`): keep the pack.
  const whole = sharp(Buffer.from(drawn.split(',')[1], 'base64'));
  const { width, height } = await whole.metadata();
  const pack = await whole
    .extract({
      left: Math.round((width * 0.7) / 2.4),
      top: Math.round((height * 0.85) / 2.2),
      width: WIDTH * 2,
      height: HEIGHT * 2,
    })
    .png()
    .toBuffer();
  const name = path.basename(file, '.webp');
  for (const size of [WIDTH, SMALL_WIDTH]) {
    await sharp(pack)
      .resize({ width: size })
      .webp({ quality: 82, alphaQuality: 90, effort: 6 })
      .toFile(path.join(OUT, `${name}-${size}.webp`));
  }
}

// Three packs at a time.
await Promise.all(
  Array.from({ length: 3 }, async () => {
    const page = await browser.newPage({ deviceScaleFactor: 1 });
    await page.addScriptTag({ content: bundle.outputFiles[0].text });
    for (let file = files.shift(); file; file = files.shift()) await draw(page, file);
  }),
);
await browser.close();
await writeFile(path.join(ROOT, 'scripts/pack-art/stills.lock'), `${await stillsFingerprint()}\n`);
