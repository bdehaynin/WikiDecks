/**
 * scripts/pack-art/render-covers.mjs
 * ---------------------------------------------------------------------------
 * Renders the 3D pack art to public/img/packs/themed/*.webp, at the Standard
 * Booster's size (600 x 1026). The 3D pack wraps these on its mesh.
 *
 *   node scripts/pack-art/render-covers.mjs [slug | pro | monthly]
 *
 * One flat, friendly template: a solid colour per theme with a few light
 * sparkles, a dark rounded outline, a white disc holding the theme's emblem
 * (flat colours with a dark outline) and the name in rounded capitals. Only
 * the emblem and the colour change per theme. Featured themes get a second
 * front with a yellow "SUPER RARE+ GUARANTEED" pill. The monthly editions get
 * one front per month (its short name on a calendar) and a shared back.
 * Emblems come from emblems.mjs (OpenMoji, CC BY-SA 4.0).
 *
 * Needs the Fredoka font (SIL Open Font License, Google Fonts) installed where
 * this runs; the images are committed, so the site itself needs no font.
 */

import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

import { EMBLEMS } from './emblems.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'public/img/packs/themed');
const W = 600;
const H = 1026;
const CX = 300;
const CY = 430;
const INK = '#26283b';
const FONT = 'Fredoka';

/** name, background, shade (crimps, disc shadow). */
const THEMES = {
  'ancient-rome': ['Ancient Rome', '#f2a65e', '#d4813a'],
  dinosaurs: ['Dinosaurs', '#9dd67c', '#71b24f'],
  superheroes: ['Superheroes', '#72a9ff', '#4c84dc'],
  volcanoes: ['Volcanoes', '#ff8c69', '#e0633f'],
  'video-games': ['Video Games', '#b5a0ff', '#8d74e6'],
  'ancient-egypt': ['Ancient Egypt', '#f5cd5c', '#d6a935'],
  'big-cats': ['Big Cats', '#ffbc57', '#e3962c'],
  'robots-ai': ['Robots & AI', '#82d8d0', '#52b8ae'],
  'greek-mythology': ['Greek Mythology', '#90c6ff', '#619fe0'],
  'olympic-games': ['Olympic Games', '#ff92a6', '#e06882'],
  space: ['Space', '#7d89e9', '#5864ca'],
  'cold-war-spies': ['Cold War & Spies', '#adb7c4', '#838f9e'],
  'horror-films': ['Horror Films', '#a28fcb', '#7b68aa'],
};

const PRO = ['PRO', '#ffd04a', '#e2ad1c'];
const MONTHLY = ['Monthly', '#7fc8f8', '#529fd6'];
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const esc = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');

function nameLines(name) {
  if (name.length <= 11) return [name];
  const words = name.split(' ');
  let best = [name];
  let bestGap = Infinity;
  for (let i = 1; i < words.length; i += 1) {
    const a = words.slice(0, i).join(' ');
    const b = words.slice(i).join(' ');
    const gap = Math.abs(a.length - b.length);
    if (gap < bestGap) {
      bestGap = gap;
      best = [a, b];
    }
  }
  return best;
}

/** A few soft sparkles and dots, always in the same places. */
function sparkles() {
  const spots = [
    [72, 230, 16],
    [528, 240, 12],
    [94, 610, 10],
    [510, 650, 18],
    [118, 380, 7],
    [486, 400, 8],
    [74, 860, 9],
    [528, 840, 12],
  ];
  const star = (x, y, r) =>
    `<path d="M${x} ${y - r}Q${x} ${y} ${x + r} ${y}Q${x} ${y} ${x} ${y + r}Q${x} ${y} ${x - r} ${y}Q${x} ${y} ${x} ${y - r}Z"/>`;
  return `<g fill="#fff" opacity=".6">${spots
    .map(([x, y, r], i) =>
      i % 3 === 2 ? `<circle cx="${x}" cy="${y}" r="${r / 2}"/>` : star(x, y, r),
    )
    .join('')}</g>`;
}

/** Zigzag crimp band at the top or the bottom of the pack. */
function crimp(top, shade) {
  const y = top ? 0 : H - 40;
  const edge = top ? 40 : H - 40;
  const teeth = Array.from({ length: 30 }, (_, i) => `M${i * 20 + 4} ${y + 12}l6 16l6 -16`).join(
    '',
  );
  return `<rect y="${y}" width="${W}" height="40" fill="${shade}"/>
  <path d="${teeth}" fill="none" stroke="${INK}" stroke-width="2" stroke-linejoin="round" opacity=".22"/>
  <path d="M0 ${edge}H${W}" stroke="${INK}" stroke-width="5"/>`;
}

function shell([, bg, shade], content) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <rect width="${W}" height="${H}" fill="${bg}"/>
  ${sparkles()}
  <rect x="26" y="62" width="${W - 52}" height="${H - 124}" rx="34" fill="none" stroke="${INK}" stroke-width="6"/>
  ${crimp(true, shade)}
  ${crimp(false, shade)}
  ${content}
</svg>`;
}

/** White disc with a flat offset shadow. */
function disc(shade, cy = CY, r = 178) {
  return `
  <circle cx="${CX}" cy="${cy + 12}" r="${r}" fill="${shade}"/>
  <circle cx="${CX}" cy="${cy}" r="${r}" fill="#fff" stroke="${INK}" stroke-width="7"/>`;
}

/** The emblem, with its outline darkened and thickened to match the pack. */
function emblem(slug, cy = CY, size = 250) {
  const { box, body } = EMBLEMS[slug];
  const [x, y, w, h] = box;
  const scale = size / Math.max(w, h);
  const tx = CX - (x + w / 2) * scale;
  const ty = cy - (y + h / 2) * scale;
  const inked = body
    .replace(/stroke="#000(000)?"/g, `stroke="${INK}"`)
    .replace(/fill="#000(000)?"/g, `fill="${INK}"`)
    .replace(/stroke-width="2"/g, 'stroke-width="2.4"');
  return `<g transform="translate(${tx.toFixed(1)} ${ty.toFixed(1)}) scale(${scale.toFixed(3)})">${inked}</g>`;
}

/** A flat calendar page showing a short label (the month, or W on the back). */
function calendar(label, cy = CY, scale = 1) {
  return `<g transform="translate(${CX} ${cy}) scale(${scale})">
    <rect x="-110" y="-96" width="220" height="200" rx="22" fill="#fff" stroke="${INK}" stroke-width="7"/>
    <path d="M-110 -40V-74a22 22 0 0 1 22-22H88a22 22 0 0 1 22 22V-40Z" fill="#ef5b5b" stroke="${INK}" stroke-width="7" stroke-linejoin="round"/>
    <rect x="-70" y="-122" width="18" height="46" rx="9" fill="#fff" stroke="${INK}" stroke-width="6"/>
    <rect x="52" y="-122" width="18" height="46" rx="9" fill="#fff" stroke="${INK}" stroke-width="6"/>
    <text x="0" y="62" text-anchor="middle" font-family="${FONT}" font-weight="700" font-size="76" fill="${INK}">${esc(label)}</text>
  </g>`;
}

function wordmark(y, size = 46) {
  return `<text x="${CX}" y="${y}" text-anchor="middle" font-family="${FONT}" font-weight="700" font-size="${size}" fill="${INK}">WikiDecks</text>`;
}

function pill(y, text, fill) {
  const width = Math.max(220, text.length * 13 + 56);
  return `
  <rect x="${CX - width / 2}" y="${y - 26}" width="${width}" height="52" rx="26" fill="${fill}" stroke="${INK}" stroke-width="5"/>
  <text x="${CX}" y="${y + 8}" text-anchor="middle" font-family="${FONT}" font-weight="600" font-size="21" letter-spacing="1.5" fill="${INK}">${esc(text)}</text>`;
}

function front({ colours, kickerText, inner, name, meta, featured, guaranteeText }) {
  const lines = nameLines(name.toUpperCase());
  const size = lines.some((l) => l.length > 11) ? 54 : 64;
  const nameTop = 700;
  const lineGap = size * 1.02;
  const nameSvg = lines
    .map(
      (line, i) =>
        `<text x="${CX}" y="${nameTop + i * lineGap}" text-anchor="middle" font-family="${FONT}" font-weight="700" font-size="${size}" fill="${INK}">${esc(line)}</text>`,
    )
    .join('');
  const metaY = nameTop + (lines.length - 1) * lineGap + 50;
  return shell(
    colours,
    `
  ${wordmark(146)}
  <text x="${CX}" y="184" text-anchor="middle" font-family="${FONT}" font-weight="600" font-size="19" letter-spacing="5" fill="${INK}" opacity=".7">${esc(kickerText)}</text>
  ${disc(colours[2])}
  ${inner}
  ${nameSvg}
  <text x="${CX}" y="${metaY}" text-anchor="middle" font-family="${FONT}" font-weight="600" font-size="24" letter-spacing="3" fill="${INK}" opacity=".75">${esc(meta)}</text>
  ${pill(900, guaranteeText, featured ? '#ffe066' : '#fff')}`,
  );
}

function back({ colours, inner, title, lines }) {
  return shell(
    colours,
    `
  ${disc(colours[2], 330, 140)}
  ${inner}
  ${wordmark(580, 60)}
  <text x="${CX}" y="628" text-anchor="middle" font-family="${FONT}" font-weight="600" font-size="22" letter-spacing="4" fill="${INK}" opacity=".75">${esc(title.toUpperCase())}</text>
  ${lines
    .map(
      (line, i) =>
        `<text x="${CX}" y="${700 + i * 34}" text-anchor="middle" font-family="${FONT}" font-weight="500" font-size="22" fill="${INK}">${esc(line)}</text>`,
    )
    .join('')}
  <text x="${CX}" y="910" text-anchor="middle" font-family="${FONT}" font-weight="600" font-size="18" letter-spacing="4" fill="${INK}" opacity=".6">WIKI-DECKS.COM</text>`,
  );
}

async function render(svg, file) {
  await sharp(Buffer.from(svg), { density: 72 })
    .webp({ quality: 90, effort: 6 })
    .toFile(path.join(OUT, file));
}

await mkdir(OUT, { recursive: true });
const only = process.argv[2];
for (const slug of Object.keys(THEMES)) {
  if (only && only !== slug) continue;
  const colours = THEMES[slug];
  const common = {
    colours,
    kickerText: 'THEMED PACK',
    inner: emblem(slug),
    name: colours[0],
    meta: '5 CARDS',
  };
  await render(
    front({ ...common, featured: false, guaranteeText: 'RARE+ GUARANTEED' }),
    `${slug}-front.webp`,
  );
  await render(
    front({ ...common, featured: true, guaranteeText: 'SUPER RARE+ GUARANTEED' }),
    `${slug}-front-featured.webp`,
  );
  await render(
    back({
      colours,
      inner: emblem(slug, 330, 190),
      title: colours[0],
      lines: ['Cards from Wikipedia, chosen for this theme.', 'On sale for three weeks at a time.'],
    }),
    `${slug}-back.webp`,
  );
}
if (!only || only === 'pro') {
  await render(
    front({
      colours: PRO,
      kickerText: 'PREMIUM PACK',
      inner: emblem('pro', CY, 260),
      name: 'PRO',
      meta: '15 CARDS · DAILY',
      featured: false,
      guaranteeText: 'FOR PRO MEMBERS',
    }),
    'pro-front.webp',
  );
  await render(
    back({
      colours: PRO,
      inner: emblem('pro', 330, 200),
      title: 'PRO daily pack',
      lines: ['Fifteen cards, every day.'],
    }),
    'pro-back.webp',
  );
}
if (!only || only === 'monthly') {
  for (const [index, month] of MONTHS.entries()) {
    const mm = String(index + 1).padStart(2, '0');
    await render(
      front({
        colours: MONTHLY,
        kickerText: 'MONTHLY PACK',
        inner: calendar(month.slice(0, 3).toUpperCase()),
        name: month,
        meta: '5 CARDS',
        featured: false,
        guaranteeText: 'NEW ARTICLES OF THE MONTH',
      }),
      `monthly-${mm}-front.webp`,
    );
  }
  await render(
    back({
      colours: MONTHLY,
      inner: calendar('W', 330, 0.72),
      title: 'Monthly edition',
      lines: ['Cards from articles created that month.'],
    }),
    'monthly-back.webp',
  );
}
process.stdout.write(`Rendered pack art to ${path.relative(ROOT, OUT)}\n`);
