/**
 * scripts/pack-art/render-covers.mjs
 * ---------------------------------------------------------------------------
 * Renders the 3D pack art (front and back of every weekly theme, monthly
 * edition and the PRO pack) to public/img/packs/themed/*.webp, at the Standard
 * Booster's size (600 x 1026). The 3D pack wraps these on its mesh.
 *
 *   node scripts/pack-art/render-covers.mjs [slug|pro|monthly]
 *
 * One family, taken from the Standard Booster: a white pearl wrapper, floating
 * puzzle pieces, one big piece in the middle and the serif wordmark. A theme
 * changes the tones and the silhouette on the big piece (game-icons.net, CC BY
 * 3.0, see icons.mjs). Gold is a touch only: the big piece's rim and the line
 * next to each seal. The PRO pack is the only black one.
 *
 * Two rules keep the covers readable:
 * - The shop shows a pack about 140 px wide on a phone, so 600 units shrink
 *   to a quarter. No front text goes under MIN_TEXT, and there are only three
 *   texts: the wordmark, the name and the guarantee. The caption has the rest.
 * - The shader smears the seals (top 8.6%, bottom 6.2%), so nothing that must
 *   be read goes above SAFE_TOP or below SAFE_BOTTOM.
 */

import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { CUSTOM_ICONS } from './custom-icons.mjs';
import { ICONS as GAME_ICONS } from './icons.mjs';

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

const ICONS = { ...GAME_ICONS, ...CUSTOM_ICONS };
const SERIF = 'font-family="Crimson Text" font-weight="700"';
const SANS = 'font-family="Outfit ExtraBold"';

const W = 600;
const H = 1026;
const CX = 300;
const SAFE_TOP = 88;
const SAFE_BOTTOM = 962;
const MIN_TEXT = 38;

/**
 * lines: the name as printed, with its size; piece: the big piece's gradient
 * (top, bottom); ink: the name's colour; tones: the floating pieces.
 */
const THEMES = {
  'ancient-rome': {
    lines: ['Ancient', 'Rome'],
    size: 100,
    piece: ['#c8452f', '#7a1712'],
    ink: '#7f1d16',
    tones: ['#d9604a', '#e0a24a', '#b98a78'],
    emblem: 'centurion-helmet',
  },
  dinosaurs: {
    lines: ['Dinosaurs'],
    size: 104,
    piece: ['#2f9a63', '#0f4d2f'],
    ink: '#12583a',
    tones: ['#4cb782', '#a9c94f', '#d8a765'],
    emblem: 't-rex-skull',
  },
  superheroes: {
    lines: ['Superheroes'],
    size: 84,
    piece: ['#3a6cf0', '#16307f'],
    ink: '#1b3a96',
    tones: ['#4d7df2', '#ee5a5a', '#f3c344'],
    emblem: 'steelwing-emblem',
  },
  volcanoes: {
    lines: ['Volcanoes'],
    size: 102,
    piece: ['#f0622d', '#8a1f0d'],
    ink: '#9a2a10',
    tones: ['#f27a45', '#f2b23f', '#8d7f7a'],
    emblem: 'volcano',
  },
  'video-games': {
    lines: ['Video', 'Games'],
    size: 100,
    piece: ['#7d5bf0', '#3a1f97'],
    ink: '#45279f',
    tones: ['#8f72f0', '#38c3dd', '#ee6fb4'],
    emblem: 'retro-controller',
  },
  'ancient-egypt': {
    lines: ['Ancient', 'Egypt'],
    size: 100,
    piece: ['#1d87a8', '#0b3e58'],
    ink: '#0f4a68',
    tones: ['#2e9dbd', '#e3b24a', '#d98a56'],
    emblem: 'pharoah',
  },
  'big-cats': {
    lines: ['Big Cats'],
    size: 116,
    piece: ['#f0912b', '#a04a08'],
    ink: '#8f420a',
    tones: ['#f2a045', '#8fb45c', '#c98d5a'],
    emblem: 'tiger-head',
  },
  'robots-ai': {
    lines: ['Robots', '& AI'],
    size: 100,
    piece: ['#1fa99b', '#0a504b'],
    ink: '#0c5a54',
    tones: ['#34bcae', '#6f9df0', '#94a3b5'],
    emblem: 'mecha-head',
  },
  'greek-mythology': {
    lines: ['Greek', 'Mythology'],
    size: 98,
    piece: ['#3f8ede', '#164a8c'],
    ink: '#174b8d',
    tones: ['#58a0e6', '#a7b76a', '#e2b862'],
    emblem: 'spartan-helmet',
  },
  'olympic-games': {
    lines: ['Olympic', 'Games'],
    size: 100,
    piece: ['#1788d4', '#0a4680'],
    ink: '#0c4d8b',
    tones: ['#3a9de0', '#efb93c', '#e8645f'],
    emblem: 'laurels-trophy',
  },
  space: {
    lines: ['Space'],
    size: 132,
    piece: ['#5a5fe0', '#1d1c66'],
    ink: '#28277d',
    tones: ['#7478e8', '#b17be6', '#55b4e6'],
    emblem: 'astronaut-helmet',
  },
  'cold-war-spies': {
    lines: ['Cold War', '& Spies'],
    size: 98,
    piece: ['#5f7186', '#232d3a'],
    ink: '#2b3746',
    tones: ['#8495a8', '#d9605a', '#b9a988'],
    emblem: 'spy',
  },
  'horror-films': {
    lines: ['Horror', 'Films'],
    size: 100,
    piece: ['#7a4bc0', '#2f1457'],
    ink: '#3d1c6e',
    tones: ['#9468d2', '#8fbf4a', '#d9566b'],
    emblem: 'vampire-dracula',
  },
};

/** One entry per month of the year; the year is in the caption, not on the art. */
const MONTHS = [
  [
    'January',
    110,
    'snowflake-2',
    ['#4f9be6', '#1c4f96'],
    '#1d4f94',
    ['#6db0ee', '#9fb2cc', '#a99be6'],
  ],
  ['February', 106, 'hearts', ['#ec5f8d', '#97204f'], '#97204f', ['#f07fa5', '#e58ad0', '#f2b07c']],
  ['March', 128, 'sprout', ['#3fae5e', '#145c30'], '#17613a', ['#5fc07b', '#b4cc54', '#f0c95a']],
  ['April', 132, 'umbrella', ['#2aa3c0', '#0e566c'], '#0f5a70', ['#4bb8d2', '#ee93b8', '#92c86c']],
  [
    'May',
    144,
    'spoted-flower',
    ['#e066a8', '#8a2466'],
    '#8a2466',
    ['#ea86bd', '#7cc67f', '#f0c558'],
  ],
  ['June', 138, 'sun', ['#f2a71f', '#b45c05'], '#a65306', ['#f5b944', '#56b6e4', '#ef8a5c']],
  ['July', 144, 'palm-tree', ['#12a596', '#075550'], '#0a5d57', ['#35bbae', '#f5a04c', '#f0cf5a']],
  ['August', 122, 'big-wave', ['#2288de', '#0c4688'], '#0e4a8f', ['#4ba0e8', '#41c3bd', '#f2c766']],
  [
    'September',
    96,
    'oak-leaf',
    ['#d9772b', '#83370b'],
    '#85390d',
    ['#e6914d', '#a6b04c', '#c9705a'],
  ],
  ['October', 114, 'pumpkin', ['#ee7a1c', '#983a06'], '#933a08', ['#f2934a', '#8a68b8', '#d9b04a']],
  ['November', 100, 'acorn', ['#9a6a45', '#4f2d18'], '#57331d', ['#b98a63', '#cf7a4a', '#9aa860']],
  [
    'December',
    102,
    'pine-tree',
    ['#1f8a58', '#0b4229'],
    '#0e4d30',
    ['#46a877', '#d9565a', '#a9c3d8'],
  ],
];

/**
 * The pack's shader shows colours darker than the file (it draws linear light
 * as is), which turned deep reds and browns nearly black. Lift them by half of
 * that, so they stay close to the palette both in 3D and on the flat fallback.
 */
function lift(hex) {
  const channels = hex.match(/[0-9a-f]{2}/gi).map((part) => parseInt(part, 16) / 255);
  return `#${channels
    .map((value) =>
      Math.round(255 * value ** (1 / 1.5))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}

const lit = (look) => ({
  ...look,
  piece: look.piece.map(lift),
  ink: lift(look.ink),
  tones: look.tones.map(lift),
});

const esc = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');

function text(value, y, size, fill, { font = SANS, spacing = 0, x = CX } = {}) {
  if (size < MIN_TEXT) throw new Error(`"${value}" would be unreadable at ${size}`);
  // Letter spacing also follows the last letter: shift by half to stay centred.
  return `<text x="${x + spacing / 2}" y="${y}" text-anchor="middle" ${font} font-size="${size}" letter-spacing="${spacing}" fill="${fill}">${esc(value)}</text>`;
}

/** Puzzle piece outline centred on 0,0: knobs on top and left, sockets right and bottom. */
function piecePath(s) {
  const h = s / 2;
  const n = s * 0.1;
  const r = s * 0.155;
  return `M${-h} ${-h}H${-n}A${r} ${r} 0 1 1 ${n} ${-h}H${h}V${-n}A${r} ${r} 0 1 0 ${h} ${n}V${h}H${n}A${r} ${r} 0 1 0 ${-n} ${h}H${-h}V${n}A${r} ${r} 0 1 1 ${-h} ${-n}Z`;
}

/** A silhouette centred on (cx, cy), at most `size` wide or high. */
function icon(name, { cx, cy, size, fill }) {
  const entry = ICONS[name];
  if (!entry) throw new Error(`Missing icon ${name}: add it to icons.mjs`);
  const [x, y, w, h] = entry.box;
  // Square drawings look bigger than narrow ones: even out their weight.
  const k = Math.min(size / Math.max(w, h), (size * 1.28) / Math.hypot(w, h));
  const tx = cx - (x + w / 2) * k;
  const ty = cy - (y + h / 2) * k;
  return `<g transform="translate(${tx.toFixed(1)} ${ty.toFixed(1)}) scale(${k.toFixed(4)})" fill="${fill}">${entry.body.replace(/currentColor|#000/g, fill)}</g>`;
}

const FILTERS = `
  <filter id="lift" x="-30%" y="-30%" width="160%" height="170%"><feDropShadow dx="0" dy="12" stdDeviation="12" flood-color="#1b2333" flood-opacity=".34"/></filter>
  <filter id="soft" x="-30%" y="-30%" width="160%" height="170%"><feDropShadow dx="0" dy="6" stdDeviation="6" flood-color="#1b2333" flood-opacity=".2"/></filter>
  <filter id="blur" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="60"/></filter>
  <linearGradient id="gold" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="#fbeec2"/><stop offset=".3" stop-color="#dcb76a"/><stop offset=".52" stop-color="#fbf0cc"/><stop offset=".78" stop-color="#c49a50"/><stop offset="1" stop-color="#f0d898"/>
  </linearGradient>
  <linearGradient id="goldLine" x1="0" y1="0" x2="1" y2="0">
    <stop offset="0" stop-color="#cfa75c"/><stop offset=".3" stop-color="#faecc0"/><stop offset=".6" stop-color="#d9b56a"/><stop offset="1" stop-color="#f5e2b0"/>
  </linearGradient>
  <linearGradient id="goldText" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#fff6d8"/><stop offset=".5" stop-color="#f0d48f"/><stop offset="1" stop-color="#d3a95f"/>
  </linearGradient>
  <linearGradient id="side" x1="0" y1="0" x2="1" y2="0">
    <stop offset="0" stop-color="#2a3142" stop-opacity=".3"/><stop offset=".13" stop-color="#2a3142" stop-opacity="0"/><stop offset=".87" stop-color="#2a3142" stop-opacity="0"/><stop offset="1" stop-color="#2a3142" stop-opacity=".3"/>
  </linearGradient>`;

function seals(base, rib) {
  const ribs = Array.from(
    { length: 60 },
    (_, i) => `<rect x="${i * 10}" width="5" height="36" fill="${rib}"/>`,
  ).join('');
  const line = (y) => `<rect y="${y}" width="${W}" height="7" fill="url(#goldLine)"/>`;
  return `<rect width="${W}" height="36" fill="${base}"/>${ribs}
  <g transform="translate(0 ${H - 36})"><rect width="${W}" height="36" fill="${base}"/>${ribs}</g>
  ${line(SAFE_TOP + 6)}${line(SAFE_BOTTOM - 13)}`;
}

/** Where the small pieces float: x, y, size, turn, tone. Clear of every text. */
const FRONT_SPOTS = [
  [82, 268, 104, -16, 0],
  [528, 246, 96, 24, 1],
  [44, 508, 92, 14, 2],
  [556, 548, 104, -20, 0],
];
const BACK_SPOTS = [
  [120, 220, 118, -16, 0],
  [476, 268, 110, 22, 1],
  [92, 806, 104, 16, 2],
  [500, 790, 118, -18, 0],
];

function smallPiece([x, y, size, turn, tone], tones, index) {
  const path_ = piecePath(size);
  const id = `clip${index}`;
  const stripes = Array.from(
    { length: 9 },
    (_, i) =>
      `<path d="M${-size} ${-size + i * size * 0.27}q${size * 0.5} ${size * 0.22} ${size} 0t${size} 0" stroke-width="${size * 0.11}"/>`,
  ).join('');
  return `<g transform="translate(${x} ${y}) rotate(${turn})" filter="url(#soft)">
  <clipPath id="${id}"><path d="${path_}"/></clipPath>
  <path d="${path_}" fill="${tones[tone]}" fill-opacity=".82" stroke="#fff" stroke-width="5" stroke-linejoin="round"/>
  <g clip-path="url(#${id})" fill="none" stroke="#fff" opacity=".2">${stripes}</g>
  </g>`;
}

/** The white pearl wrapper every pack but PRO shares, tinted by the theme. */
function pearl({ piece, tones }, spots, content) {
  const blob = (x, y, r, colour, op) =>
    `<circle cx="${x}" cy="${y}" r="${r}" fill="${colour}" opacity="${op}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>${FILTERS}
  <linearGradient id="piece" x1="0" y1="0" x2=".25" y2="1"><stop offset="0" stop-color="${piece[0]}"/><stop offset="1" stop-color="${piece[1]}"/></linearGradient>
  </defs>
  <rect width="${W}" height="${H}" fill="#fbfbfd"/>
  <g filter="url(#blur)">${blob(40, 180, 150, tones[0], 0.36)}${blob(580, 330, 140, tones[1], 0.32)}${blob(20, 640, 130, tones[2], 0.24)}${blob(590, 900, 150, tones[0], 0.24)}</g>
  <rect width="${W}" height="${H}" fill="url(#side)"/>
  ${spots.map((spot, i) => smallPiece(spot, tones, i)).join('')}
  ${content}
  ${seals('#eceef2', '#c3c8d1')}
</svg>`;
}

const HERO_Y = 430;

/** The big piece: theme colour, white rim, gold line, a soft gloss on top. */
function hero(inner) {
  const d = piecePath(272);
  return `<g transform="translate(${CX + 12} ${HERO_Y})">
  <g filter="url(#lift)"><path d="${d}" fill="url(#gold)" stroke="url(#gold)" stroke-width="24" stroke-linejoin="round"/></g>
  <path d="${d}" fill="#fff" stroke="#fff" stroke-width="13" stroke-linejoin="round"/>
  <path d="${d}" fill="url(#piece)"/>
  <clipPath id="heroClip"><path d="${d}"/></clipPath>
  <path clip-path="url(#heroClip)" d="M-260 -260H260V-70Q0 -10 -260 40Z" fill="#fff" opacity=".1"/>
  </g>${inner}`;
}

const wordmark = (y, size, fill = '#1f2329') =>
  text('WikiDecks', y, size, fill, { font: SERIF, spacing: 2 });

function nameBlock(lines, size, ink) {
  if (lines.length === 1) return text(lines[0], 768, size, ink, { spacing: -1 });
  return lines
    .map((line, i) => text(line, 714 + i * size * 0.94, size, ink, { spacing: -1 }))
    .join('');
}

/** The one line under the name; a featured theme gets it on a gold plate. */
function promise(value, ink, featured) {
  if (!featured) return text(value, 908, MIN_TEXT + 2, ink, { spacing: 1 });
  return `<g filter="url(#soft)"><rect x="96" y="854" width="408" height="76" rx="38" fill="url(#gold)"/></g>
  <rect x="101" y="859" width="398" height="66" rx="33" fill="none" stroke="#fff" stroke-opacity=".55" stroke-width="2"/>
  ${text(value, 909, 48, '#3a2503', { spacing: 1 })}`;
}

function front(palette, { featured = false, line = 'RARE+ GUARANTEED' } = {}) {
  const look = lit(palette);
  const emblem = icon(look.emblem, { cx: CX, cy: HERO_Y - 12, size: 178, fill: '#fff' });
  return pearl(
    look,
    FRONT_SPOTS,
    `${hero(emblem)}
  ${wordmark(162, 72)}
  ${nameBlock(look.lines, look.size, look.ink)}
  ${promise(featured ? 'SUPER RARE+' : line, look.ink, featured)}`,
  );
}

function back(palette, name) {
  const look = lit(palette);
  return pearl(
    look,
    BACK_SPOTS,
    `${wordmark(540, 96)}
  ${text(name, 608, 44, look.ink, { spacing: 0 })}
  ${text('wiki-decks.com', 906, 40, '#4b5261')}`,
  );
}

/** PRO: black foil, the same pieces pressed into it in black, gold for the rest. */
function black(spots, content) {
  const pressed = spots
    .map(
      ([x, y, size, turn]) => `<g transform="translate(${x} ${y}) rotate(${turn})">
  <path d="${piecePath(size)}" fill="#33333c" stroke="#777785" stroke-width="2.5" stroke-linejoin="round"/></g>`,
    )
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>${FILTERS}
  <linearGradient id="night" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3a3a44"/><stop offset=".45" stop-color="#1c1c22"/><stop offset="1" stop-color="#2e2e37"/></linearGradient>
  <linearGradient id="onyx" x1="0" y1="0" x2=".3" y2="1"><stop offset="0" stop-color="#33333c"/><stop offset=".5" stop-color="#121216"/><stop offset="1" stop-color="#050507"/></linearGradient>
  <radialGradient id="glow" cx=".5" cy=".4" r=".5"><stop offset="0" stop-color="#e0b75a" stop-opacity=".24"/><stop offset="1" stop-color="#e0b75a" stop-opacity="0"/></radialGradient>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#night)"/>
  ${pressed}
  <rect width="${W}" height="${H}" fill="url(#glow)"/>
  ${content}
  ${seals('#2a2a31', '#45454f')}
</svg>`;
}

function proFront() {
  const d = piecePath(272);
  return black(
    FRONT_SPOTS,
    `<g transform="translate(${CX + 12} ${HERO_Y})">
  <g filter="url(#lift)"><path d="${d}" fill="url(#gold)" stroke="url(#gold)" stroke-width="20" stroke-linejoin="round"/></g>
  <path d="${d}" fill="url(#onyx)"/>
  <clipPath id="heroClip"><path d="${d}"/></clipPath>
  <path clip-path="url(#heroClip)" d="M-260 -260H260V-70Q0 -10 -260 40Z" fill="#fff" opacity=".07"/>
  </g>
  ${text('W', HERO_Y + 54, 220, 'url(#goldText)', { font: SERIF, x: CX + 4 })}
  ${wordmark(162, 72, 'url(#goldText)')}
  ${text('PRO', 802, 196, 'url(#goldText)', { spacing: 10 })}
  ${text('15 CARDS DAILY', 898, 46, '#f1dda6', { spacing: 3 })}`,
  );
}

function proBack() {
  return black(
    BACK_SPOTS,
    `${wordmark(540, 96, 'url(#goldText)')}
  ${text('PRO daily pack', 608, 44, '#f1dda6')}
  ${text('wiki-decks.com', 906, 40, '#cdb67c')}`,
  );
}

async function render(svg, file) {
  await sharp(Buffer.from(svg), { density: 72 })
    .webp({ quality: 90, effort: 6 })
    .toFile(path.join(OUT, file));
}

await mkdir(OUT, { recursive: true });
const only = process.argv[2];

for (const [slug, look] of Object.entries(THEMES)) {
  if (only && only !== slug) continue;
  await render(front(look), `${slug}-front.webp`);
  await render(front(look, { featured: true }), `${slug}-front-featured.webp`);
  await render(back(look, `${look.lines.join(' ')} pack`), `${slug}-back.webp`);
}
if (!only || only === 'monthly') {
  for (const [index, [name, size, emblem, piece, ink, tones]] of MONTHS.entries()) {
    const look = { lines: [name], size, emblem, piece, ink, tones };
    const file = `monthly-${String(index + 1).padStart(2, '0')}-front.webp`;
    await render(front(look, { line: 'NEW ARTICLES' }), file);
  }
  const look = {
    piece: ['#5b6b84', '#2c3648'],
    ink: '#2c3648',
    tones: ['#7f9fd0', '#e2b862', '#8fbf9a'],
  };
  await render(back(look, 'Monthly edition'), 'monthly-back.webp');
}
if (!only || only === 'pro') {
  await render(proFront(), 'pro-front.webp');
  await render(proBack(), 'pro-back.webp');
}
process.stdout.write(`Rendered pack art to ${path.relative(ROOT, OUT)}\n`);
