/**
 * scripts/pack-art/render-covers.mjs
 * ---------------------------------------------------------------------------
 * Renders the premium 3D pack art to public/img/packs/themed/*.webp, at the
 * Standard Booster's size (600 x 1026). The 3D pack wraps these on its mesh.
 *
 *   node scripts/pack-art/render-covers.mjs [slug | pro | monthly]
 *
 * One shared template: a deep tinted foil with a fine engraved pattern, a
 * gold coin holding the theme's emblem, the name in engraved capitals and a
 * quiet guarantee line. Only the emblem and the colours change per theme.
 * Featured themes get a second front with a gold "SUPER RARE+ GUARANTEED"
 * band. The monthly editions get one front per month (its name in the coin)
 * and a shared back. Emblems come from emblems.mjs (game-icons.net, CC BY 3.0).
 *
 * Needs the Cinzel font (SIL Open Font License, Google Fonts) installed where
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
const CY = 420;

/** name, deep tint, darker tint, accent glow behind the coin. */
const THEMES = {
  'ancient-rome': ['Ancient Rome', '#5c1414', '#160404', '#d97706'],
  dinosaurs: ['Dinosaurs', '#173d2a', '#050f0a', '#65a30d'],
  superheroes: ['Superheroes', '#1a2c6b', '#050818', '#dc2626'],
  volcanoes: ['Volcanoes', '#5a1d0c', '#120502', '#ea580c'],
  'video-games': ['Video Games', '#36176e', '#0b0420', '#06b6d4'],
  'ancient-egypt': ['Ancient Egypt', '#0f3a57', '#03111c', '#eab308'],
  'big-cats': ['Big Cats', '#5e3a0a', '#170c02', '#f59e0b'],
  'robots-ai': ['Robots & AI', '#0d3f3c', '#031413', '#14b8a6'],
  'greek-mythology': ['Greek Mythology', '#1b3577', '#060c26', '#7dd3fc'],
  'olympic-games': ['Olympic Games', '#0c3f63', '#03121f', '#f59e0b'],
  space: ['Space', '#221f5c', '#04030d', '#8b5cf6'],
  'cold-war-spies': ['Cold War & Spies', '#26303d', '#05070a', '#dc2626'],
  'horror-films': ['Horror Films', '#3b1466', '#08020f', '#84cc16'],
};

const PRO = ['PRO', '#3d1670', '#0d0420', '#f59e0b'];
const MONTHLY = ['Monthly', '#2b2350', '#07051a', '#a78bfa'];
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

/** Engraved fine-line pattern: concentric rings and rays around the coin. */
function engraving() {
  const rings = Array.from({ length: 70 }, (_, i) => 200 + i * 9)
    .map((r) => `<circle cx="${CX}" cy="${CY}" r="${r}"/>`)
    .join('');
  const rays = Array.from({ length: 120 }, (_, i) => {
    const a = (i * 3 * Math.PI) / 180;
    return `<line x1="${CX + Math.cos(a) * 205}" y1="${CY + Math.sin(a) * 205}" x2="${CX + Math.cos(a) * 900}" y2="${CY + Math.sin(a) * 900}"/>`;
  }).join('');
  return `
  <g fill="none" stroke="#f5d98b" stroke-width=".7" opacity=".07">${rings}</g>
  <g stroke="#f5d98b" stroke-width=".6" opacity=".05">${rays}</g>`;
}

function defs(top, bottom, glow) {
  return `
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${top}"/><stop offset=".55" stop-color="${bottom}"/>
      <stop offset="1" stop-color="${top}"/>
    </linearGradient>
    <radialGradient id="vignette" cx=".5" cy=".45" r=".75">
      <stop offset=".55" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".55"/>
    </radialGradient>
    <radialGradient id="glow" cx="${CX}" cy="${CY}" r="300" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="${glow}" stop-opacity=".42"/><stop offset=".6" stop-color="${glow}" stop-opacity=".08"/>
      <stop offset="1" stop-color="${glow}" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="gold" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#fff4cf"/><stop offset=".22" stop-color="#e6b54a"/>
      <stop offset=".45" stop-color="#fff0b8"/><stop offset=".7" stop-color="#a8761c"/>
      <stop offset="1" stop-color="#f3d27a"/>
    </linearGradient>
    <linearGradient id="goldV" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#fff7d6"/><stop offset=".42" stop-color="#ebc163"/>
      <stop offset=".58" stop-color="#b07c1f"/><stop offset="1" stop-color="#f4d888"/>
    </linearGradient>
    <linearGradient id="emblemGold" x1="0" y1="0" x2=".35" y2="1">
      <stop offset="0" stop-color="#fffbe8"/><stop offset=".3" stop-color="#f1cf74"/>
      <stop offset=".62" stop-color="#c08a26"/><stop offset=".8" stop-color="#e9c467"/>
      <stop offset="1" stop-color="#8a5f14"/>
    </linearGradient>
    <radialGradient id="coinFace" cx=".5" cy=".38" r=".7">
      <stop offset="0" stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/>
    </radialGradient>
    <linearGradient id="sheen" x1="0" y1="0" x2="1" y2="1">
      <stop offset=".25" stop-color="#fff" stop-opacity="0"/><stop offset=".4" stop-color="#fff" stop-opacity=".07"/>
      <stop offset=".5" stop-color="#fff" stop-opacity="0"/>
    </linearGradient>
    <pattern id="crimp" width="8" height="34" patternUnits="userSpaceOnUse">
      <rect width="8" height="34" fill="${bottom}"/><rect width="3" height="34" fill="#f5d98b" opacity=".35"/>
      <rect x="4" width="1.5" height="34" fill="#000" opacity=".5"/>
    </pattern>
    <filter id="emboss" x="-20%" y="-20%" width="140%" height="140%">
      <feGaussianBlur in="SourceAlpha" stdDeviation="2.2" result="blur"/>
      <feSpecularLighting in="blur" surfaceScale="4" specularConstant=".9" specularExponent="22" lighting-color="#fff6d8" result="spec">
        <feDistantLight azimuth="235" elevation="48"/>
      </feSpecularLighting>
      <feComposite in="spec" in2="SourceAlpha" operator="in" result="specIn"/>
      <feComposite in="SourceGraphic" in2="specIn" operator="arithmetic" k1="0" k2="1" k3=".75" k4="0"/>
    </filter>
    <filter id="drop" x="-20%" y="-20%" width="140%" height="140%">
      <feGaussianBlur in="SourceAlpha" stdDeviation="5"/>
      <feOffset dy="6" result="o"/>
      <feFlood flood-color="#000" flood-opacity=".6"/><feComposite in2="o" operator="in"/>
      <feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge>
    </filter>
    <clipPath id="face"><circle cx="${CX}" cy="${CY}" r="150"/></clipPath>
  </defs>`;
}

/** Background, engraving, sealed crimps and the hairline gold frame. */
function body(top, bottom, glow) {
  return `
  ${defs(top, bottom, glow)}
  <rect width="${W}" height="${H}" fill="url(#bg)"/>
  <rect width="${W}" height="${H}" fill="url(#glow)"/>
  ${engraving()}
  <rect width="${W}" height="${H}" fill="url(#vignette)"/>
  <rect width="${W}" height="${H}" fill="url(#sheen)"/>
  <rect x="0" y="0" width="${W}" height="34" fill="url(#crimp)"/>
  <rect x="0" y="${H - 34}" width="${W}" height="34" fill="url(#crimp)"/>
  <rect x="30" y="58" width="540" height="910" rx="14" fill="none" stroke="url(#gold)" stroke-width="2.2"/>
  <rect x="38" y="66" width="524" height="894" rx="9" fill="none" stroke="url(#gold)" stroke-width=".9" opacity=".55"/>
  ${[
    [30, 58],
    [570, 58],
    [30, 968],
    [570, 968],
  ]
    .map(
      ([x, y]) =>
        `<path d="M${x} ${y - 7} L${x + 7} ${y} L${x} ${y + 7} L${x - 7} ${y}Z" fill="url(#gold)"/>`,
    )
    .join('')}`;
}

function wordmark(y, size = 30, spacing = 7) {
  return `
  <text x="${CX}" y="${y + 2}" text-anchor="middle" font-family="Cinzel" font-weight="700" font-size="${size}" letter-spacing="${spacing}" fill="#000" opacity=".5">WIKIDECKS</text>
  <text x="${CX}" y="${y}" text-anchor="middle" font-family="Cinzel" font-weight="700" font-size="${size}" letter-spacing="${spacing}" fill="url(#goldV)">WIKIDECKS</text>`;
}

function kicker(y, text) {
  return `
  <path d="M${CX - 150} ${y - 5} H${CX - 96}" stroke="#e6b54a" stroke-width="1" opacity=".7"/>
  <path d="M${CX + 96} ${y - 5} H${CX + 150}" stroke="#e6b54a" stroke-width="1" opacity=".7"/>
  <text x="${CX}" y="${y}" text-anchor="middle" font-family="Inter" font-weight="600" font-size="12.5" letter-spacing="5" fill="#f5e2a8" opacity=".8">${text}</text>`;
}

/** The gold coin; `inner` is drawn on its face, clipped to it. */
function coin(inner) {
  const ticks = Array.from({ length: 72 }, (_, i) => {
    const a = (i * 5 * Math.PI) / 180;
    const r1 = 160;
    const r2 = i % 2 ? 164 : 167;
    return `<line x1="${CX + Math.cos(a) * r1}" y1="${CY + Math.sin(a) * r1}" x2="${CX + Math.cos(a) * r2}" y2="${CY + Math.sin(a) * r2}"/>`;
  }).join('');
  return `
  <circle cx="${CX}" cy="${CY + 8}" r="182" fill="#000" opacity=".45" filter="url(#drop)"/>
  <circle cx="${CX}" cy="${CY}" r="178" fill="url(#gold)"/>
  <circle cx="${CX}" cy="${CY}" r="171" fill="none" stroke="#5c3d0a" stroke-width="1.4" opacity=".7"/>
  <circle cx="${CX}" cy="${CY}" r="156" fill="#3a2706"/>
  <circle cx="${CX}" cy="${CY}" r="152" fill="url(#coinFace)"/>
  <g stroke="#5c3d0a" stroke-width="1.6" opacity=".55">${ticks}</g>
  <g clip-path="url(#face)">
    <circle cx="${CX}" cy="${CY}" r="150" fill="url(#glow)"/>
    ${inner}
  </g>
  <circle cx="${CX}" cy="${CY}" r="152" fill="none" stroke="#fff3c4" stroke-opacity=".35" stroke-width="1.2"/>
  <path d="M${CX - 120} ${CY - 108} A170 170 0 0 1 ${CX + 60} ${CY - 168}" stroke="#fff" stroke-opacity=".28" stroke-width="5" fill="none" stroke-linecap="round"/>`;
}

/** A theme's emblem in embossed gold, centered on the coin. */
function emblem(slug, size = 200, opacity = 1) {
  const paths = EMBLEMS[slug].paths;
  const scale = size / 512;
  const x = CX - size / 2;
  const y = CY - size / 2;
  const shape = paths.map((d) => `<path d="${d}"/>`).join('');
  return `
  <g opacity="${opacity}">
    <g transform="translate(${x} ${y + 4}) scale(${scale})" fill="#000" opacity=".55">${shape}</g>
    <g transform="translate(${x} ${y}) scale(${scale})" fill="url(#emblemGold)" filter="url(#emboss)">${shape}</g>
  </g>`;
}

function engravedName(lines, y, size) {
  const step = size * 1.08;
  return lines
    .map(
      (line, i) => `
  <text x="${CX}" y="${y + i * step + 3}" text-anchor="middle" font-family="Cinzel" font-weight="700" font-size="${size}" letter-spacing="2" fill="#000" opacity=".55">${esc(line.toUpperCase())}</text>
  <text x="${CX}" y="${y + i * step}" text-anchor="middle" font-family="Cinzel" font-weight="700" font-size="${size}" letter-spacing="2" fill="url(#goldV)">${esc(line.toUpperCase())}</text>`,
    )
    .join('');
}

function ornament(y) {
  return `
  <path d="M${CX - 90} ${y} H${CX - 14}" stroke="#e6b54a" stroke-width="1.2"/>
  <path d="M${CX + 14} ${y} H${CX + 90}" stroke="#e6b54a" stroke-width="1.2"/>
  <path d="M${CX} ${y - 6} L${CX + 6} ${y} L${CX} ${y + 6} L${CX - 6} ${y}Z" fill="url(#gold)"/>`;
}

function guarantee(y, featured, text) {
  if (!featured) {
    return `
  <text x="${CX}" y="${y + 5}" text-anchor="middle" font-family="Inter" font-weight="700" font-size="14" letter-spacing="4.5" fill="#f5e2a8" opacity=".85">${text}</text>`;
  }
  const width = 380;
  return `
  <rect x="${CX - width / 2}" y="${y - 20}" width="${width}" height="40" rx="6" fill="#000" opacity=".4" transform="translate(0 3)"/>
  <rect x="${CX - width / 2}" y="${y - 20}" width="${width}" height="40" rx="6" fill="url(#gold)"/>
  <rect x="${CX - width / 2 + 4}" y="${y - 16}" width="${width - 8}" height="32" rx="4" fill="none" stroke="#3b2405" stroke-opacity=".3" stroke-width="1"/>
  <text x="${CX}" y="${y + 5.5}" text-anchor="middle" font-family="Inter" font-weight="800" font-size="15" letter-spacing="3.5" fill="#2e1c03">${text}</text>`;
}

function front({ colours, kickerText, inner, name, meta, featured, guaranteeText }) {
  const [, top, bottom, glow] = colours;
  const lines = nameLines(name);
  const size = lines.length === 1 ? (name.length > 9 ? 50 : 58) : 46;
  const nameY = lines.length === 1 ? 712 : 694;
  const lastY = nameY + (lines.length - 1) * size * 1.08;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  ${body(top, bottom, glow)}
  ${wordmark(124)}
  ${kicker(156, kickerText)}
  ${coin(inner)}
  ${engravedName(lines, nameY, size)}
  ${ornament(lastY + 34)}
  <text x="${CX}" y="${lastY + 72}" text-anchor="middle" font-family="Inter" font-weight="600" font-size="14" letter-spacing="5" fill="#f5e2a8" opacity=".8">${meta}</text>
  ${guarantee(906, featured, guaranteeText)}
</svg>`;
}

function back({ colours, inner, title, lines }) {
  const [, top, bottom, glow] = colours;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  ${body(top, bottom, glow)}
  <g opacity=".35">${coin(inner)}</g>
  ${wordmark(700, 48, 9)}
  ${ornament(732)}
  <text x="${CX}" y="772" text-anchor="middle" font-family="Inter" font-weight="600" font-size="14" letter-spacing="5" fill="#f5e2a8" opacity=".85">${esc(title.toUpperCase())}</text>
  ${lines
    .map(
      (line, i) =>
        `<text x="${CX}" y="${830 + i * 26}" text-anchor="middle" font-family="Inter" font-weight="500" font-size="14" letter-spacing="1" fill="#fff" opacity=".6">${esc(line)}</text>`,
    )
    .join('')}
  <text x="${CX}" y="930" text-anchor="middle" font-family="Inter" font-weight="600" font-size="12" letter-spacing="5" fill="#f5e2a8" opacity=".6">WIKI-DECKS.COM</text>
</svg>`;
}

function monthInner(month) {
  const short = month.length <= 3 ? month : month.slice(0, 3).toUpperCase();
  return `
  <text x="${CX}" y="${CY + 46}" text-anchor="middle" font-family="Cinzel" font-weight="700" font-size="112" fill="#000" opacity=".55" transform="translate(0 4)">${short}</text>
  <text x="${CX}" y="${CY + 46}" text-anchor="middle" font-family="Cinzel" font-weight="700" font-size="112" fill="url(#emblemGold)" filter="url(#emboss)">${short}</text>
  <path d="M${CX - 50} ${CY + 80} H${CX + 50}" stroke="#e6b54a" stroke-width="1.2" opacity=".8"/>`;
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
    kickerText: 'THEMED EDITION',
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
      inner: emblem(slug),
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
      kickerText: 'PREMIUM EDITION',
      inner: emblem('pro', 210),
      name: 'PRO',
      meta: '15 CARDS · DAILY',
      featured: true,
      guaranteeText: 'FOR PRO MEMBERS',
    }),
    'pro-front.webp',
  );
  await render(
    back({
      colours: PRO,
      inner: emblem('pro', 210),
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
        kickerText: 'MONTHLY EDITION',
        inner: monthInner(month),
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
      inner: monthInner('W'),
      title: 'Monthly edition',
      lines: ['Cards from articles created that month.'],
    }),
    'monthly-back.webp',
  );
}
process.stdout.write(`Rendered pack art to ${path.relative(ROOT, OUT)}\n`);
