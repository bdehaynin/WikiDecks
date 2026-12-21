/**
 * scripts/pack-art/render-covers.mjs
 * ---------------------------------------------------------------------------
 * Renders the premium 3D pack art (front and back of every weekly theme, and
 * of the PRO pack) to public/img/packs/themed/*.webp, at the Standard
 * Booster's size (600 x 1026). The 3D pack wraps these on its mesh.
 *
 *   node scripts/pack-art/render-covers.mjs
 *
 * One shared template: gold crimped seals, gold frame, embossed WikiDecks
 * wordmark, the theme's name and a guarantee badge. In the gold medallion
 * sits the theme's puzzle piece with its silhouette (game-icons.net, CC BY
 * 3.0, see icons.mjs); the PRO pack has a black piece with a gold W in a
 * gold laurel, with no medallion ring. Featured themes get a second front with the gold "SUPER RARE+
 * GUARANTEED" badge. The monthly editions get one front per month of the
 * year (the month's three letters in the medallion, in that month's colours)
 * and one shared back. Re-run after editing a theme, and commit the images.
 *
 *   node scripts/pack-art/render-covers.mjs [slug|pro|monthly]
 */

import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

import { CUSTOM_ICONS } from './custom-icons.mjs';
import { ICONS as GAME_ICONS } from './icons.mjs';

const ICONS = { ...GAME_ICONS, ...CUSTOM_ICONS };

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = process.env.OUT ?? path.join(ROOT, 'public/img/packs/themed');
const W = 600;
const H = 1026;

/**
 * name, top colour, bottom colour, glow colour behind the medallion; the
 * piece's gradient (top, middle, bottom); the silhouette on the piece.
 */
const THEMES = {
  'ancient-rome': [
    'Ancient Rome',
    '#8f1d1d',
    '#1f0606',
    '#f59e0b',
    ['#cf6a4c', '#9c3a24', '#6a2314'],
    'centurion-helmet',
  ],
  dinosaurs: [
    'Dinosaurs',
    '#166534',
    '#04190c',
    '#a3e635',
    ['#3f8f62', '#1f5e3d', '#123d27'],
    't-rex-skull',
  ],
  superheroes: [
    'Superheroes',
    '#1e40af',
    '#060b24',
    '#ef4444',
    ['#4a7ae6', '#2747a8', '#172c70'],
    'steelwing-emblem',
  ],
  volcanoes: [
    'Volcanoes',
    '#9a3412',
    '#170703',
    '#f97316',
    ['#e2683f', '#a8341b', '#681b0c'],
    'volcano',
  ],
  'video-games': [
    'Video Games',
    '#5b21b6',
    '#10052a',
    '#22d3ee',
    ['#8b70ea', '#5a3fc0', '#352286'],
    'retro-controller',
  ],
  'ancient-egypt': [
    'Ancient Egypt',
    '#0f4c75',
    '#051726',
    '#fbbf24',
    ['#d8a43c', '#a6741c', '#6b480e'],
    'pharoah',
  ],
  'big-cats': [
    'Big Cats',
    '#a16207',
    '#231003',
    '#fbbf24',
    ['#e8953a', '#b5631a', '#76400d'],
    'tiger-head',
  ],
  'robots-ai': [
    'Robots & AI',
    '#0f5e59',
    '#031a19',
    '#2dd4bf',
    ['#33b5a8', '#1a7d74', '#0e4f49'],
    'mecha-head',
  ],
  'greek-mythology': [
    'Greek Mythology',
    '#1d4ed8',
    '#070f33',
    '#e0f2fe',
    ['#4d8fd6', '#2b60a6', '#193d70'],
    'spartan-helmet',
  ],
  'olympic-games': [
    'Olympic Games',
    '#0369a1',
    '#031a2e',
    '#fbbf24',
    ['#e2607c', '#b0334f', '#711d31'],
    'laurels-trophy',
  ],
  space: [
    'Space',
    '#312e81',
    '#04030d',
    '#a78bfa',
    ['#6370e2', '#3a44b0', '#212872'],
    'astronaut-helmet',
  ],
  'cold-war-spies': [
    'Cold War & Spies',
    '#334155',
    '#05070a',
    '#ef4444',
    ['#647387', '#3c4757', '#222a35'],
    'spy',
  ],
  'horror-films': [
    'Horror Films',
    '#4c1d95',
    '#07010f',
    '#a3e635',
    ['#7d5fb8', '#523a85', '#311e55'],
    'vampire-dracula',
  ],
};

/** Centre of the medallion. */
const CX = 300;
const CY = 430;

const esc = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');

function nameLines(name) {
  if (name.length <= 12) return [name];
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

const GOLD_DEFS = `
  <linearGradient id="gold" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="#fff3c4"/><stop offset=".25" stop-color="#e9b949"/>
    <stop offset=".5" stop-color="#fff0b3"/><stop offset=".75" stop-color="#b8860b"/>
    <stop offset="1" stop-color="#ffe58a"/>
  </linearGradient>
  <linearGradient id="goldV" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#fff6d0"/><stop offset=".45" stop-color="#e2ac35"/>
    <stop offset=".55" stop-color="#b7791f"/><stop offset="1" stop-color="#ffe28a"/>
  </linearGradient>
  <linearGradient id="silver" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="#ffffff"/><stop offset=".5" stop-color="#cbd5e1"/><stop offset="1" stop-color="#f8fafc"/>
  </linearGradient>
  <radialGradient id="planetShade" cx=".35" cy=".3" r=".8">
    <stop offset="0" stop-color="#fff" stop-opacity=".35"/><stop offset=".6" stop-color="#000" stop-opacity="0"/>
    <stop offset="1" stop-color="#000" stop-opacity=".45"/>
  </radialGradient>
  <pattern id="crimp" width="10" height="34" patternUnits="userSpaceOnUse">
    <rect width="10" height="34" fill="#c9962b"/><rect width="4" height="34" fill="#fff0b8"/><rect x="5" width="2" height="34" fill="#8a6216"/>
  </pattern>
  <pattern id="diamonds" width="28" height="28" patternUnits="userSpaceOnUse">
    <path d="M14 2 L26 14 L14 26 L2 14Z" fill="none" stroke="#ffe8a3" stroke-width="1" opacity=".18"/>
  </pattern>
`;

/** Shared body: background, crimped gold seals and the gold frame (no foil sheen). */
function body(top, bottom, glow, { pro = false, piece = ['#000', '#000', '#000'] } = {}) {
  return `
  <defs>
    ${GOLD_DEFS}
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${top}"/><stop offset="1" stop-color="${bottom}"/>
    </linearGradient>
    <radialGradient id="halo" cx=".5" cy=".42" r=".45">
      <stop offset="0" stop-color="${glow}" stop-opacity=".55"/><stop offset="1" stop-color="${glow}" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="piece" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${piece[0]}"/><stop offset=".55" stop-color="${piece[1]}"/><stop offset="1" stop-color="${piece[2]}"/>
    </linearGradient>
    <filter id="shadow" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur in="SourceAlpha" stdDeviation="8"/><feOffset dy="9"/><feComponentTransfer><feFuncA type="linear" slope=".45"/></feComponentTransfer><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter>
    <filter id="soft" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur in="SourceAlpha" stdDeviation="4"/><feOffset dy="4"/><feComponentTransfer><feFuncA type="linear" slope=".3"/></feComponentTransfer><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#bg)"/>
  <rect width="${W}" height="${H}" fill="url(#diamonds)"/>
  <rect width="${W}" height="${H}" fill="url(#halo)"/>
  ${pro ? '<rect width="600" height="1026" fill="url(#diamonds)" opacity=".6"/>' : ''}
  <rect x="0" y="0" width="${W}" height="34" fill="url(#crimp)"/>
  <rect x="0" y="${H - 34}" width="${W}" height="34" fill="url(#crimp)"/>
  <rect x="0" y="34" width="${W}" height="3" fill="#7a5410"/><rect x="0" y="${H - 37}" width="${W}" height="3" fill="#7a5410"/>
  <rect x="24" y="56" width="552" height="914" rx="26" fill="none" stroke="url(#gold)" stroke-width="7"/>
  <rect x="36" y="68" width="528" height="890" rx="18" fill="none" stroke="url(#gold)" stroke-width="1.6" opacity=".8"/>
  ${[
    [36, 68],
    [564, 68],
    [36, 958],
    [564, 958],
  ]
    .map(
      ([x, y]) =>
        `<path d="M${x} ${y - 11} L${x + 11} ${y} L${x} ${y + 11} L${x - 11} ${y}Z" fill="url(#gold)"/>`,
    )
    .join('')}
  `;
}

function wordmark(y, size = 46) {
  return `
  <text x="300" y="${y + 2}" text-anchor="middle" font-family="Liberation Serif" font-weight="700" font-size="${size}" fill="#3b2405" opacity=".6">WikiDecks</text>
  <text x="300" y="${y}" text-anchor="middle" font-family="Liberation Serif" font-weight="700" font-size="${size}" fill="url(#goldV)">WikiDecks</text>`;
}

function badge(y, featured) {
  const text = featured ? 'SUPER RARE+ GUARANTEED' : 'RARE+ GUARANTEED';
  const width = featured ? 430 : 280;
  const fill = featured ? 'url(#gold)' : 'url(#silver)';
  const ink = featured ? '#3b2405' : '#1e293b';
  const starPath = (cx) =>
    `<path d="M${cx} ${y - 9} l2.9 6 6.6 .9 -4.8 4.6 1.2 6.5 -5.9 -3.1 -5.9 3.1 1.2 -6.5 -4.8 -4.6 6.6 -.9z" fill="${ink}"/>`;
  return `
  <rect x="${300 - width / 2}" y="${y - 24}" width="${width}" height="48" rx="24" fill="#000" opacity=".35" transform="translate(0 3)"/>
  <rect x="${300 - width / 2}" y="${y - 24}" width="${width}" height="48" rx="24" fill="${fill}"/>
  <rect x="${300 - width / 2 + 4}" y="${y - 20}" width="${width - 8}" height="40" rx="20" fill="none" stroke="${ink}" stroke-opacity=".25" stroke-width="1.5"/>
  ${featured ? starPath(300 - width / 2 + 28) + starPath(300 + width / 2 - 28) : ''}
  <text x="300" y="${y + 7}" text-anchor="middle" font-family="Inter" font-weight="800" font-size="18" letter-spacing="2.2" fill="${ink}">${text}</text>`;
}

/** The round gold medallion; `art` is drawn centred on (CX, CY). */
function medallion(art, glow, { ring = true } = {}) {
  const frame = ring
    ? `<circle cx="${CX}" cy="${CY}" r="200" fill="#000" opacity=".28"/>
  <circle cx="${CX}" cy="${CY}" r="194" fill="url(#gold)"/>
  <circle cx="${CX}" cy="${CY}" r="184" fill="#1b1206"/>
  <circle cx="${CX}" cy="${CY}" r="180" fill="${glow}" opacity=".16"/>
  <circle cx="${CX}" cy="${CY}" r="180" fill="none" stroke="#fff6d0" stroke-opacity=".35" stroke-width="2"/>`
    : '';
  return `${frame}${art}`;
}

/** A game-icons silhouette, centred on (cx, cy), recoloured. */
function icon(name, { cx, cy, size, fill, fitCircle }) {
  const entry = ICONS[name];
  if (!entry) throw new Error(`Missing icon ${name}: regenerate icons.mjs`);
  const [x, y, w, h] = entry.box;
  // fitCircle: also keep the drawing's corners inside a circle of that radius.
  const k = Math.min(
    size / Math.max(w, h),
    fitCircle ? (2 * fitCircle) / Math.hypot(w, h) : Infinity,
  );
  const tx = cx - (x + w / 2) * k;
  const ty = cy - (y + h / 2) * k;
  const glyph = entry.body.replace(/currentColor|#000/g, fill);
  return `<g transform="translate(${tx.toFixed(1)} ${ty.toFixed(1)}) scale(${k.toFixed(4)})" fill="${fill}">${glyph}</g>`;
}

/** Puzzle piece outline centred on 0,0: knobs on top and left, sockets right and bottom. */
function piecePath(s) {
  const h = s / 2;
  const n = s * 0.1;
  const r = s * 0.13;
  return `M${-h} ${-h}H${-n}A${r} ${r} 0 1 1 ${n} ${-h}H${h}V${-n}A${r} ${r} 0 1 0 ${h} ${n}V${h}H${n}A${r} ${r} 0 1 0 ${-n} ${h}H${-h}V${n}A${r} ${r} 0 1 1 ${-h} ${-n}Z`;
}

/** The theme's emblem: its silhouette alone, in cream, centred in the medallion. */
function themePiece(emblem) {
  return `<g filter="url(#shadow)">${icon(emblem, { cx: CX, cy: CY, size: 250, fill: '#f7eed2', fitCircle: 128 })}</g>`;
}

function leaf(x, y, rot, len, wid, vein = true) {
  return `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${rot.toFixed(1)})"><path d="M0 0C${len * 0.3} ${-wid} ${len * 0.75} ${-wid} ${len} 0C${len * 0.75} ${wid} ${len * 0.3} ${wid} 0 0Z" fill="url(#gold)" stroke="#fbeec4" stroke-width="1.4"/>${vein ? `<path d="M3 0H${(len * 0.82).toFixed(1)}" stroke="#7a541a" stroke-width="1.1" opacity=".5"/>` : ''}</g>`;
}

/** Two gold laurel branches rising from a small medal at the bottom. */
function laurel({ R = 168, leaves = 10, len = 46, wid = 17, cy = CY + 4, span = 142 } = {}) {
  const out = [];
  for (const side of [-1, 1]) {
    let stem = '';
    for (let a = 6; a <= span; a += 3) {
      const t = (a * Math.PI) / 180;
      stem += `${a === 6 ? 'M' : 'L'}${(CX + side * R * Math.sin(t)).toFixed(1)} ${(cy + R * Math.cos(t)).toFixed(1)}`;
    }
    out.push(
      `<path d="${stem}" fill="none" stroke="#c9a24b" stroke-width="3" stroke-linecap="round"/>`,
    );
    for (let i = 0; i < leaves; i += 1) {
      const t = ((14 + (i * (span - 14)) / (leaves - 1)) * Math.PI) / 180;
      const x = CX + side * R * Math.sin(t);
      const y = cy + R * Math.cos(t);
      const tangent = (Math.atan2(-Math.sin(t), side * Math.cos(t)) * 180) / Math.PI;
      const k = 1.05 - i * 0.04;
      out.push(
        leaf(x, y, tangent + 34, len * k, wid * k),
        leaf(x, y, tangent - 34, len * k, wid * k),
      );
    }
    const t = (span * Math.PI) / 180;
    const tangent = (Math.atan2(-Math.sin(t), side * Math.cos(t)) * 180) / Math.PI;
    out.push(
      leaf(CX + side * R * Math.sin(t), cy + R * Math.cos(t), tangent, len * 0.7, wid * 0.7, false),
    );
  }
  out.push(
    `<g transform="translate(${CX} ${cy + R})"><circle r="9" fill="url(#gold)" stroke="#fbeec4" stroke-width="1.4"/><path d="M-5 7L-13 25L-5 22L0 28L5 22L13 25L5 7Z" fill="url(#gold)" stroke="#fbeec4" stroke-width="1.2" stroke-linejoin="round"/></g>`,
  );
  return `<g filter="url(#soft)">${out.join('')}</g>`;
}

/** PRO emblem: black piece with a thick gold rim and a gold W, in a gold laurel. */
function proEmblem() {
  const size = 196;
  return `${laurel()}
  <g filter="url(#shadow)" transform="translate(${CX} ${CY})"><path d="${piecePath(size)}" fill="#17151c" stroke="url(#gold)" stroke-width="7" stroke-linejoin="round"/>
  <text x="0" y="46" text-anchor="middle" font-family="Libre Baskerville" font-weight="700" font-size="138" fill="#000" opacity=".7">W</text>
  <text x="0" y="43" text-anchor="middle" font-family="Libre Baskerville" font-weight="700" font-size="138" fill="url(#goldV)">W</text></g>`;
}

function themeFront(slug, featured) {
  const [name, top, bottom, glow, colours, emblem] = THEMES[slug];
  const lines = nameLines(name);
  const nameSize = lines.length === 1 ? (name.length > 10 ? 58 : 66) : 52;
  const nameY = lines.length === 1 ? 724 : 708;
  const nameText = lines
    .map(
      (line, i) => `
    <text x="300" y="${nameY + i * 58 + 3}" text-anchor="middle" font-family="Inter" font-weight="900" font-size="${nameSize}" fill="#000" opacity=".45">${esc(line)}</text>
    <text x="300" y="${nameY + i * 58}" text-anchor="middle" font-family="Inter" font-weight="900" font-size="${nameSize}" fill="#fff">${esc(line)}</text>`,
    )
    .join('');
  const metaY = nameY + (lines.length - 1) * 58 + 52;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  ${body(top, bottom, glow, { piece: colours })}
  ${wordmark(132)}
  <text x="300" y="168" text-anchor="middle" font-family="Inter" font-weight="700" font-size="15" letter-spacing="6" fill="#ffe8a3" opacity=".85">THEMED BOOSTER</text>
  <path d="M190 186 H410" stroke="url(#gold)" stroke-width="1.5" opacity=".7"/>
  ${medallion(themePiece(emblem), glow)}
  ${nameText}
  <text x="300" y="${metaY}" text-anchor="middle" font-family="Inter" font-weight="700" font-size="17" letter-spacing="5" fill="#ffe8a3">5 CARDS</text>
  ${badge(900, featured)}
</svg>`;
}

function themeBack(slug) {
  const [name, top, bottom, glow, colours, emblem] = THEMES[slug];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  ${body(top, bottom, glow, { piece: colours })}
  <g opacity=".22">${themePiece(emblem)}</g>
  <circle cx="300" cy="430" r="190" fill="none" stroke="url(#gold)" stroke-width="3" opacity=".6"/>
  ${wordmark(530, 72)}
  <text x="300" y="590" text-anchor="middle" font-family="Inter" font-weight="700" font-size="18" letter-spacing="6" fill="#ffe8a3">${esc(name.toUpperCase())}</text>
  <text x="300" y="800" text-anchor="middle" font-family="Inter" font-weight="600" font-size="15" letter-spacing="2" fill="#fff" opacity=".7">Cards from Wikipedia, chosen for this theme.</text>
  <text x="300" y="830" text-anchor="middle" font-family="Inter" font-weight="600" font-size="15" letter-spacing="2" fill="#fff" opacity=".7">On sale for three weeks, then it rotates out.</text>
  <text x="300" y="920" text-anchor="middle" font-family="Inter" font-weight="700" font-size="14" letter-spacing="5" fill="#ffe8a3" opacity=".8">WIKI-DECKS.COM</text>
</svg>`;
}

/**
 * Monthly editions: name, top colour, bottom colour, glow colour. Each month
 * has its own season's colours; the year is in the caption, not on the art.
 */
const MONTHS = [
  ['January', 'JAN', '#1e3a8a', '#050b1f', '#93c5fd'],
  ['February', 'FEB', '#9d174d', '#21040f', '#f9a8d4'],
  ['March', 'MAR', '#15803d', '#03170a', '#86efac'],
  ['April', 'APR', '#0e7490', '#03161c', '#67e8f9'],
  ['May', 'MAY', '#a16207', '#1d1203', '#fde047'],
  ['June', 'JUN', '#0369a1', '#031424', '#7dd3fc'],
  ['July', 'JUL', '#b91c1c', '#200505', '#fca5a5'],
  ['August', 'AUG', '#0f766e', '#02140f', '#5eead4'],
  ['September', 'SEP', '#4d7c0f', '#0b1503', '#bef264'],
  ['October', 'OCT', '#b45309', '#1c0d02', '#fbbf24'],
  ['November', 'NOV', '#4c1d95', '#0f0624', '#c4b5fd'],
  ['December', 'DEC', '#14532d', '#03140a', '#fca5a5'],
];

/** The month's three letters in cream, between two thin gold rules. */
function monthEmblem(short) {
  const star = (x, y, r) =>
    `<path d="M${x} ${y - r} Q${x} ${y} ${x + r} ${y} Q${x} ${y} ${x} ${y + r} Q${x} ${y} ${x - r} ${y} Q${x} ${y} ${x} ${y - r}Z" fill="#fff3c4"/>`;
  return `<g filter="url(#shadow)">
  <path d="M${CX - 110} ${CY - 70} H${CX + 110}" stroke="url(#gold)" stroke-width="3"/>
  <text x="${CX}" y="${CY + 36}" text-anchor="middle" font-family="Libre Baskerville" font-weight="700" font-size="100" letter-spacing="2" fill="#f7eed2">${short}</text>
  <path d="M${CX - 110} ${CY + 82} H${CX + 110}" stroke="url(#gold)" stroke-width="3"/>
  <text x="${CX}" y="${CY + 118}" text-anchor="middle" font-family="Inter" font-weight="700" font-size="17" letter-spacing="7" fill="#ffe8a3">EDITION</text>
  ${star(CX, CY - 112, 15)}${star(CX - 48, CY - 104, 8)}${star(CX + 48, CY - 104, 8)}
  </g>`;
}

function monthlyFront(index) {
  const [name, short, top, bottom, glow] = MONTHS[index];
  const nameSize = name.length > 8 ? 58 : 66;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  ${body(top, bottom, glow)}
  ${wordmark(132)}
  <text x="300" y="168" text-anchor="middle" font-family="Inter" font-weight="700" font-size="15" letter-spacing="6" fill="#ffe8a3" opacity=".85">MONTHLY EDITION</text>
  <path d="M190 186 H410" stroke="url(#gold)" stroke-width="1.5" opacity=".7"/>
  ${medallion(monthEmblem(short), glow)}
  <text x="300" y="727" text-anchor="middle" font-family="Inter" font-weight="900" font-size="${nameSize}" fill="#000" opacity=".45">${name}</text>
  <text x="300" y="724" text-anchor="middle" font-family="Inter" font-weight="900" font-size="${nameSize}" fill="#fff">${name}</text>
  <text x="300" y="776" text-anchor="middle" font-family="Inter" font-weight="700" font-size="17" letter-spacing="5" fill="#ffe8a3">5 CARDS</text>
  ${badge(900, false).replace('RARE+ GUARANTEED', 'NEW ARTICLES')}
</svg>`;
}

function monthlyBack() {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  ${body('#334155', '#0b0f19', '#cbd5e1')}
  <circle cx="300" cy="430" r="190" fill="none" stroke="url(#gold)" stroke-width="3" opacity=".6"/>
  ${wordmark(530, 72)}
  <text x="300" y="590" text-anchor="middle" font-family="Inter" font-weight="700" font-size="18" letter-spacing="6" fill="#ffe8a3">MONTHLY EDITION</text>
  <text x="300" y="800" text-anchor="middle" font-family="Inter" font-weight="600" font-size="15" letter-spacing="2" fill="#fff" opacity=".7">Cards from Wikipedia articles created that month.</text>
  <text x="300" y="830" text-anchor="middle" font-family="Inter" font-weight="600" font-size="15" letter-spacing="2" fill="#fff" opacity=".7">Each edition stays on sale for three months.</text>
  <text x="300" y="920" text-anchor="middle" font-family="Inter" font-weight="700" font-size="14" letter-spacing="5" fill="#ffe8a3" opacity=".8">WIKI-DECKS.COM</text>
</svg>`;
}

function proFront() {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  ${body('#6d28d9', '#12052b', '#fbbf24', { pro: true })}
  ${wordmark(132)}
  <text x="300" y="168" text-anchor="middle" font-family="Inter" font-weight="700" font-size="15" letter-spacing="6" fill="#ffe8a3" opacity=".9">PREMIUM EDITION</text>
  <path d="M190 186 H410" stroke="url(#gold)" stroke-width="1.5" opacity=".7"/>
  ${medallion(proEmblem(), '#fbbf24', { ring: false })}
  <text x="300" y="733" text-anchor="middle" font-family="Inter" font-weight="900" font-size="104" letter-spacing="8" fill="#000" opacity=".45">PRO</text>
  <text x="300" y="730" text-anchor="middle" font-family="Inter" font-weight="900" font-size="104" letter-spacing="8" fill="url(#goldV)">PRO</text>
  <text x="300" y="782" text-anchor="middle" font-family="Inter" font-weight="700" font-size="17" letter-spacing="5" fill="#ffe8a3">15 CARDS · DAILY PACK</text>
  ${badge(900, true).replace('SUPER RARE+ GUARANTEED', 'FOR PRO MEMBERS')}
</svg>`;
}

function proBack() {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  ${body('#6d28d9', '#12052b', '#fbbf24', { pro: true })}
  <g opacity=".22">${proEmblem()}</g>
  <circle cx="300" cy="430" r="190" fill="none" stroke="url(#gold)" stroke-width="3" opacity=".6"/>
  ${wordmark(530, 72)}
  <text x="300" y="590" text-anchor="middle" font-family="Inter" font-weight="700" font-size="18" letter-spacing="6" fill="#ffe8a3">PRO DAILY PACK</text>
  <text x="300" y="920" text-anchor="middle" font-family="Inter" font-weight="700" font-size="14" letter-spacing="5" fill="#ffe8a3" opacity=".8">WIKI-DECKS.COM</text>
</svg>`;
}

async function render(svg, file) {
  await sharp(Buffer.from(svg), { density: 72 })
    .webp({ quality: 88, effort: 6 })
    .toFile(path.join(OUT, file));
}

await mkdir(OUT, { recursive: true });
const only = process.argv[2];

for (const slug of Object.keys(THEMES)) {
  if (only && only !== slug) continue;
  await render(themeFront(slug, false), `${slug}-front.webp`);
  await render(themeFront(slug, true), `${slug}-front-featured.webp`);
  await render(themeBack(slug), `${slug}-back.webp`);
}
if (!only || only === 'monthly') {
  for (let index = 0; index < MONTHS.length; index += 1) {
    await render(monthlyFront(index), `monthly-${String(index + 1).padStart(2, '0')}-front.webp`);
  }
  await render(monthlyBack(), 'monthly-back.webp');
}
if (!only || only === 'pro') {
  await render(proFront(), 'pro-front.webp');
  await render(proBack(), 'pro-back.webp');
}
process.stdout.write(`Rendered pack art to ${path.relative(ROOT, OUT)}\n`);
