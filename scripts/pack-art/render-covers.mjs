/**
 * scripts/pack-art/render-covers.mjs
 * ---------------------------------------------------------------------------
 * Renders the 3D pack art to public/img/packs/themed/*.webp, at the Standard
 * Booster's size (600 x 1026). The 3D pack wraps these on its mesh.
 *
 *   node scripts/pack-art/render-covers.mjs [slug | pro | monthly]
 *
 * Same spirit as the Standard Booster: a pale pearly background with soft
 * colour blobs and light bands, a few floating pastel silhouettes, and one
 * big puzzle piece in the theme's colour (white rim, thin gold rim) holding
 * the theme's emblem in cream. Serif wordmark and name, small spaced
 * capitals for the details. Featured themes get a second front whose
 * guarantee line is gold with two sparkles. PRO is black and gold with a
 * laurel wreath; the monthly editions get one front per month (a calendar
 * page) and a shared back. Every back follows the Standard's back: wordmark
 * and caption over the same background.
 *
 * Silhouettes come from icons.mjs (game-icons.net, CC BY 3.0). Needs the
 * Libre Baskerville and Inter fonts (SIL Open Font License) installed where
 * this runs; the images are committed, so the site itself needs no font.
 */

import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

import { ICONS } from './icons.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, 'public/img/packs/themed');
const W = 600;
const H = 1026;
const CX = 300;
const CY = 470;
const SERIF = 'Libre Baskerville';
const SANS = 'Inter';

/** Pastel fills for the floating silhouettes, in order. */
const PASTELS = ['#9edcb1', '#f6c49a', '#c4b2f0', '#97cfe6', '#f1a6b7', '#f0d97f'];

/**
 * name; piece gradient (top, middle, bottom); background; first blob;
 * emblem; six floating silhouettes.
 */
const THEMES = {
  'ancient-rome': {
    name: 'Ancient Rome',
    piece: ['#cf6a4c', '#9c3a24', '#6a2314'],
    bg: '#faf4ef',
    blob: '#f6d2c2',
    emblem: 'centurion-helmet',
    floaters: ['amphora', 'laurels', 'ionic-column', 'roman-shield', 'trireme', 'spartan-helmet'],
  },
  dinosaurs: {
    name: 'Dinosaurs',
    piece: ['#3f8f62', '#1f5e3d', '#123d27'],
    bg: '#f3f8f1',
    blob: '#bfe8cf',
    emblem: 't-rex-skull',
    floaters: [
      'fern',
      'monstera-leaf',
      'footprint',
      'ginkgo-leaf',
      'dinosaur-bones',
      'velociraptor-tracks',
    ],
  },
  superheroes: {
    name: 'Superheroes',
    piece: ['#4a7ae6', '#2747a8', '#172c70'],
    bg: '#f1f4fb',
    blob: '#c9d7fa',
    emblem: 'domino-mask',
    floaters: [
      'cape',
      'punch-blast',
      'flat-star',
      'lightning-branches',
      'ninja-heroic-stance',
      'fulguro-punch',
    ],
  },
  volcanoes: {
    name: 'Volcanoes',
    piece: ['#e2683f', '#a8341b', '#681b0c'],
    bg: '#fbf3ef',
    blob: '#fad0bf',
    emblem: 'smoking-volcano',
    floaters: ['fire', 'crystal-cluster', 'falling-rocks', 'rock', 'eruption', 'lava'],
  },
  'video-games': {
    name: 'Video Games',
    piece: ['#8b70ea', '#5a3fc0', '#352286'],
    bg: '#f5f2fc',
    blob: '#dcd0fa',
    emblem: 'console-controller',
    floaters: [
      'joystick',
      'gamepad-cross',
      'flat-star',
      'retro-controller',
      'coins',
      'game-console',
    ],
  },
  'ancient-egypt': {
    name: 'Ancient Egypt',
    piece: ['#d8a43c', '#a6741c', '#6b480e'],
    bg: '#fbf7ec',
    blob: '#f6e2b0',
    emblem: 'egyptian-sphinx',
    floaters: ['ankh', 'scarab-beetle', 'eye-of-horus', 'egyptian-pyramids', 'papyrus', 'camel'],
  },
  'big-cats': {
    name: 'Big Cats',
    piece: ['#e8953a', '#b5631a', '#76400d'],
    bg: '#fbf5ee',
    blob: '#f9dcbc',
    emblem: 'tiger-head',
    floaters: ['paw-print', 'palm-tree', 'claw-slashes', 'lion', 'saber-toothed-cat-head', 'tiger'],
  },
  'robots-ai': {
    name: 'Robots & AI',
    piece: ['#33b5a8', '#1a7d74', '#0e4f49'],
    bg: '#f0f8f7',
    blob: '#c3ece7',
    emblem: 'robot-antennas',
    floaters: ['gears', 'microchip', 'circuitry', 'brain', 'cyborg-face', 'vintage-robot'],
  },
  'greek-mythology': {
    name: 'Greek Mythology',
    piece: ['#4d8fd6', '#2b60a6', '#193d70'],
    bg: '#f1f5fb',
    blob: '#cadcf5',
    emblem: 'pegasus',
    floaters: ['greek-temple', 'lyre', 'trident', 'medusa-head', 'minotaur', 'greek-sphinx'],
  },
  'olympic-games': {
    name: 'Olympic Games',
    piece: ['#e2607c', '#b0334f', '#711d31'],
    bg: '#fbf2f4',
    blob: '#f8cdd7',
    emblem: 'torch',
    floaters: [
      'sport-medal',
      'laurels-trophy',
      'running-shoe',
      'podium-winner',
      'trophy-cup',
      'medal',
    ],
  },
  space: {
    name: 'Space',
    piece: ['#6370e2', '#3a44b0', '#212872'],
    bg: '#f2f3fb',
    blob: '#d0d4f7',
    emblem: 'ringed-planet',
    floaters: ['rocket', 'galaxy', 'moon', 'satellite', 'astronaut-helmet', 'ufo'],
  },
  'cold-war-spies': {
    name: 'Cold War & Spies',
    piece: ['#647387', '#3c4757', '#222a35'],
    bg: '#f3f4f6',
    blob: '#d5dae2',
    emblem: 'spy',
    floaters: ['fedora', 'magnifying-glass', 'binoculars', 'briefcase', 'pocket-radio', 'spyglass'],
  },
  'horror-films': {
    name: 'Horror Films',
    piece: ['#7d5fb8', '#523a85', '#311e55'],
    bg: '#f4f1f9',
    blob: '#ddd1f0',
    emblem: 'ghost',
    floaters: ['bat', 'coffin', 'pumpkin-lantern', 'spider-web', 'vampire-dracula', 'film-strip'],
  },
};

const MONTHLY = {
  name: 'Monthly',
  piece: ['#4fa3e0', '#2a73b8', '#174b7d'],
  bg: '#f1f6fb',
  blob: '#c8e1f6',
  floaters: ['open-book', 'quill-ink', 'newspaper', 'light-bulb', 'globe', 'bookmark'],
};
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

/** A game-icons silhouette, centred on (cx, cy), recoloured, optionally rimmed. */
function icon(name, { cx, cy, size, fill, rim }) {
  const entry = ICONS[name];
  if (!entry) throw new Error(`Missing icon ${name}: regenerate icons.mjs`);
  const [x, y, w, h] = entry.box;
  const k = size / Math.max(w, h);
  const tx = cx - (x + w / 2) * k;
  const ty = cy - (y + h / 2) * k;
  const body = entry.body.replace(/currentColor|#000/g, fill);
  const stroke = rim
    ? `stroke="${rim.color}" stroke-width="${(rim.width / k).toFixed(2)}" stroke-linejoin="round" paint-order="stroke"`
    : '';
  return `<g transform="translate(${tx.toFixed(1)} ${ty.toFixed(1)}) scale(${k.toFixed(4)})" fill="${fill}" ${stroke}>${body}</g>`;
}

/** Puzzle piece outline centred on 0,0: knobs on top and left, sockets right and bottom. */
function piece(s) {
  const h = s / 2;
  const n = s * 0.1;
  const r = s * 0.13;
  return `M${-h} ${-h}H${-n}A${r} ${r} 0 1 1 ${n} ${-h}H${h}V${-n}A${r} ${r} 0 1 0 ${h} ${n}V${h}H${n}A${r} ${r} 0 1 0 ${-n} ${h}H${-h}V${n}A${r} ${r} 0 1 1 ${-h} ${-n}Z`;
}

function defs(colours) {
  const [top, mid, bottom] = colours ?? ['#000', '#000', '#000'];
  return `<defs>
  <filter id="shadow" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur in="SourceAlpha" stdDeviation="10"/><feOffset dy="12"/><feComponentTransfer><feFuncA type="linear" slope=".35"/></feComponentTransfer><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter>
  <filter id="soft" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur in="SourceAlpha" stdDeviation="5"/><feOffset dy="5"/><feComponentTransfer><feFuncA type="linear" slope=".16"/></feComponentTransfer><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter>
  <filter id="blur40"><feGaussianBlur stdDeviation="40"/></filter>
  <linearGradient id="band" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".55"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
  <linearGradient id="gold" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f7e3a3"/><stop offset=".3" stop-color="#d4a94e"/><stop offset=".55" stop-color="#f3dc98"/><stop offset=".8" stop-color="#a77a2a"/><stop offset="1" stop-color="#e0be6a"/></linearGradient>
  <linearGradient id="goldText" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f6e2a4"/><stop offset="1" stop-color="#c5973f"/></linearGradient>
  <linearGradient id="piece" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${top}"/><stop offset=".55" stop-color="${mid}"/><stop offset="1" stop-color="${bottom}"/></linearGradient>
  </defs>`;
}

function crimps(base, stripe) {
  const lines = Array.from(
    { length: 75 },
    (_, i) => `<rect x="${i * 8}" width="4" height="36" fill="${stripe}"/>`,
  ).join('');
  return `<g><rect width="${W}" height="36" fill="${base}"/>${lines}</g><g transform="translate(0 ${H - 36})"><rect width="${W}" height="36" fill="${base}"/>${lines}</g>`;
}

function sparkle(x, y, r, fill = 'url(#goldText)', op = 0.9) {
  const c = r * 0.12;
  return `<path d="M${x} ${y - r}C${x + c} ${y - c} ${x + c} ${y - c} ${x + r} ${y}C${x + c} ${y + c} ${x + c} ${y + c} ${x} ${y + r}C${x - c} ${y + c} ${x - c} ${y + c} ${x - r} ${y}C${x - c} ${y - c} ${x - c} ${y - c} ${x} ${y - r}Z" fill="${fill}" opacity="${op}"/>`;
}

const FRONT_SPOTS = [
  [112, 262, 130, -14, 1],
  [500, 250, 110, 16, 1],
  [78, 575, 100, 8, 1],
  [522, 640, 118, -10, 1],
  [92, 968, 110, 18, 0.6],
  [520, 985, 92, -20, 0.6],
];
const BACK_SPOTS = [
  [130, 190, 140, -14, 1],
  [470, 330, 130, 16, 1],
  [120, 740, 120, 10, 1],
  [480, 820, 130, -10, 1],
  [430, 120, 80, 20, 0.8],
  [190, 900, 110, -18, 0.9],
];

function floaters(names, spots) {
  return spots
    .map(([x, y, size, rot, op], i) => {
      const glyph = icon(names[i], {
        cx: x,
        cy: y,
        size,
        fill: PASTELS[i],
        rim: { color: '#fff', width: 5 },
      });
      return `<g transform="rotate(${rot} ${x} ${y})" opacity="${op}" filter="url(#soft)">${glyph}</g>`;
    })
    .join('');
}

/** Pearly background with the theme's floating silhouettes, as on the Standard. */
function lightShell(theme, spots, content) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${defs(theme.piece)}
  <rect width="${W}" height="${H}" fill="${theme.bg}"/>
  <g filter="url(#blur40)" opacity=".85"><circle cx="90" cy="160" r="170" fill="${theme.blob}"/><circle cx="560" cy="420" r="160" fill="#ddd6f6"/><circle cx="80" cy="760" r="170" fill="#d3ebf3"/><circle cx="540" cy="900" r="170" fill="#fbe2cd"/></g>
  <rect x="150" y="0" width="120" height="${H}" fill="url(#band)" opacity=".6"/><rect x="380" y="0" width="70" height="${H}" fill="url(#band)" opacity=".4"/>
  ${floaters(theme.floaters, spots)}
  ${content}
  ${crimps('#dfe3e1', '#c9cfcc')}
</svg>`;
}

/** The big piece: theme gradient, white rim, thin gold rim, light inner bevel. */
function heroPiece(inner) {
  return `<g filter="url(#shadow)">
  <path transform="translate(${CX} ${CY})" d="${piece(270)}" fill="url(#piece)" stroke="#fff" stroke-width="11" stroke-linejoin="round"/>
  <path transform="translate(${CX} ${CY})" d="${piece(270)}" fill="none" stroke="url(#gold)" stroke-width="4" stroke-linejoin="round"/>
  <path transform="translate(${CX} ${CY}) scale(.93)" d="${piece(270)}" fill="none" stroke="#e9d39a" stroke-width="2" opacity=".5"/>
  </g><g filter="url(#soft)">${inner}</g>`;
}

const WORDMARK = (y, size = 44) =>
  `<text x="${CX}" y="${y}" text-anchor="middle" font-family="${SERIF}" font-weight="700" font-size="${size}" fill="#22262b">Wiki<tspan fill="#555b62">Decks</tspan></text>`;

function titleSize(text, max = 46) {
  return Math.min(max, Math.round(520 / (text.length * 0.62)));
}

function lightFront(theme, { inner, name, kicker, guarantee, featured }) {
  const titleColour = theme.piece[1];
  const guaranteeSvg = featured
    ? `${sparkle(CX - 175, 935, 9)}${sparkle(CX + 175, 935, 9)}<text x="${CX}" y="940" text-anchor="middle" font-family="${SANS}" font-weight="700" font-size="15" letter-spacing="4" fill="#a2741a">${esc(guarantee)}</text>`
    : `<text x="${CX}" y="940" text-anchor="middle" font-family="${SANS}" font-weight="700" font-size="15" letter-spacing="${guarantee.length > 22 ? 2.5 : 4}" fill="#5f6a66" opacity=".85">${esc(guarantee)}</text>`;
  return lightShell(
    theme,
    FRONT_SPOTS,
    `${heroPiece(inner)}
  ${WORDMARK(138)}
  <text x="${CX}" y="838" text-anchor="middle" font-family="${SERIF}" font-weight="700" font-size="${titleSize(name)}" fill="${titleColour}">${esc(name)}</text>
  <text x="${CX}" y="886" text-anchor="middle" font-family="${SANS}" font-weight="700" font-size="17" letter-spacing="6" fill="#34423a" opacity=".8">${esc(kicker)}</text>
  ${guaranteeSvg}`,
  );
}

function lightBack(theme, caption, line) {
  return lightShell(
    theme,
    BACK_SPOTS,
    `${WORDMARK(520, 66)}
  <text x="${CX}" y="572" text-anchor="middle" font-family="${SANS}" font-weight="700" font-size="19" letter-spacing="5" fill="#2b2f33">${esc(caption)}</text>
  <text x="${CX}" y="616" text-anchor="middle" font-family="${SANS}" font-weight="500" font-size="17" fill="#4b5157" opacity=".85">${esc(line)}</text>
  <text x="${CX}" y="960" text-anchor="middle" font-family="${SANS}" font-weight="700" font-size="14" letter-spacing="4" fill="#4b5157" opacity=".6">WIKI-DECKS.COM</text>`,
  );
}

/** A cream calendar page with the month's short name. */
function calendar(label, ink) {
  const cream = '#f7eed2';
  return `<g transform="translate(${CX - 4} ${CY + 8})">
  <rect x="-86" y="-70" width="172" height="156" rx="18" fill="${cream}"/>
  <path d="M-86 -30V-52a18 18 0 0 1 18-18H68a18 18 0 0 1 18 18V-30Z" fill="#e3cf97"/>
  <rect x="-52" y="-90" width="16" height="38" rx="8" fill="${cream}" stroke="${ink}" stroke-width="4"/>
  <rect x="36" y="-90" width="16" height="38" rx="8" fill="${cream}" stroke="${ink}" stroke-width="4"/>
  <text x="0" y="54" text-anchor="middle" font-family="${SERIF}" font-weight="700" font-size="56" fill="${ink}">${esc(label)}</text>
  </g>`;
}

// ---------- PRO ----------
function guilloche() {
  const rings = [];
  for (let k = 0; k < 26; k += 1) {
    const r0 = 150 + k * 16;
    let d = '';
    for (let a = 0; a <= 360; a += 3) {
      const t = (a * Math.PI) / 180;
      const r = r0 + 6 * Math.sin(t * 18 + k * 0.6);
      d += `${a === 0 ? 'M' : 'L'}${(CX + r * Math.cos(t)).toFixed(1)} ${(CY + r * Math.sin(t)).toFixed(1)}`;
    }
    rings.push(`<path d="${d}Z"/>`);
  }
  return `<g fill="none" stroke="#d4b066" stroke-width=".8" opacity=".09">${rings.join('')}</g>`;
}

function goldFrame() {
  const corner = (x, y) =>
    `<path d="M${x} ${y - 9}L${x + 9} ${y}L${x} ${y + 9}L${x - 9} ${y}Z" fill="url(#goldText)"/>`;
  return `<rect x="24" y="58" width="${W - 48}" height="${H - 116}" rx="4" fill="none" stroke="url(#goldText)" stroke-width="1.6" opacity=".85"/>
  <rect x="34" y="68" width="${W - 68}" height="${H - 136}" rx="2" fill="none" stroke="#c9a24b" stroke-width=".8" opacity=".45"/>
  ${corner(24, 58)}${corner(W - 24, 58)}${corner(24, H - 58)}${corner(W - 24, H - 58)}`;
}

function leaf(x, y, rot, len, wid, vein = true) {
  return `<g transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${rot.toFixed(1)})"><path d="M0 0C${len * 0.3} ${-wid} ${len * 0.75} ${-wid} ${len} 0C${len * 0.75} ${wid} ${len * 0.3} ${wid} 0 0Z" fill="url(#gold)" stroke="#fbeec4" stroke-width="1.6"/>${vein ? `<path d="M3 0H${(len * 0.82).toFixed(1)}" stroke="#7a541a" stroke-width="1.2" opacity=".5"/>` : ''}</g>`;
}

/** Two gold laurel branches rising from a small medal at the bottom. */
function laurel({ R = 218, leaves = 10, len = 56, wid = 21, cy = CY + 6, span = 142 } = {}) {
  const out = [];
  for (const side of [-1, 1]) {
    let stem = '';
    for (let a = 6; a <= span; a += 3) {
      const t = (a * Math.PI) / 180;
      stem += `${a === 6 ? 'M' : 'L'}${(CX + side * R * Math.sin(t)).toFixed(1)} ${(cy + R * Math.cos(t)).toFixed(1)}`;
    }
    out.push(
      `<path d="${stem}" fill="none" stroke="#c9a24b" stroke-width="3.5" stroke-linecap="round"/>`,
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
    `<g transform="translate(${CX} ${cy + R})"><circle r="11" fill="url(#gold)" stroke="#fbeec4" stroke-width="1.6"/><path d="M-6 8L-16 30L-6 26L0 34L6 26L16 30L6 8Z" fill="url(#gold)" stroke="#fbeec4" stroke-width="1.4" stroke-linejoin="round"/></g>`,
  );
  return `<g filter="url(#soft)">${out.join('')}</g>`;
}

const PRO_SPARKLES = [
  [96, 250, 14],
  [510, 260, 10],
  [80, 660, 9],
  [520, 700, 15],
  [470, 190, 6],
  [130, 760, 7],
];

function darkShell(content) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${defs()}
  <rect width="${W}" height="${H}" fill="#131218"/>
  <g filter="url(#blur40)" opacity=".4"><circle cx="80" cy="180" r="170" fill="#3a3352"/><circle cx="560" cy="480" r="170" fill="#2d3c44"/><circle cx="90" cy="800" r="170" fill="#45323e"/><circle cx="520" cy="930" r="150" fill="#4a3d22"/></g>
  ${guilloche()}${goldFrame()}
  ${content}
  ${crimps('#2a2620', '#4a3f2a')}
</svg>`;
}

function proFront() {
  return darkShell(`${PRO_SPARKLES.map(([x, y, r]) => sparkle(x, y, r)).join('')}
  ${laurel()}
  <g filter="url(#shadow)" transform="translate(${CX} ${CY})"><path d="${piece(270)}" fill="#17151c" stroke="url(#gold)" stroke-width="8" stroke-linejoin="round"/>
  <text x="0" y="62" text-anchor="middle" font-family="${SERIF}" font-weight="700" font-size="190" fill="#000" opacity=".7">W</text>
  <text x="0" y="58" text-anchor="middle" font-family="${SERIF}" font-weight="700" font-size="190" fill="url(#goldText)">W</text></g>
  <text x="${CX}" y="138" text-anchor="middle" font-family="${SERIF}" font-weight="700" font-size="44" fill="url(#goldText)">WikiDecks</text>
  <text x="${CX}" y="838" text-anchor="middle" font-family="${SERIF}" font-weight="700" font-size="58" letter-spacing="10" fill="url(#goldText)">PRO</text>
  <text x="${CX}" y="886" text-anchor="middle" font-family="${SANS}" font-weight="700" font-size="17" letter-spacing="6" fill="#d9bd7a" opacity=".85">DAILY PACK  ·  15 CARDS</text>
  <path d="M250 914H350" stroke="#c9a24b" stroke-width="1.2" opacity=".8"/>
  <text x="${CX}" y="945" text-anchor="middle" font-family="${SANS}" font-weight="600" font-size="14" letter-spacing="4" fill="#d9bd7a" opacity=".6">FOR PRO MEMBERS</text>`);
}

function proBack() {
  return darkShell(`${PRO_SPARKLES.map(([x, y, r]) => sparkle(x, y, r)).join('')}
  <text x="${CX}" y="520" text-anchor="middle" font-family="${SERIF}" font-weight="700" font-size="66" fill="url(#goldText)">WikiDecks</text>
  <text x="${CX}" y="572" text-anchor="middle" font-family="${SANS}" font-weight="700" font-size="19" letter-spacing="5" fill="#d9bd7a">PRO DAILY PACK</text>
  <text x="${CX}" y="616" text-anchor="middle" font-family="${SANS}" font-weight="500" font-size="17" fill="#d9bd7a" opacity=".7">Fifteen cards, every day.</text>
  <text x="${CX}" y="940" text-anchor="middle" font-family="${SANS}" font-weight="700" font-size="14" letter-spacing="4" fill="#d9bd7a" opacity=".5">WIKI-DECKS.COM</text>`);
}

async function render(svg, file) {
  await sharp(Buffer.from(svg), { density: 72 })
    .webp({ quality: 90, effort: 6 })
    .toFile(path.join(OUT, file));
}

await mkdir(OUT, { recursive: true });
const only = process.argv[2];
for (const [slug, theme] of Object.entries(THEMES)) {
  if (only && only !== slug) continue;
  const common = {
    inner: icon(theme.emblem, { cx: CX - 6, cy: CY + 4, size: 196, fill: '#f7eed2' }),
    name: theme.name,
    kicker: 'THEMED PACK  ·  5 CARDS',
  };
  await render(
    lightFront(theme, { ...common, guarantee: 'RARE+ GUARANTEED', featured: false }),
    `${slug}-front.webp`,
  );
  await render(
    lightFront(theme, { ...common, guarantee: 'SUPER RARE+ GUARANTEED', featured: true }),
    `${slug}-front-featured.webp`,
  );
  await render(
    lightBack(
      theme,
      `${theme.name.toUpperCase()}  ·  THEMED PACK`,
      'Cards from Wikipedia, chosen for this theme.',
    ),
    `${slug}-back.webp`,
  );
}
if (!only || only === 'pro') {
  await render(proFront(), 'pro-front.webp');
  await render(proBack(), 'pro-back.webp');
}
if (!only || only === 'monthly') {
  for (const [index, month] of MONTHS.entries()) {
    const mm = String(index + 1).padStart(2, '0');
    await render(
      lightFront(MONTHLY, {
        inner: calendar(month.slice(0, 3).toUpperCase(), MONTHLY.piece[2]),
        name: month,
        kicker: 'MONTHLY PACK  ·  5 CARDS',
        guarantee: 'NEW ARTICLES OF THE MONTH',
        featured: false,
      }),
      `monthly-${mm}-front.webp`,
    );
  }
  await render(
    lightBack(MONTHLY, 'MONTHLY EDITION', 'Cards from articles created that month.'),
    'monthly-back.webp',
  );
}
process.stdout.write(`Rendered pack art to ${path.relative(ROOT, OUT)}\n`);
