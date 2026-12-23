/**
 * scripts/pack-art/render-covers.mjs
 * ---------------------------------------------------------------------------
 * Renders the 3D pack art (front and back of every weekly theme, monthly
 * edition and the PRO pack) to public/img/packs/themed/*.webp, at the Standard
 * Booster's size (600 x 1026). The 3D pack wraps these on its mesh.
 *
 *   node scripts/pack-art/render-covers.mjs [slug|pro|monthly]
 *
 * One family, all in flat cut paper: a white pack like the Standard Booster, a
 * gold-ringed round window with a small scene, the theme's own shapes in the
 * top corners, and a layered base that carries the name in white. The PRO pack
 * is the only black one. A new theme needs one entry in scenes.mjs (three
 * tones and a scene) and one in corners.mjs; everything here stays the same.
 *
 * Two rules keep the covers readable:
 * - The shop shows a pack about 140 px wide on a phone, so 600 units shrink
 *   to a quarter. No text on a front goes under MIN_TEXT.
 * - The shader smears the seals (top 8.6%, bottom 6.2%), so nothing that must
 *   be read goes above y 88 or below y 962.
 */

import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { CORNERS } from './corners.mjs';
import { emptyScene, MONTH_SCENES, proScene, THEME_SCENES } from './scenes.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const OUT = process.env.OUT ?? path.join(ROOT, 'public/img/packs/themed');

// Only the fonts in ./fonts, so the art is the same on every machine. Set
// before sharp loads, since it reads the font setup once.
const fontSetup = await mkdtemp(path.join(os.tmpdir(), 'pack-art-'));
await writeFile(
  path.join(fontSetup, 'fonts.conf'),
  `<?xml version="1.0"?><fontconfig><dir>${path.join(HERE, 'fonts')}</dir><cachedir>${fontSetup}</cachedir></fontconfig>`,
);
process.env.FONTCONFIG_FILE = path.join(fontSetup, 'fonts.conf');
const { default: sharp } = await import('sharp');

const W = 600;
const H = 1026;
const MIN_TEXT = 38;
const SERIF = 'font-family="Crimson Text" font-weight="700"';
const CHUNKY = 'font-family="Lilita One"';
const GOLD = 'url(#gold)';
const INK = '#15201b';
const PRO = { paper: '#0d0d10', tones: ['#3a3a43', '#26262c', '#17171b'], text: '#e9cd8b' };

const DEFS = `<defs>
  <linearGradient id="gold" gradientUnits="userSpaceOnUse" x1="0" y1="80" x2="600" y2="960"><stop offset="0" stop-color="#ecd08a"/><stop offset=".25" stop-color="#c99a40"/><stop offset=".5" stop-color="#ecd08a"/><stop offset=".75" stop-color="#c99a40"/><stop offset="1" stop-color="#e7c677"/></linearGradient>
  <linearGradient id="foil" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ecd08a"/><stop offset=".5" stop-color="#c99a40"/><stop offset="1" stop-color="#e7c677"/></linearGradient>
  <filter id="paper" x="-30%" y="-30%" width="160%" height="170%"><feDropShadow dx="0" dy="-1" stdDeviation="5" flood-color="#0a1614" flood-opacity=".32"/></filter>
  <clipPath id="corners"><path d="M0 96H122V342H0ZM478 96H600V342H478Z"/></clipPath>
</defs>`;

const esc = (value) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;');

function text(value, y, size, fill, font = CHUNKY, extra = '') {
  if (size < MIN_TEXT) throw new Error(`"${value}" would be unreadable at ${size}`);
  return `<text x="300" y="${y}" text-anchor="middle" ${font} font-size="${size}" fill="${fill}" ${extra}>${esc(value)}</text>`;
}

const goldLine = (d, width) =>
  `<path d="${d}" fill="none" stroke="${GOLD}" stroke-width="${width}"/>`;

/** Puzzle piece outline centred on 0,0: knobs on top and left, sockets right and bottom. */
function piecePath(s) {
  const h = s / 2;
  const n = s * 0.1;
  const r = s * 0.155;
  return `M${-h} ${-h}H${-n}A${r} ${r} 0 1 1 ${n} ${-h}H${h}V${-n}A${r} ${r} 0 1 0 ${h} ${n}V${h}H${n}A${r} ${r} 0 1 0 ${-n} ${h}H${-h}V${n}A${r} ${r} 0 1 1 ${-h} ${-n}Z`;
}

const PRO_PIECE = `<path d="${piecePath(160)}" transform="translate(0 -34)" fill="url(#foil)"/><text x="-10" y="-6" text-anchor="middle" ${SERIF} font-size="84" fill="#0b0b0d">W</text>`;

/** The gold-ringed round window (scenes are drawn for a radius of 226). */
function badge(scene, sky, cy, r) {
  return `<g transform="translate(300 ${cy})"><clipPath id="window"><circle r="${r}"/></clipPath>
  <circle r="${r}" fill="${sky}"/><g clip-path="url(#window)"><g transform="scale(${r / 226})">${scene}</g></g></g>
  <circle cx="300" cy="${cy}" r="${r + 5}" fill="none" stroke="${GOLD}" stroke-width="8"/>`;
}

/** The thin gold lines where the wrapper meets each seal. */
const TOP_EDGE = goldLine('M0 96H600', 6);
const BOTTOM_EDGE = goldLine('M0 954H600', 5);

/** Three sheets of paper rising from the bottom, the front one edged in gold. */
function base([light, mid, dark], lift = 0) {
  const edge = (y) => `M0 ${y + 14}Q140 ${y - 36} 310 ${y + 4}T600 ${y - 6}`;
  const layer = (y, fill) =>
    `<path d="${edge(y - lift)}V${H + 14}H0Z" fill="${fill}" filter="url(#paper)"/>`;
  return {
    behind: layer(716, light) + layer(752, mid),
    front: layer(790, dark) + goldLine(edge(790 - lift), 6) + BOTTOM_EDGE,
  };
}

function wrap(paper, content) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${DEFS}
  <rect width="${W}" height="${H}" fill="${paper}"/>${content}</svg>`;
}

/** Lilita One averages half its size per letter: fit the name in the pack. */
const fit = (value, max) => Math.min(max, Math.floor(520 / (value.length * 0.5)));

function names(lines, fill) {
  if (lines.length === 1) return text(lines[0], 902, fit(lines[0], 118), fill);
  const size = Math.min(...lines.map((line) => fit(line, 85)));
  return lines.map((line, i) => text(line, 850 + i * 73, size, fill)).join('');
}

/** A featured theme promises more, on a gold plate over the window's edge. */
const plate = (
  y,
) => `<g filter="url(#paper)"><rect x="138" y="${y}" width="324" height="64" rx="32" fill="url(#foil)"/></g>
  <rect x="144" y="${y + 6}" width="312" height="52" rx="26" fill="none" stroke="#fff" stroke-opacity=".6" stroke-width="2"/>
  ${text('Super Rare+', y + 47, 46, '#3a2503')}`;

const wordmark = (y, size, fill) => text('WikiDecks', y, size, fill, SERIF, 'letter-spacing="1"');

/** Cut at the top gold line: the shader would smear anything on the seal. */
const corners = (slug, tones) =>
  `<g clip-path="url(#corners)">${CORNERS[slug](tones, piecePath)}</g>`;

function front(slug, look, featured = false) {
  const two = look.lines.length > 1;
  const sheets = base(look.tones, two ? 24 : 0);
  return wrap(
    '#fff',
    `${sheets.behind}${TOP_EDGE}${badge(look.draw(), look.sky, two ? 458 : 470, two ? 208 : 214)}
    ${sheets.front}${corners(slug, look.tones)}${wordmark(170, 66, INK)}
    ${names(look.lines, '#fff')}${featured ? plate(two ? 672 : 690) : ''}`,
  );
}

function back(look, name) {
  const sheets = base(look.tones);
  return wrap(
    '#fff',
    `${sheets.behind}${TOP_EDGE}${badge(emptyScene(look), look.sky, 330, 130)}${sheets.front}
    ${wordmark(580, 96, INK)}${text(name, 650, 48, look.tones[2])}${text('wiki-decks.com', 900, 48, '#fff')}`,
  );
}

function proFront() {
  const sheets = base(PRO.tones);
  return wrap(
    PRO.paper,
    `${sheets.behind}${TOP_EDGE}${badge(proScene(PRO_PIECE), '#1b1b20', 470, 214)}${sheets.front}
    ${corners('pro', PRO.tones)}${wordmark(170, 66, PRO.text)}${text('PRO', 912, 136, GOLD, CHUNKY, 'letter-spacing="8"')}`,
  );
}

function proBack() {
  const sheets = base(PRO.tones);
  return wrap(
    PRO.paper,
    `${sheets.behind}${TOP_EDGE}${badge(proScene(PRO_PIECE), '#1b1b20', 330, 130)}${sheets.front}
    ${wordmark(580, 96, PRO.text)}${text('PRO daily pack', 650, 48, GOLD)}${text('wiki-decks.com', 900, 48, PRO.text)}`,
  );
}

const dip = (x, middle, width) => Math.exp(-(((x - middle) / width) ** 2));

/**
 * The pack's shader draws linear light as is, so it shows colours much darker
 * than the file. Lift them here so the 3D pack matches the palette, and shade
 * the edges and folds a little, which white paper needs to look like foil.
 */
async function render(svg, file) {
  const { data, info } = await sharp(Buffer.from(svg), { density: 144 })
    .resize(W, H)
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const lifted = Float32Array.from({ length: 256 }, (_, v) => 255 * 0.95 * (v / 255) ** 0.62);
  const columns = Float32Array.from({ length: W }, (_, i) => {
    const x = i / (W - 1);
    return (
      1 -
      0.13 * dip(x, 0, 0.06) -
      0.16 * dip(x, 1, 0.08) -
      0.03 * dip(x, 0.2, 0.05) -
      0.03 * dip(x, 0.82, 0.04)
    );
  });
  for (let row = 0, i = 0; row < H; row += 1) {
    const y = row / (H - 1);
    const fold = 1 - 0.06 * dip(y, 0.1, 0.03) - 0.06 * dip(y, 0.93, 0.03);
    for (let col = 0; col < W; col += 1) {
      for (let c = 0; c < info.channels; c += 1, i += 1) {
        data[i] = Math.round(lifted[data[i]] * columns[col] * fold);
      }
    }
  }
  await sharp(data, { raw: { width: W, height: H, channels: info.channels } })
    .webp({ quality: 90, effort: 6 })
    .toFile(path.join(OUT, file));
}

await mkdir(OUT, { recursive: true });
const only = process.argv[2];

for (const [slug, look] of Object.entries(THEME_SCENES)) {
  if (only && only !== slug) continue;
  await render(front(slug, look), `${slug}-front.webp`);
  await render(front(slug, look, true), `${slug}-front-featured.webp`);
  await render(back(look, `${look.lines.join(' ')} pack`), `${slug}-back.webp`);
}
if (!only || only === 'monthly') {
  for (const [index, look] of MONTH_SCENES.entries()) {
    const file = `monthly-${String(index + 1).padStart(2, '0')}-front.webp`;
    await render(front(look.lines[0].toLowerCase(), look), file);
  }
  const look = { tones: ['#a9b6c9', '#5b6b84', '#2c3648'], sky: '#e8edf4' };
  await render(back(look, 'Monthly edition'), 'monthly-back.webp');
}
if (!only || only === 'pro') {
  await render(proFront(), 'pro-front.webp');
  await render(proBack(), 'pro-back.webp');
}
process.stdout.write(`Rendered pack art to ${path.relative(ROOT, OUT)}\n`);
