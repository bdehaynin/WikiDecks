/**
 * scripts/make-pwa-icons.mjs
 * ---------------------------------------------------------------------------
 * Rasterises the WikiDecks install icons (180/192/512 PNG) with zero
 * dependencies: raw RGBA buffer + zlib deflate + hand-packed PNG chunks.
 *
 * The mark is deliberately geometric (rounded dark tile, sky-blue accent
 * ring, white "W" polyline) so it needs no font files: home-screen icons
 * render tiny, where a bold geometric W reads better than letterforms
 * anyway. Colours match the new theme's dark-panel tone and accent blue
 * (`#0284C7` family - see `src/app/globals.css`'s `--panel-solid` /
 * `--accent-text` tokens), kept literal here since this script has no
 * access to CSS custom properties.
 *
 *   node scripts/make-pwa-icons.mjs
 *
 * Run again any time the brand tile changes; commit the PNGs (they ship in
 * `public/icons/` and are referenced by the web manifest).
 */

import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'icons');

const BG = [52, 59, 66, 255]; // #343b42 dark panel
const RING = [2, 132, 199, 255]; // #0284C7 accent blue
const INK = [255, 255, 255, 255]; // white W

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(bytes) {
  let crc = -1;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ -1) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, crc]);
}

function toPng(size, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type: RGBA
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y += 1) {
    raw[y * (size * 4 + 1)] = 0; // filter: none
    Buffer.from(rgba.buffer, y * size * 4, size * 4).copy(raw, y * (size * 4 + 1) + 1);
  }
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function roundedRectMask(size, radius) {
  const mask = new Uint8Array(size * size);
  const cx = (size - 1) / 2;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const dx = Math.min(x, size - 1 - x);
      const dy = Math.min(y, size - 1 - y);
      const inside =
        dx >= 0 &&
        dy >= 0 &&
        (dx >= radius ||
          dy >= radius ||
          dx * dx + dy * dy <= radius * radius ||
          (x > cx - size / 2 && x < cx + size / 2));
      // Simpler exact test: inside unless in a corner square outside the quarter circle.
      let ok = true;
      if (dx < radius && dy < radius) {
        const qx = radius - dx;
        const qy = radius - dy;
        ok = qx * qx + qy * qy <= radius * radius;
      }
      mask[y * size + x] = ok && inside ? 1 : 0;
    }
  }
  return mask;
}

function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy || 1;
  const t = Math.min(1, Math.max(0, ((px - ax) * dx + (py - ay) * dy) / len2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function drawIcon(size) {
  const rgba = new Uint8ClampedArray(size * size * 4);
  const mask = roundedRectMask(size, size * 0.22);
  const ringOuter = size * 0.44;
  const ringInner = size * 0.375;
  const cx = (size - 1) / 2;
  const cy = (size - 1) / 2;
  const stroke = size * 0.085;
  // W polyline across the middle band.
  const y0 = size * 0.34;
  const y1 = size * 0.64;
  const xStep = size * 0.115;
  const x0 = cx - 1.5 * xStep;
  const pts = [
    [x0, y0],
    [x0 + xStep, y1],
    [cx, y0 + (y1 - y0) * 0.62],
    [x0 + 2 * xStep, y1],
    [x0 + 3 * xStep, y0],
  ];
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const i = y * size + x;
      if (!mask[i]) continue; // transparent corners
      const dCenter = Math.hypot(x - cx, y - cy);
      let color = BG;
      if (dCenter <= ringOuter && dCenter >= ringInner) color = RING;
      let d = Infinity;
      for (let s = 0; s < pts.length - 1; s += 1) {
        d = Math.min(d, distToSegment(x, y, pts[s][0], pts[s][1], pts[s + 1][0], pts[s + 1][1]));
      }
      if (d <= stroke / 2) color = INK;
      rgba.set(color, i * 4);
    }
  }
  return rgba;
}

function main() {
  mkdirSync(ROOT, { recursive: true });
  for (const size of [180, 192, 512]) {
    const png = toPng(size, drawIcon(size));
    const path = join(ROOT, `icon-${size}.png`);
    writeFileSync(path, png);
    // Read back the IHDR to prove the file is a valid PNG of the size.
    const width = png.readUInt32BE(16);
    const height = png.readUInt32BE(20);
    console.log(`${path}: ${png.length} bytes, ${width}x${height}`); // eslint-disable-line no-console -- CLI progress output
    if (width !== size || height !== size) throw new Error(`bad dimensions for ${size}`);
  }
}

main();
